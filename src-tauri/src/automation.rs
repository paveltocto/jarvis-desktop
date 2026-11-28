//! Acting on the computer for the model: input validation, the question the
//! user is asked, and the record of what they allowed. Nothing here touches
//! the OS; `commands.rs` does that through [`crate::platform`].

use crate::platform::{InputAction, KeyName, Modifier, MouseButton, ScreenImage};
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::Path;

/// A confirmation must fit on screen, or the user cannot see what they allow.
pub const MAX_REVIEW_CHARS: usize = 1_000;
const MAX_REVIEW_LINES: usize = 20;
const MAX_CLICK_COUNT: u8 = 2;
const MAX_SCROLL: i32 = 50;
const MAX_COORDINATE: i32 = 100_000;
const MAX_PHONE_DIGITS: usize = 15;
const MIN_PHONE_DIGITS: usize = 7;
/// The widest screenshot the webview may ask for.
const WIDEST_IMAGE: u32 = 4_000;
const NARROWEST_IMAGE: u32 = 640;
const JPEG_QUALITY: u8 = 85;

#[derive(Debug, thiserror::Error)]
pub enum AutomationError {
    #[error("{0}")]
    Invalid(String),
    #[error("the user did not allow it")]
    Declined,
    #[error(transparent)]
    Platform(#[from] crate::platform::PlatformError),
}

impl Serialize for AutomationError {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.to_string())
    }
}

fn invalid(message: impl Into<String>) -> AutomationError {
    AutomationError::Invalid(message.into())
}

/// Characters that are invisible or reorder text, so the question could show
/// something different from what would run.
fn is_deceptive(character: char) -> bool {
    (character.is_control() && character != '\n' && character != '\t')
        || matches!(character,
            '\u{200B}'..='\u{200F}' | '\u{2028}'..='\u{202E}' | '\u{2060}'..='\u{2069}' | '\u{FEFF}')
}

/// Text that is shown to the user in full before it is used.
pub fn reviewable<'a>(text: &'a str, what: &str) -> Result<&'a str, AutomationError> {
    if text.trim().is_empty() {
        return Err(invalid(format!("the {what} is empty")));
    }
    if text.chars().count() > MAX_REVIEW_CHARS || text.split('\n').count() > MAX_REVIEW_LINES {
        return Err(invalid(format!(
            "the {what} must be at most {MAX_REVIEW_CHARS} characters and {MAX_REVIEW_LINES} lines, so the user can read all of it"
        )));
    }
    if text.chars().any(is_deceptive) {
        return Err(invalid(format!(
            "the {what} contains invisible or control characters"
        )));
    }
    Ok(text)
}

/// Reads a shortcut such as `cmd+shift+t` or `return`.
pub fn parse_keys(keys: &str) -> Result<(Vec<Modifier>, KeyName), AutomationError> {
    let mut parts: Vec<String> = keys.split('+').map(|p| p.trim().to_lowercase()).collect();
    let last = parts.pop().filter(|p| !p.is_empty());
    let last = last.ok_or_else(|| invalid(format!("unknown keys: {keys:?}")))?;
    let modifiers = parts
        .iter()
        .map(|part| match part.as_str() {
            "cmd" | "command" | "meta" => Ok(Modifier::Command),
            "ctrl" | "control" => Ok(Modifier::Control),
            "alt" | "option" => Ok(Modifier::Alt),
            "shift" => Ok(Modifier::Shift),
            other => Err(invalid(format!("unknown modifier: {other:?}"))),
        })
        .collect::<Result<Vec<_>, _>>()?;
    let key = match last.as_str() {
        "return" | "enter" => KeyName::Return,
        "tab" => KeyName::Tab,
        "escape" | "esc" => KeyName::Escape,
        "space" => KeyName::Space,
        "backspace" => KeyName::Backspace,
        "delete" => KeyName::Delete,
        "up" => KeyName::Up,
        "down" => KeyName::Down,
        "left" => KeyName::Left,
        "right" => KeyName::Right,
        "home" => KeyName::Home,
        "end" => KeyName::End,
        "pageup" => KeyName::PageUp,
        "pagedown" => KeyName::PageDown,
        other => {
            let mut characters = other.chars();
            match (characters.next(), characters.next()) {
                (Some(c), None) if c.is_ascii_graphic() => KeyName::Char(c),
                _ => return Err(invalid(format!("unknown key: {other:?}"))),
            }
        }
    };
    Ok((modifiers, key))
}

