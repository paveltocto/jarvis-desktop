# Task 0.5: Build and test baseline

Run on 2026-11-29 at commit `ee4cfbd`. The only extra file in the tree was `docs/AIP_PHASED_PLAN.md`, then untracked and written in Spanish. The results below describe that state; see [After the audit](#after-the-audit).

## Environment

| Item    | Value                                                                                                            |
| ------- | ---------------------------------------------------------------------------------------------------------------- |
| Machine | Apple **M3 Pro, 36 GB**, macOS 27.2.1, arm64 (the AIP benchmark target is M3 with 24 GB, F-15)                   |
| Node    | 24.18.0 (CI uses 22)                                                                                             |
| pnpm    | 10.28.0                                                                                                          |
| Rust    | 1.100.0 (pinned)                                                                                                 |
| Ollama  | 0.40.17 client; server **not running**. Listed models: `qwen3.5:4b`, `qwen3-coder`, `qwen3.5-4b-jarvis-ca776b6b` |

## Automated checks

| Command                                     | Result   | Detail                                                                                                                     |
| ------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile`            | pass     |                                                                                                                            |
| `pnpm check`                                | **fail** | Typecheck and lint pass. `format:check` failed only on `docs/AIP_PHASED_PLAN.md`, so `pnpm test` did not run as part of it |
| `prettier --check` on tracked files         | pass     |                                                                                                                            |
| `pnpm test`                                 | pass     | 40 files, 275 tests                                                                                                        |
| `pnpm build`                                | pass     | Warning: some chunks exceed 500 kB (largest `index`, 598 kB)                                                               |
| `cargo fmt --check`                         | pass     |                                                                                                                            |
| `cargo clippy --all-targets -- -D warnings` | pass     | The failure described in MIGRATION_PLAN section 10 did not occur (F-14)                                                    |
| `cargo test`                                | pass     | 118 passed, 2 ignored                                                                                                      |

### After the audit

The plan was then committed, translated to English and formatted with Prettier. `pnpm check` then passed in full on the same machine: typecheck, lint, format check, and 40 test files with 275 tests. The change touches documentation only, so the build and Rust checks above were not repeated.

**Not run:**

- `cargo test live_ -- --ignored` (starts Chrome and uses the network).
- `pnpm tauri build` (installer).
- The Windows build and CI. CI status for this commit was not checked.

## Manual smoke tests on a Mac

**None were run in this audit.** They need a person at the Mac, system permissions, API keys and test accounts. Nothing below is verified. The detailed steps are in [TESTING_ON_MAC.md](../../TESTING_ON_MAC.md).

| Area                                                   | Needs                      | Result  | Notes |
| ------------------------------------------------------ | -------------------------- | ------- | ----- |
| Window, tray, shortcut, onboarding                     | Mac                        | Not run |       |
| Voice: wake word (Spanish accent, false triggers)      | Microphone, Gemini key     | Not run |       |
| Voice: conversation, interruption, latency, RAM, CPU   | Microphone, Gemini key     | Not run |       |
| Core tools, reminders, rules, tasks, widgets           | Mac                        | Not run |       |
| Scheduler with the window hidden and after a restart   | Mac                        | Not run |       |
| Files, documents, browser, YouTube                     | Folder permissions, Chrome | Not run |       |
| Gmail, Calendar, Spotify, Discord, OpenRouter/DeepSeek | Test accounts and keys     | Not run |       |
| Telegram remote control                                | Test bot                   | Not run |       |
| Computer control, AppleScript, terminal, WhatsApp      | Accessibility, Automation  | Not run |       |
| Screen vision, visual click, guardian                  | Screen Recording           | Not run |       |
| Camera and gestures                                    | Camera                     | Not run |       |
| QuickJS: dialogs, limits, saved tools                  | Mac                        | Not run |       |
| Hologram window and dialog interplay                   | Mac                        | Not run |       |
