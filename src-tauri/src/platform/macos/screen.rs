//! Screenshots and the window list through `xcap`.

use super::super::{PlatformError, Result, ScreenImage, WindowInfo};
use core_graphics::access::ScreenCaptureAccess;
use xcap::{Monitor, Window};

/// Windows smaller than this are menu bar items and other fragments.
const MIN_WINDOW_SIDE: u32 = 60;

fn failed(error: impl std::fmt::Display) -> PlatformError {
    PlatformError::Failed {
        message: format!("screen access failed: {error}"),
    }
}

/// Without the permission macOS returns pictures and window lists with other
/// apps' content missing instead of an error.
fn ensure_access() -> Result<()> {
    let access = ScreenCaptureAccess;
    // `request` shows the system prompt the first time.
    if access.preflight() || access.request() {
        return Ok(());
    }
    Err(PlatformError::Failed {
        message: "JARVIS cannot see the screen. The user must allow it in System Settings > Privacy & Security > Screen Recording, then restart JARVIS".to_owned(),
    })
}

pub fn capture(index: usize) -> Result<ScreenImage> {
    ensure_access()?;
    let mut monitors = Monitor::all().map_err(failed)?;
    // The main display first.
    monitors.sort_by_key(|monitor| !monitor.is_primary().unwrap_or(false));
    let count = monitors.len();
    let monitor = monitors
        .into_iter()
        .nth(index)
        .ok_or_else(|| PlatformError::Failed {
            message: format!("there is no display number {index}; there are {count}"),
        })?;
    Ok(ScreenImage {
        x: monitor.x().map_err(failed)?,
        y: monitor.y().map_err(failed)?,
        width: monitor.width().map_err(failed)?,
        height: monitor.height().map_err(failed)?,
        image: monitor.capture_image().map_err(failed)?,
    })
}

/// The windows on screen, with the process that owns each one.
pub fn windows() -> Result<Vec<(WindowInfo, u32)>> {
    ensure_access()?;
    let mut found = Vec::new();
    for window in Window::all().map_err(failed)? {
        let (Ok(id), Ok(pid), Ok(app_name)) = (window.id(), window.pid(), window.app_name()) else {
            continue;
        };
        let title = window.title().unwrap_or_default();
        let large = window.width().unwrap_or(0) >= MIN_WINDOW_SIDE
            && window.height().unwrap_or(0) >= MIN_WINDOW_SIDE;
        if title.is_empty() || !large {
            continue;
        }
        found.push((
            WindowInfo {
                id: u64::from(id),
                app_name,
                title,
            },
            pid,
        ));
    }
    Ok(found)
}
