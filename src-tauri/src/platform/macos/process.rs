//! Running a program with a time limit and bounded output.

use super::super::{PlatformError, Result, ShellOutput};
use std::io::Read;
use std::os::unix::process::CommandExt;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex, mpsc};
use std::time::{Duration, Instant};

/// Output kept from each stream; the rest is read and dropped.
const MAX_OUTPUT_BYTES: usize = 16 * 1024;
const POLL: Duration = Duration::from_millis(25);
/// How long to wait for the output after the program ended. A background
/// child can keep the pipes open forever.
const DRAIN_LIMIT: Duration = Duration::from_millis(500);

fn failed(message: impl Into<String>) -> PlatformError {
    PlatformError::Failed {
        message: message.into(),
    }
}

struct Collector {
    bytes: Arc<Mutex<Vec<u8>>>,
    done: mpsc::Receiver<()>,
}

impl Collector {
    fn start(mut stream: impl Read + Send + 'static) -> Self {
        let bytes = Arc::new(Mutex::new(Vec::new()));
        let (finished, done) = mpsc::channel();
        let target = Arc::clone(&bytes);
        std::thread::spawn(move || {
            let mut chunk = [0u8; 4096];
            while let Ok(read) = stream.read(&mut chunk) {
                if read == 0 {
                    break;
                }
                if let Ok(mut kept) = target.lock() {
                    let room = MAX_OUTPUT_BYTES.saturating_sub(kept.len());
                    kept.extend_from_slice(&chunk[..read.min(room)]);
                }
            }
            let _ = finished.send(());
        });
        Self { bytes, done }
    }

    fn finish(self) -> String {
        let _ = self.done.recv_timeout(DRAIN_LIMIT);
        self.bytes
            .lock()
            .map(|kept| String::from_utf8_lossy(&kept).trim_end().to_owned())
            .unwrap_or_default()
    }
}

/// Runs `command`, killing it and everything it started after `limit`.
pub fn run_limited(mut command: Command, limit: Duration) -> Result<ShellOutput> {
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        // Its own process group, so the whole tree can be stopped.
        .process_group(0)
        .spawn()
        .map_err(|error| failed(format!("could not start the program: {error}")))?;
    let stdout = child.stdout.take().map(Collector::start);
    let stderr = child.stderr.take().map(Collector::start);
    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if started.elapsed() < limit => std::thread::sleep(POLL),
            Ok(None) => {
                let group = format!("-{}", child.id());
                let _ = Command::new("/bin/kill")
                    .args(["-KILL", "--", &group])
                    .status();
                let _ = child.kill();
                let _ = child.wait();
                return Err(failed(format!(
                    "it was stopped after {} seconds; it may have done part of its work",
                    limit.as_secs()
                )));
            }
            Err(error) => return Err(failed(format!("could not wait for it: {error}"))),
        }
    };
    Ok(ShellOutput {
        status: status.code().unwrap_or(-1),
        stdout: stdout.map(Collector::finish).unwrap_or_default(),
        stderr: stderr.map(Collector::finish).unwrap_or_default(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sh(script: &str) -> Command {
        let mut command = Command::new("/bin/sh");
        command.args(["-c", script]);
        command
    }

    #[test]
    fn reports_status_and_both_streams() {
        let output = run_limited(sh("echo out; echo err >&2; exit 3"), Duration::from_secs(5))
            .expect("runs");
        assert_eq!(output.status, 3);
        assert_eq!(output.stdout, "out");
        assert_eq!(output.stderr, "err");
    }

    #[test]
    fn stops_a_program_that_takes_too_long() {
        let started = Instant::now();
        let result = run_limited(sh("sleep 30"), Duration::from_millis(200));
        assert!(result.is_err());
        assert!(started.elapsed() < Duration::from_secs(5));
    }

    #[test]
    fn does_not_wait_for_a_background_child() {
        let started = Instant::now();
        let output = run_limited(sh("echo hi; sleep 5 &"), Duration::from_secs(10)).expect("runs");
        assert_eq!(output.stdout, "hi");
        assert!(started.elapsed() < Duration::from_secs(4));
    }

    #[test]
    fn keeps_a_bounded_amount_of_output() {
        let output =
            run_limited(sh("yes | head -c 200000"), Duration::from_secs(10)).expect("runs");
        assert!(output.stdout.len() <= MAX_OUTPUT_BYTES);
    }
}
