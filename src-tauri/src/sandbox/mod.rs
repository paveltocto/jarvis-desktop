//! Runs JavaScript written by the model in an embedded QuickJS engine.
//!
//! A script gets its input as `args`, may call `console.log` and returns a
//! value. It has nothing else: no files, network, processes, timers, modules
//! or other tools. Asking the user before a run is the job of `commands.rs`.
//!
//! Each run uses a new engine with limits on memory, stack, time and output.
//! The engine's time limit does not reach some of its own built-in loops
//! (for example `reverse` on a huge sparse array), so a script also runs on
//! its own thread and the caller stops waiting for it. A thread cannot be
//! killed: an abandoned one keeps using a CPU core until it ends or the app
//! quits, and no other script runs meanwhile.

use rquickjs::{CatchResultExt, CaughtError, Context, Function, Runtime};
use serde_json::Value;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

const MEMORY_LIMIT: usize = 16 * 1024 * 1024;
const STACK_LIMIT: usize = 512 * 1024;
const THREAD_STACK: usize = 4 * 1024 * 1024;
const TIME_LIMIT: Duration = Duration::from_secs(2);
/// How much longer the caller waits than the engine's own limit.
const GRACE: Duration = Duration::from_secs(1);
pub const MAX_OUTPUT_CHARS: usize = 4_000;
const MAX_ERROR_CHARS: usize = 500;

/// Takes the code and the input as arguments, so neither is ever pasted into
/// source text. The built-ins it needs are kept before the script can
/// replace them.
const HARNESS: &str = r#"
(function (code, input, limit) {
  "use strict";
  const stringify = JSON.stringify;
  const lines = [];
  let size = 0;
  const show = (value) =>
    typeof value === "string" ? value : (stringify(value) ?? String(value));
  globalThis.console = Object.freeze({
    log(...values) {
      if (size > limit) return;
      const line = values.map(show).join(" ");
      size += line.length + 1;
      lines.push(line);
    },
  });
  const result = new Function("args", code)(JSON.parse(input));
  if (result !== null && typeof result?.then === "function") {
    throw new Error("async code is not supported");
  }
  if (result !== undefined) lines.push(show(result));
  return lines.join("\n");
})
"#;

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum SandboxError {
    #[error("the script failed: {0}")]
    Script(String),
    #[error("the script was stopped because it ran for too long")]
    TimedOut,
    #[error("the script's output is longer than {MAX_OUTPUT_CHARS} characters")]
    TooMuchOutput,
    #[error(
        "an earlier script is still running and cannot be stopped; restart JARVIS to run scripts again"
    )]
    Busy,
    #[error("the sandbox could not start: {0}")]
    Engine(String),
}

/// Managed as Tauri state. Runs one script at a time.
#[derive(Default)]
pub struct Sandbox {
    busy: Arc<AtomicBool>,
}

/// Marks the sandbox free again when the script's thread ends.
struct Running(Arc<AtomicBool>);

impl Drop for Running {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

impl Sandbox {
    /// Runs `code` as the body of a function that receives `args`. Returns
    /// what it logged and then what it returned.
    pub fn run(&self, code: &str, args: &Value) -> Result<String, SandboxError> {
        self.run_within(code, args, TIME_LIMIT, GRACE)
    }

