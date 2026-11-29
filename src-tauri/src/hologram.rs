//! The hologram: a separate window showing HTML written by the model.
//!
//! That HTML is untrusted. The page (`hologram.html`) sanitizes it and puts
//! it in a sandboxed frame without scripts or network, under a label saying
//! it was generated. Here, the window may call only the two commands it
//! needs: Tauri lets any local window call the app's own commands, so having
//! no capability file is not enough.
//!
//! The window stays above others, so it is closed before a question is asked
//! and before input or a screenshot, and cannot open while one is under way
//! (see `commands.rs`). It must never cover a dialog, receive a click or put
//! text in front of the screen reader.

use std::sync::Mutex;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

pub const LABEL: &str = "hologram";
pub const MAX_BYTES: usize = 50 * 1024;
/// The only app commands the hologram window may call.
const ALLOWED_COMMANDS: &[&str] = &["hologram_content", "hologram_close"];

/// The HTML the window is showing. Managed as Tauri state.
#[derive(Default)]
pub struct Hologram(Mutex<Option<String>>);

impl Hologram {
    pub fn content(&self) -> Option<String> {
        self.0.lock().ok().and_then(|content| content.clone())
    }

    fn set(&self, html: Option<String>) {
        if let Ok(mut content) = self.0.lock() {
            *content = html;
        }
    }
}

/// Whether the window labelled `label` may call the app command `command`.
pub fn may_invoke(label: &str, command: &str) -> bool {
    label != LABEL || ALLOWED_COMMANDS.contains(&command)
}

pub fn check(html: &str) -> Result<(), String> {
    if html.trim().is_empty() {
        return Err("there is nothing to show".to_owned());
    }
    if html.len() > MAX_BYTES {
        return Err(format!("the HTML must be at most {MAX_BYTES} bytes"));
    }
    Ok(())
}

/// Opens the window, or reloads it with the new content. The caller holds the
/// dialog lock.
pub fn open(app: &AppHandle, html: String) -> Result<(), String> {
    check(&html)?;
    app.state::<Hologram>().set(Some(html));
    let failed = |error: tauri::Error| format!("the hologram could not be opened: {error}");
    if let Some(window) = app.get_webview_window(LABEL) {
        window.eval("window.location.reload()").map_err(failed)?;
        window.show().map_err(failed)?;
        return window.set_focus().map_err(failed);
    }
    WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("hologram.html".into()))
        .title("JARVIS — generated content")
        .inner_size(520.0, 600.0)
        .min_inner_size(300.0, 240.0)
        .always_on_top(true)
        .center()
        .build()
        .map(|_| ())
        .map_err(failed)
}

/// Closes the window if it is open.
pub fn close(app: &AppHandle) {
    app.state::<Hologram>().set(None);
    if let Some(window) = app.get_webview_window(LABEL) {
        // `close` would only hide it, like any request to close a window.
        if let Err(error) = window.destroy() {
            log::warn!("the hologram window was not closed: {error}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn its_window_may_only_read_and_close_itself() {
        for command in [
            "secret_get",
            "data_write",
            "shell_run",
            "files_change",
            "hologram_show",
            "app_quit",
        ] {
            assert!(!may_invoke(LABEL, command), "{command}");
        }
        assert!(may_invoke(LABEL, "hologram_content"));
        assert!(may_invoke(LABEL, "hologram_close"));
        assert!(may_invoke("main", "secret_get"));
    }

    #[test]
    fn the_hologram_window_has_no_capability() {
        let capability = include_str!("../capabilities/default.json");
        assert!(!capability.contains(LABEL));
    }

    #[test]
    fn content_is_limited() {
        assert!(check("<p>hi</p>").is_ok());
        assert!(check("  ").is_err());
        assert!(check(&"x".repeat(MAX_BYTES + 1)).is_err());
    }
}