/// What the webview asks to do with the mouse or keyboard.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum InputRequest {
    #[serde(rename_all = "camelCase")]
    Click {
        x: i32,
        y: i32,
        button: MouseButton,
        count: u8,
        /// What is at that position, for the question.
        target: Option<String>,
    },
    Move {
        x: i32,
        y: i32,
    },
    Scroll {
        horizontal: i32,
        vertical: i32,
    },
    Type {
        text: String,
    },
    Keys {
        keys: String,
    },
}

/// A validated input request.
#[derive(Debug)]
pub struct PlannedInput {
    pub action: InputAction,
    pub summary: String,
    /// Keyboard input goes to the app in front, so it matters which that is.
    pub needs_target_app: bool,
}

fn position(x: i32, y: i32) -> Result<(), AutomationError> {
    if x.abs() > MAX_COORDINATE || y.abs() > MAX_COORDINATE {
        return Err(invalid("the position is outside the screen"));
    }
    Ok(())
}

pub fn plan_input(request: InputRequest) -> Result<PlannedInput, AutomationError> {
    let planned = match request {
        InputRequest::Click {
            x,
            y,
            button,
            count,
            target,
        } => {
            position(x, y)?;
            if !(1..=MAX_CLICK_COUNT).contains(&count) {
                return Err(invalid("a click is single or double"));
            }
            let kind = match (button, count) {
                (MouseButton::Right, _) => "Right-click",
                (MouseButton::Left, 2) => "Double-click",
                (MouseButton::Left, _) => "Click",
            };
            let on = match &target {
                Some(label) => format!(" on \"{}\"", reviewable(label, "target")?),
                None => String::new(),
            };
            PlannedInput {
                summary: format!("{kind}{on} at position {x}, {y}."),
                action: InputAction::Click {
                    x,
                    y,
                    button,
                    count,
                },
                needs_target_app: false,
            }
        }
        InputRequest::Move { x, y } => {
            position(x, y)?;
            PlannedInput {
                summary: format!("Move the pointer to {x}, {y}."),
                action: InputAction::Move { x, y },
                needs_target_app: false,
            }
        }
        InputRequest::Scroll {
            horizontal,
            vertical,
        } => {
            let range = -MAX_SCROLL..=MAX_SCROLL;
            if !range.contains(&horizontal)
                || !range.contains(&vertical)
                || (horizontal == 0 && vertical == 0)
            {
                return Err(invalid(format!("scroll between 1 and {MAX_SCROLL} steps")));
            }
            PlannedInput {
                summary: format!("Scroll {horizontal} steps sideways and {vertical} down."),
                action: InputAction::Scroll {
                    horizontal,
                    vertical,
                },
                needs_target_app: false,
            }
        }
        InputRequest::Type { text } => {
            reviewable(&text, "text")?;
            PlannedInput {
                summary: format!("Type this text:\n\n{text}"),
                action: InputAction::TypeText(text),
                needs_target_app: true,
            }
        }
        InputRequest::Keys { keys } => {
            let (modifiers, key) = parse_keys(reviewable(&keys, "key combination")?)?;
            PlannedInput {
                summary: format!("Press {keys}."),
                action: InputAction::KeyCombo { modifiers, key },
                needs_target_app: true,
            }
        }
    };
    Ok(planned)
}

/// Digits of an international phone number, without `+`, spaces or dashes.
pub fn phone_number(text: &str) -> Result<String, AutomationError> {
    let trimmed = text.trim();
    let digits: String = trimmed
        .strip_prefix('+')
        .unwrap_or(trimmed)
        .chars()
        .filter(|c| !matches!(c, ' ' | '-' | '(' | ')' | '.'))
        .collect();
    if !(MIN_PHONE_DIGITS..=MAX_PHONE_DIGITS).contains(&digits.len())
        || !digits.chars().all(|c| c.is_ascii_digit())
    {
        return Err(invalid(
            "the phone number needs the country code and only digits",
        ));
    }
    Ok(digits)
}

pub fn whatsapp_url(phone: &str, text: &str) -> Result<String, AutomationError> {
    let mut url = url::Url::parse("whatsapp://send").map_err(|e| invalid(e.to_string()))?;
    url.query_pairs_mut()
        .append_pair("phone", phone)
        .append_pair("text", text);
    // WhatsApp shows "+" literally, so spaces must be %20.
    Ok(url.as_str().replace('+', "%20"))
}

/// Mirrored by `ScreenShot` in `src/tools/types.ts`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenShot {
    pub jpeg_base64: String,
    pub image_width: u32,
    pub image_height: u32,
    /// The display in logical points, where clicks happen.
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

