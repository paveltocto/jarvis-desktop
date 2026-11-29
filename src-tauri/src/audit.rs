//! The audit trail, `actions.log` in the app data folder: one JSON object per
//! line, saying what was asked, what the user answered and what ran.
//!
//! `source` tells who recorded an entry. Entries from the window are only as
//! trustworthy as the webview; `backend` entries come from the Rust dialogs.
//! The webview cannot read the file.

use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::Path;
use std::sync::Mutex;

pub const FILE: &str = "actions.log";
/// A log that grows past this is moved to `<name>.1`, replacing the last one.
const MAX_BYTES: u64 = 5 * 1024 * 1024;
const MAX_WINDOW_SUBJECT_CHARS: usize = 300;

/// Keeps lines whole, and a rotation from racing with another append.
static APPENDING: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Event {
    /// The user allowed it in a Rust dialog.
    Allowed,
    /// The user refused it in a Rust dialog.
    Declined,
    /// An allowed action returned without an error.
    Finished,
    /// An allowed action returned an error.
    Failed,
}

/// What the webview may record. Mirrored by `AuditEvent` in `src/backend.ts`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WindowEvent {
    Confirmed,
    Cancelled,
    Done,
    Failed,
    ToolOk,
    ToolFailed,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Entry<'a, E: Serialize> {
    at_ms: i64,
    source: &'a str,
    event: E,
    summary: &'a str,
}

/// Records what happened to an action asked about in a Rust dialog.
pub fn record(dir: &Path, now_ms: i64, event: Event, summary: &str) {
    write(
        dir,
        &Entry {
            at_ms: now_ms,
            source: "backend",
            event,
            summary,
        },
    );
}

/// Records what the webview reports: a question in the window, or a tool run.
pub fn record_from_window(dir: &Path, now_ms: i64, event: WindowEvent, subject: &str) {
    let subject: String = subject.chars().take(MAX_WINDOW_SUBJECT_CHARS).collect();
    write(
        dir,
        &Entry {
            at_ms: now_ms,
            source: "window",
            event,
            summary: &subject,
        },
    );
}

fn write<E: Serialize>(dir: &Path, entry: &Entry<'_, E>) {
    let written = serde_json::to_string(entry)
        .map_err(std::io::Error::from)
        .and_then(|line| append_line(dir, FILE, &line, MAX_BYTES));
    if let Err(error) = written {
        log::warn!("could not write the action log: {error}");
    }
}

/// Appends one line to a log in `dir`, rotating it first when it is full.
pub(crate) fn append_line(
    dir: &Path,
    name: &str,
    line: &str,
    max_bytes: u64,
) -> std::io::Result<()> {
    let _one_at_a_time = APPENDING
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    std::fs::create_dir_all(dir)?;
    let path = dir.join(name);
    if std::fs::metadata(&path).is_ok_and(|file| file.len() >= max_bytes) {
        std::fs::rename(&path, dir.join(format!("{name}.1")))?;
    }
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)?;
    file.write_all(format!("{line}\n").as_bytes())
}

/// Logger for `log::` messages: standard error and `jarvis.log` in the app
/// data folder. Only JARVIS's own messages are kept, because a library's
/// message could carry an address with a token in it.
pub mod logger {
    use log::{LevelFilter, Log, Metadata, Record};
    use std::path::PathBuf;
    use std::sync::OnceLock;

    pub const FILE: &str = "jarvis.log";
    const CRATE: &str = "jarvis_desktop";

    struct Logger {
        dir: PathBuf,
    }

    pub fn is_ours(target: &str) -> bool {
        target
            .strip_prefix(CRATE)
            .is_some_and(|rest| rest.is_empty() || rest.starts_with('_') || rest.starts_with(':'))
    }

    impl Log for Logger {
        fn enabled(&self, metadata: &Metadata) -> bool {
            metadata.level() <= LevelFilter::Info && is_ours(metadata.target())
        }

        fn log(&self, record: &Record) {
            if !self.enabled(record.metadata()) {
                return;
            }
            let message = record.args().to_string().replace(['\r', '\n'], " ");
            let line = format!(
                "{} {} {}: {message}",
                crate::reminders::now_ms(),
                record.level(),
                record.target()
            );
            eprintln!("{line}");
            // There is nowhere left to report a failure to.
            let _ = super::append_line(&self.dir, FILE, &line, super::MAX_BYTES);
        }

        fn flush(&self) {}
    }

    /// Installs the logger. Does nothing when one is already installed.
    pub fn init(dir: PathBuf) {
        static LOGGER: OnceLock<Logger> = OnceLock::new();
        if log::set_logger(LOGGER.get_or_init(|| Logger { dir })).is_ok() {
            log::set_max_level(LevelFilter::Info);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};

    fn folder(label: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("jarvis-audit-{label}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    fn lines(dir: &Path, name: &str) -> Vec<String> {
        std::fs::read_to_string(dir.join(name))
            .unwrap_or_default()
            .lines()
            .map(str::to_owned)
            .collect()
    }

    #[test]
    fn records_who_said_what_one_object_per_line() {
        let dir = folder("entries");
        record(&dir, 1, Event::Declined, "Delete a\nb?");
        record_from_window(&dir, 2, WindowEvent::ToolOk, &"x".repeat(1_000));
        let entries: Vec<Value> = lines(&dir, FILE)
            .iter()
            .map(|line| serde_json::from_str(line).expect("valid JSON"))
            .collect();
        assert_eq!(
            entries[0],
            json!({ "atMs": 1, "source": "backend", "event": "declined", "summary": "Delete a\nb?" })
        );
        assert_eq!(entries[1]["source"], "window");
        assert_eq!(entries[1]["event"], "tool_ok");
        assert_eq!(
            entries[1]["summary"].as_str().map(str::len),
            Some(MAX_WINDOW_SUBJECT_CHARS)
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_full_log_is_rotated_once() {
        let dir = folder("rotation");
        for line in ["first", "second", "third"] {
            append_line(&dir, "t.log", line, 6).expect("writable");
        }
        assert_eq!(lines(&dir, "t.log"), ["third"]);
        assert_eq!(lines(&dir, "t.log.1"), ["second"]);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn only_our_own_messages_are_logged() {
        assert!(logger::is_ours("jarvis_desktop_lib::commands"));
        assert!(logger::is_ours("jarvis_desktop"));
        assert!(!logger::is_ours("reqwest::connect"));
        assert!(!logger::is_ours("jarvis_desktopx"));
    }
}