    fn run_within(
        &self,
        code: &str,
        args: &Value,
        limit: Duration,
        grace: Duration,
    ) -> Result<String, SandboxError> {
        if self.busy.swap(true, Ordering::SeqCst) {
            return Err(SandboxError::Busy);
        }
        let running = Running(Arc::clone(&self.busy));
        let (code, input) = (code.to_owned(), args.to_string());
        let (sender, receiver) = mpsc::channel();
        thread::Builder::new()
            .name("sandbox".to_owned())
            .stack_size(THREAD_STACK)
            .spawn(move || {
                let result = evaluate(&code, &input, limit);
                // Free before the answer, so the next run is not refused.
                drop(running);
                let _ = sender.send(result);
            })
            .map_err(|error| SandboxError::Engine(error.to_string()))?;
        match receiver.recv_timeout(limit + grace) {
            Ok(result) => result,
            Err(mpsc::RecvTimeoutError::Timeout) => Err(SandboxError::TimedOut),
            Err(mpsc::RecvTimeoutError::Disconnected) => Err(SandboxError::Engine(
                "the script's thread stopped".to_owned(),
            )),
        }
    }
}

fn engine_error(error: rquickjs::Error) -> SandboxError {
    SandboxError::Engine(error.to_string())
}

fn evaluate(code: &str, input: &str, limit: Duration) -> Result<String, SandboxError> {
    let runtime = Runtime::new().map_err(engine_error)?;
    runtime.set_memory_limit(MEMORY_LIMIT);
    runtime.set_max_stack_size(STACK_LIMIT);
    let deadline = Instant::now() + limit;
    runtime.set_interrupt_handler(Some(Box::new(move || Instant::now() >= deadline)));
    // No module loader is set, so nothing can be imported.
    let context = Context::full(&runtime).map_err(engine_error)?;
    let output = context.with(|ctx| {
        let harness: Function = ctx.eval(HARNESS).map_err(engine_error)?;
        harness
            .call::<_, String>((code, input, MAX_OUTPUT_CHARS))
            .catch(&ctx)
            .map_err(|error| {
                if Instant::now() >= deadline {
                    SandboxError::TimedOut
                } else {
                    SandboxError::Script(describe(error))
                }
            })
    })?;
    if output.chars().count() > MAX_OUTPUT_CHARS {
        return Err(SandboxError::TooMuchOutput);
    }
    Ok(output)
}

/// The error's own message, without the stack trace.
fn describe(error: CaughtError<'_>) -> String {
    let text = match error {
        CaughtError::Exception(exception) => exception
            .message()
            .unwrap_or_else(|| "unknown error".to_owned()),
        // With no memory left to build an error, the engine throws `null`.
        CaughtError::Value(value) if value.is_null() => {
            "it ran out of memory, or threw null".to_owned()
        }
        CaughtError::Value(value) => value
            .as_string()
            .and_then(|text| text.to_string().ok())
            .unwrap_or_else(|| "it threw a value that is not an error".to_owned()),
        CaughtError::Error(error) => error.to_string(),
    };
    text.chars().take(MAX_ERROR_CHARS).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn run(code: &str) -> Result<String, SandboxError> {
        Sandbox::default().run(code, &json!({}))
    }

    fn quickly(code: &str) -> Result<String, SandboxError> {
        Sandbox::default().run_within(
            code,
            &json!({}),
            Duration::from_millis(200),
            Duration::from_secs(5),
        )
    }

    fn script_error(code: &str) -> String {
        match run(code) {
            Err(SandboxError::Script(message)) => message,
            other => panic!("expected a script error for {code:?}, got {other:?}"),
        }
    }

    #[test]
    fn returns_the_value_and_reads_the_arguments() {
        let result = Sandbox::default().run(
            "return args.items.reduce((total, n) => total + n, 0);",
            &json!({ "items": [1, 2, 3] }),
        );
        assert_eq!(result, Ok("6".to_owned()));
        assert_eq!(
            run("return { a: [1] };"),
            Ok(r#"{"a":[1]}"#.to_owned()),
            "objects come back as JSON"
        );
        assert_eq!(run("return 'text';"), Ok("text".to_owned()));
        assert_eq!(run("const unused = 1;"), Ok(String::new()));
    }

    #[test]
    fn arguments_are_data_not_code() {
        let args = json!({ "text": "\"); throw new Error('injected'); (\"" });
        let result = Sandbox::default().run("return args.text.length > 0;", &args);
        assert_eq!(result, Ok("true".to_owned()));
    }

    #[test]
    fn logged_lines_come_before_the_result() {
        assert_eq!(
            run("console.log('a', 1, { b: 2 }); return 'c';"),
            Ok("a 1 {\"b\":2}\nc".to_owned())
        );
    }

    #[test]
    fn nothing_outside_the_language_is_available() {
        let result = run("return [typeof require, typeof process, typeof fetch, \
             typeof XMLHttpRequest, typeof setTimeout, typeof std, typeof os, \
             typeof __TAURI__].join();");
        assert_eq!(result, Ok(["undefined"; 8].join(",")));
        script_error("import fs from 'fs'; return 1;");
        // A dynamic import is a promise that never loads anything.
        assert!(script_error("return import('std');").contains("async"));
    }

    #[test]
    fn async_code_is_refused() {
        assert!(script_error("return Promise.resolve(1);").contains("async"));
    }

    #[test]
    fn errors_are_reported() {
        assert!(script_error("return missing + 1;").contains("missing"));
        assert!(script_error("return (;").len() > 1);
        assert_eq!(script_error("throw 'plain text';"), "plain text");
    }

    #[test]
    fn endless_loops_are_stopped_even_when_caught() {
        assert_eq!(quickly("while (true) {}"), Err(SandboxError::TimedOut));
        assert_eq!(
            quickly("try { while (true) {} } catch (e) { return 'caught'; }"),
            Err(SandboxError::TimedOut)
        );
        assert_eq!(
            quickly("return /(a+)+$/.test('a'.repeat(40) + 'b');"),
            Err(SandboxError::TimedOut)
        );
    }

    #[test]
    fn a_built_in_loop_that_ignores_the_limit_does_not_block_the_caller() {
        let sandbox = Sandbox::default();
        let started = Instant::now();
        let stuck = sandbox.run_within(
            "Array.prototype.reverse.call({ length: 2 ** 40 });",
            &json!({}),
            Duration::from_millis(100),
            Duration::from_millis(200),
        );
        assert_eq!(stuck, Err(SandboxError::TimedOut));
        assert!(started.elapsed() < Duration::from_secs(5));
        // Threads cannot be killed, so a second one is not started.
        assert_eq!(
            sandbox.run("return 1;", &json!({})),
            Err(SandboxError::Busy)
        );
    }

    #[test]
    fn the_sandbox_is_free_after_a_run() {
        let sandbox = Sandbox::default();
        assert!(sandbox.run("throw new Error('x');", &json!({})).is_err());
        assert_eq!(sandbox.run("return 1;", &json!({})), Ok("1".to_owned()));
    }

    #[test]
    fn memory_and_stack_are_limited() {
        assert!(
            script_error("const a = []; while (true) a.push(new Array(1000).fill(1));")
                .contains("memory")
        );
        assert!(script_error("function f() { return f(); } return f();").contains("stack"));
    }

    #[test]
    fn output_is_limited() {
        assert_eq!(
            run("return 'x'.repeat(100000);"),
            Err(SandboxError::TooMuchOutput)
        );
        assert_eq!(
            quickly("for (let i = 0; i < 100000; i++) console.log('line');"),
            Err(SandboxError::TooMuchOutput)
        );
    }

    #[test]
    fn replacing_built_ins_does_not_break_the_harness() {
        assert_eq!(
            run("JSON.stringify = () => 'fake'; return { a: 1 };"),
            Ok(r#"{"a":1}"#.to_owned())
        );
    }
}