/// Pictures wider than `max_width` are scaled down.
pub fn encode_screen(screen: ScreenImage, max_width: u32) -> Result<ScreenShot, AutomationError> {
    let max_width = max_width.clamp(NARROWEST_IMAGE, WIDEST_IMAGE);
    let mut picture = image::DynamicImage::ImageRgba8(screen.image);
    if picture.width() > max_width {
        picture = picture.resize(max_width, u32::MAX, FilterType::Triangle);
    }
    let rgb = picture.to_rgb8();
    let mut jpeg = Vec::new();
    JpegEncoder::new_with_quality(&mut jpeg, JPEG_QUALITY)
        .encode_image(&rgb)
        .map_err(|error| invalid(format!("could not encode the screenshot: {error}")))?;
    Ok(ScreenShot {
        jpeg_base64: STANDARD.encode(jpeg),
        image_width: rgb.width(),
        image_height: rgb.height(),
        x: screen.x,
        y: screen.y,
        width: screen.width,
        height: screen.height,
    })
}

/// Appends what the user allowed to `actions.log` in the app data folder.
pub fn record(dir: &Path, now_ms: i64, summary: &str) {
    let line = serde_json::json!({ "atMs": now_ms, "allowed": summary });
    let written = std::fs::create_dir_all(dir).and_then(|()| {
        let mut file = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(dir.join("actions.log"))?;
        writeln!(file, "{line}")
    });
    if let Err(error) = written {
        log::warn!("could not write the action log: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reviewable_text_must_be_visible_and_short() {
        assert!(reviewable("ls -la\n\techo hi", "command").is_ok());
        assert!(reviewable("   ", "command").is_err());
        assert!(reviewable(&"a".repeat(MAX_REVIEW_CHARS + 1), "command").is_err());
        assert!(reviewable(&"\n".repeat(30).replace('\n', "a\n"), "command").is_err());
        for hidden in ["a\rb", "a\u{202E}b", "a\u{200B}b", "a\u{0}b", "a\u{2028}b"] {
            assert!(reviewable(hidden, "command").is_err(), "{hidden:?}");
        }
    }

    #[test]
    fn reads_key_combinations() {
        assert_eq!(
            parse_keys("Cmd+Shift+T").unwrap(),
            (vec![Modifier::Command, Modifier::Shift], KeyName::Char('t'))
        );
        assert_eq!(parse_keys("enter").unwrap(), (vec![], KeyName::Return));
        assert!(parse_keys("").is_err());
        assert!(parse_keys("cmd+").is_err());
        assert!(parse_keys("hyper+a").is_err());
        assert!(parse_keys("cmd+abc").is_err());
    }

    #[test]
    fn plans_say_exactly_what_will_happen() {
        let typed = plan_input(InputRequest::Type {
            text: "rm -rf x".into(),
        })
        .unwrap();
        assert!(typed.summary.contains("rm -rf x"));
        assert!(typed.needs_target_app);
        let click = plan_input(InputRequest::Click {
            x: 10,
            y: 20,
            button: MouseButton::Left,
            count: 2,
            target: Some("Send".into()),
        })
        .unwrap();
        assert_eq!(
            click.summary,
            "Double-click on \"Send\" at position 10, 20."
        );
        assert!(!click.needs_target_app);
    }

    #[test]
    fn rejects_impossible_input() {
        let bad = [
            InputRequest::Move { x: i32::MAX, y: 0 },
            InputRequest::Scroll {
                horizontal: 0,
                vertical: 0,
            },
            InputRequest::Scroll {
                horizontal: 0,
                vertical: 500,
            },
            InputRequest::Click {
                x: 0,
                y: 0,
                button: MouseButton::Left,
                count: 9,
                target: None,
            },
        ];
        for request in bad {
            assert!(plan_input(request).is_err());
        }
    }

    #[test]
    fn validates_phone_numbers() {
        assert_eq!(phone_number("+51 999-888-777").unwrap(), "51999888777");
        assert!(phone_number("999").is_err());
        assert!(phone_number("999888777&text=x").is_err());
    }

    #[test]
    fn whatsapp_links_cannot_gain_parameters() {
        let url = whatsapp_url("51999888777", "a b&phone=1 +").unwrap();
        assert_eq!(
            url,
            "whatsapp://send?phone=51999888777&text=a%20b%26phone%3D1%20%2B"
        );
    }

    #[test]
    fn large_screenshots_are_scaled_down() {
        let screen = ScreenImage {
            image: image::RgbaImage::new(4_000, 2_000),
            x: 0,
            y: 0,
            width: 2_000,
            height: 1_000,
        };
        let shot = encode_screen(screen, 2_000).unwrap();
        assert_eq!((shot.image_width, shot.image_height), (2_000, 1_000));
        assert!(!shot.jpeg_base64.is_empty());
    }
}
