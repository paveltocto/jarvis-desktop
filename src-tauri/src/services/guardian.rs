//! The timer of `vision_guardian`. It lives in Rust because macOS slows the
//! timers of a hidden window. It only tells the webview when to look; the
//! webview takes the screenshot and analyses it. It always starts off, so the
//! screen is never watched without the user turning it on in this run.

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

/// Frontend event, without payload.
pub const EVENT_TICK: &str = "guardian:tick";
pub const MIN_INTERVAL: Duration = Duration::from_secs(30);
pub const MAX_INTERVAL: Duration = Duration::from_secs(3_600);
const POLL: Duration = Duration::from_secs(1);

#[derive(Debug, Default)]
struct Schedule {
    interval: Option<Duration>,
    next: Option<Instant>,
}

#[derive(Debug, Default, Clone)]
pub struct Guardian(Arc<Mutex<Schedule>>);

impl Guardian {
    /// Starts watching every `seconds` (kept within the limits), or stops.
    /// Returns the interval in use.
    pub fn set(&self, seconds: Option<u64>, now: Instant) -> Option<u64> {
        let interval = seconds.map(|s| Duration::from_secs(s).clamp(MIN_INTERVAL, MAX_INTERVAL));
        if let Ok(mut schedule) = self.0.lock() {
            schedule.interval = interval;
            schedule.next = interval.map(|every| now + every);
        }
        interval.map(|every| every.as_secs())
    }

    /// Whether it is time to look again.
    pub fn take_due(&self, now: Instant) -> bool {
        let Ok(mut schedule) = self.0.lock() else {
            return false;
        };
        match (schedule.interval, schedule.next) {
            (Some(every), Some(next)) if now >= next => {
                schedule.next = Some(now + every);
                true
            }
            _ => false,
        }
    }
}

pub fn spawn_timer(app: AppHandle, guardian: Guardian) {
    let spawned = std::thread::Builder::new()
        .name("vision-guardian".into())
        .spawn(move || {
            loop {
                std::thread::sleep(POLL);
                if guardian.take_due(Instant::now()) {
                    let _ = app.emit(EVENT_TICK, ());
                }
            }
        });
    if let Err(error) = spawned {
        log::error!("could not start the vision guardian timer: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn is_off_until_turned_on() {
        let guardian = Guardian::default();
        assert!(!guardian.take_due(Instant::now() + MAX_INTERVAL));
    }

    #[test]
    fn fires_once_per_interval_and_stops() {
        let guardian = Guardian::default();
        let start = Instant::now();
        assert_eq!(guardian.set(Some(60), start), Some(60));
        assert!(!guardian.take_due(start + Duration::from_secs(59)));
        assert!(guardian.take_due(start + Duration::from_secs(60)));
        assert!(!guardian.take_due(start + Duration::from_secs(61)));
        assert_eq!(guardian.set(None, start), None);
        assert!(!guardian.take_due(start + MAX_INTERVAL));
    }

    #[test]
    fn keeps_the_interval_within_limits() {
        let guardian = Guardian::default();
        assert_eq!(guardian.set(Some(1), Instant::now()), Some(30));
        assert_eq!(guardian.set(Some(999_999), Instant::now()), Some(3_600));
    }
}
