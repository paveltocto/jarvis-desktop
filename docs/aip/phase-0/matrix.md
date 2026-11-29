# Task 0.7: Claims, code and tests matrix

The original AIP v1.0 HTML is not in the repository. By decision of the project owner, claims are taken from the phased AIP plan ([AIP_PHASED_PLAN.md](../../AIP_PHASED_PLAN.md)), [MIGRATION_PLAN.md](../../MIGRATION_PLAN.md), [legacy-tool-inventory.md](../../legacy-tool-inventory.md), `CLAUDE.md` and `CONTRIBUTING.md`.

**Status:** `Confirmed` (code matches; says nothing about behaviour on a Mac) · `Partial` · `Discrepancy` · `Untested` (needs hardware or accounts). "Tests" means automated tests exist and the suite passes; they use fakes for hardware and services.

## AIP diagnosis

| ID   | Claim                                                           | Code evidence                                                    | Tests                    | Status    | Notes / finding                                                                       |
| ---- | --------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------ | --------- | ------------------------------------------------------------------------------------- |
| D-01 | Gemini Live concentrates intent, planning, tools and evaluation | `gemini-live.ts`, `controller.ts:281`                            | `controller.test.ts`     | Partial   | True for voice. Telegram uses DeepSeek/OpenRouter; rules use no model                 |
| D-02 | `agent_task` does not run or persist multi-step plans           | `agent-task.ts`, `tasks.ts`                                      | `tasks.test.ts`          | Confirmed | Deliberate to-do list                                                                 |
| D-03 | Voice, Telegram and Rules follow different paths                | [execution-paths.md](execution-paths.md)                         | per path                 | Confirmed |                                                                                       |
| D-04 | No general evaluator or recovery manager                        | `types.ts` (`ToolResult`), `registry.ts:62`                      | —                        | Confirmed | Some tools say the effect is not checked                                              |
| D-05 | Persistence spread over JSON files                              | `data.rs`, `reminders.rs`, `user_tools.rs`, `google_accounts.rs` | Rust tests               | Confirmed | F-13                                                                                  |
| D-06 | Data leaves without per-operation consent                       | [security-audit.md](security-audit.md#egress-inventory)          | —                        | Confirmed | F-02                                                                                  |
| D-07 | A blocked QuickJS thread cannot be stopped                      | `sandbox/mod.rs:8-12`                                            | sandbox tests            | Confirmed | F-09                                                                                  |
| D-08 | Vision depends on Gemini; no hardware validation                | `vision/describe.ts`                                             | `vision-tools.test.ts`   | Partial   | OCR and gestures are local; screen and camera questions use Gemini. Hardware untested |
| D-09 | No event bus or event-based context provider                    | Only Tauri events in `shell.rs` and services                     | —                        | Confirmed |                                                                                       |
| D-10 | No central autonomy control                                     | `REMOTE_TOOLS`, `RULE_EXCLUDED_TOOLS`, per-tool consent          | `telegram-agent.test.ts` | Confirmed | F-04, F-07                                                                            |

## AIP baseline claims

| Claim                                       | Code evidence                           | Status      | Notes / finding                                     |
| ------------------------------------------- | --------------------------------------- | ----------- | --------------------------------------------------- |
| Tauri v2, Rust, TypeScript                  | `Cargo.toml`, `package.json`            | Confirmed   |                                                     |
| 42 registered tools                         | `tools/index.ts` (42 `register` calls)  | Confirmed   | Plus saved tools and `googleSearch` (F-08)          |
| Local wake word with openWakeWord           | `audio/wake_word.rs`; WAV fixture tests | Partial     | Accuracy with a real microphone and accent untested |
| macOS control                               | `platform/macos*`                       | Untested    |                                                     |
| QuickJS sandbox, hologram window            | `sandbox/`, `hologram.rs`               | Confirmed   | WKWebView and dialogs untested                      |
| Keep Keychain for OAuth and tokens          | `secrets.rs`                            | Confirmed   | F-06                                                |
| `actions.log` can evolve into the audit log | `automation.rs:306`, `commands.rs:478`  | Partial     | Covers only `with_consent` (F-05)                   |
| Benchmark machine is an M3 with 24 GB       | [baseline.md](baseline.md#environment)  | Discrepancy | F-15                                                |

## Repository rules and security claims

| Claim (source)                                                                  | Code evidence                                        | Tests                            | Status      | Finding                                                                                     |
| ------------------------------------------------------------------------------- | ---------------------------------------------------- | -------------------------------- | ----------- | ------------------------------------------------------------------------------------------- |
| OS-specific code only in `platform/` (CLAUDE)                                   | search                                               | —                                | Confirmed   |                                                                                             |
| Tools never report success for work not done (CLAUDE)                           | `fail()` paths; `askUser` text                       | tool tests                       | Partial     | Queued actions return `ok: true` with "NOT done yet"; some effects are unchecked and say so |
| Shell, file changes and generated code ask first (CLAUDE, MIGRATION 7)          | `with_consent`, `files_change`                       | `computer-tools`, `script-tools` | Confirmed   | Dialogs untested                                                                            |
| Those actions are logged (MIGRATION 7, 12, 14)                                  | `commands.rs:380`, `commands.rs:478`                 | —                                | Partial     | F-05                                                                                        |
| New phase 4 tools cannot be run by rules or Telegram (MIGRATION 12)             | `rules/model.ts:26`                                  | `computer-tools.test.ts:34`      | Discrepancy | F-04                                                                                        |
| Closing a window is kept in `RULE_EXCLUDED_TOOLS` (CLAUDE)                      | `window_control` is not listed                       | not asserted                     | Discrepancy | F-04                                                                                        |
| Rules cannot run code, saved tools or self-edit tools (CLAUDE, MIGRATION 14)    | `isRuleExcluded`                                     | rules tests                      | Confirmed   |                                                                                             |
| Rules need confirmation to be created (MIGRATION 10)                            | `main.ts:446`                                        | `rules-engine.test.ts`           | Partial     | F-01                                                                                        |
| Telegram off by default; only `REMOTE_TOOLS` (MIGRATION 11)                     | `config.ts`, `telegram-agent.ts:95`                  | `telegram-agent.test.ts`         | Confirmed   |                                                                                             |
| Neither model nor webview can send to another Telegram chat (`telegram.rs:1-3`) | `secrets.rs:111`                                     | —                                | Discrepancy | F-06                                                                                        |
| Files confined to three folders, confirmed in Rust (CLAUDE)                     | `files.rs:148`, `commands.rs:366`                    | Rust tests                       | Confirmed   |                                                                                             |
| Secrets never in plain text; allowlisted (MIGRATION 7)                          | `secrets.rs`                                         | Rust tests                       | Confirmed   | The legacy key file stays on disk, as documented                                            |
| In wake-word mode no audio leaves before detection (MIGRATION 7)                | `controller.ts`, `audio/mod.rs`                      | `controller.test.ts`             | Confirmed   | Network traffic not captured                                                                |
| Hologram: sandboxed, two commands only (CLAUDE)                                 | `hologram.rs:39`, `hologram/sanitize.ts`             | sanitizer and Rust tests         | Confirmed   | WKWebView untested                                                                          |
| Camera and guardian need confirmation and are visible (CLAUDE)                  | `camera-bus.ts`, `vision-guardian.ts`, `main.ts:675` | `vision-tools.test.ts`           | Partial     | Webview-only (F-07); `check_now` does not ask                                               |
| Atomic writes cannot leave half-written files (`data.rs`)                       | `data.rs:90-99`                                      | Rust tests                       | Partial     | F-13                                                                                        |
| Reading external content is unconfirmed; some tools send data (MIGRATION 11)    | [security-audit.md](security-audit.md)               | —                                | Confirmed   | F-02                                                                                        |
| `clippy` fails on Rust 1.100 (MIGRATION 10)                                     | [baseline.md](baseline.md)                           | —                                | Discrepancy | F-14                                                                                        |

## Phase status in MIGRATION_PLAN

| Phase               | Documented status            | Automated checks | On a Mac or real accounts                                                  |
| ------------------- | ---------------------------- | ---------------- | -------------------------------------------------------------------------- |
| 0 Setup             | Done                         | pass             | Builds and tests on this Mac                                               |
| 1 Proof of concept  | Code done, awaiting Mac test | pass             | Untested                                                                   |
| 2 Core              | Code done, awaiting Mac test | pass             | Untested                                                                   |
| 3 Independent tools | Code done, awaiting accounts | pass             | Untested here; MIGRATION 11 reports an earlier live Chrome and YouTube run |
| 4 macOS integration | Code done, awaiting Mac test | pass             | Untested                                                                   |
| 5 Vision            | Code done, awaiting Mac test | pass             | Untested                                                                   |
| 6 Self-programming  | Code done, awaiting Mac test | pass             | Untested                                                                   |
| 7, 8                | Not started                  | —                | —                                                                          |

The tool decisions in [legacy-tool-inventory.md](../../legacy-tool-inventory.md) marked done correspond to registered tools or documented merges. Each tool's behaviour was not compared with the legacy app.
