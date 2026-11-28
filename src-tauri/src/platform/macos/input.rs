//! Mouse and keyboard through `enigo` (needs the Accessibility permission).
//! Key lookups use Text Services, so these run on the main thread.

use super::super::{InputAction, KeyName, Modifier, MouseButton, PlatformError, Result};
use enigo::{Axis, Button, Coordinate, Direction, Enigo, Key, Keyboard, Mouse, Settings};

fn failed(error: impl std::fmt::Display) -> PlatformError {
    PlatformError::Failed {
        message: format!("mouse and keyboard control failed: {error}"),
    }
}

/// Fails, and shows the system prompt, without the Accessibility permission.
pub fn connect() -> Result<Enigo> {
    Enigo::new(&Settings::default()).map_err(|error| PlatformError::Failed {
        message: format!(
            "JARVIS cannot control the mouse and keyboard. The user must allow it in System Settings > Privacy & Security > Accessibility ({error})"
        ),
    })
}

fn modifier_key(modifier: Modifier) -> Key {
    match modifier {
        Modifier::Command => Key::Meta,
        Modifier::Control => Key::Control,
        Modifier::Alt => Key::Alt,
        Modifier::Shift => Key::Shift,
    }
}

fn key(name: KeyName) -> Key {
    match name {
        KeyName::Char(character) => Key::Unicode(character),
        KeyName::Return => Key::Return,
        KeyName::Tab => Key::Tab,
        KeyName::Escape => Key::Escape,
        KeyName::Space => Key::Space,
        KeyName::Backspace => Key::Backspace,
        KeyName::Delete => Key::Delete,
        KeyName::Up => Key::UpArrow,
        KeyName::Down => Key::DownArrow,
        KeyName::Left => Key::LeftArrow,
        KeyName::Right => Key::RightArrow,
        KeyName::Home => Key::Home,
        KeyName::End => Key::End,
        KeyName::PageUp => Key::PageUp,
        KeyName::PageDown => Key::PageDown,
    }
}

pub fn send(action: &InputAction) -> Result<()> {
    let mut enigo = connect()?;
    match action {
        InputAction::Move { x, y } => enigo.move_mouse(*x, *y, Coordinate::Abs).map_err(failed),
        InputAction::Click {
            x,
            y,
            button,
            count,
        } => {
            enigo.move_mouse(*x, *y, Coordinate::Abs).map_err(failed)?;
            let button = match button {
                MouseButton::Left => Button::Left,
                MouseButton::Right => Button::Right,
            };
            for _ in 0..*count {
                enigo.button(button, Direction::Click).map_err(failed)?;
            }
            Ok(())
        }
        InputAction::Scroll {
            horizontal,
            vertical,
        } => {
            if *horizontal != 0 {
                enigo
                    .scroll(*horizontal, Axis::Horizontal)
                    .map_err(failed)?;
            }
            if *vertical != 0 {
                enigo.scroll(*vertical, Axis::Vertical).map_err(failed)?;
            }
            Ok(())
        }
        InputAction::TypeText(text) => enigo.text(text).map_err(failed),
        InputAction::KeyCombo {
            modifiers,
            key: name,
        } => {
            let mut held = Vec::new();
            let mut result = Ok(());
            for modifier in modifiers {
                let modifier = modifier_key(*modifier);
                result = enigo.key(modifier, Direction::Press).map_err(failed);
                if result.is_err() {
                    break;
                }
                held.push(modifier);
            }
            if result.is_ok() {
                result = enigo.key(key(*name), Direction::Click).map_err(failed);
            }
            // A modifier left down would affect everything the user types.
            for modifier in held.into_iter().rev() {
                let released = enigo.key(modifier, Direction::Release).map_err(failed);
                result = result.and(released);
            }
            result
        }
    }
}

pub fn brightness(steps: i8) -> Result<()> {
    let mut enigo = connect()?;
    let key = if steps > 0 {
        Key::BrightnessUp
    } else {
        Key::BrightnessDown
    };
    for _ in 0..steps.unsigned_abs() {
        enigo.key(key, Direction::Click).map_err(failed)?;
    }
    Ok(())
}
