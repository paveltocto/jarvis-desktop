# Migration plan: JARVIS → Tauri v2 (macOS first, Windows later)

This repository replaces the Python/PyQt6 app in [`paveltocto/jarvis-ai`](https://github.com/paveltocto/jarvis-ai). The legacy app stays as the behavioural reference until the migration is finished.

## 1. Goals

- A native, lightweight desktop app that runs in the background at all times.
- **v1 on macOS** (Apple Silicon and Intel), shipped as a signed and notarized `.dmg`.
- **Windows later**, without a rewrite: everything OS-specific is isolated from day one.
- Fix the legacy problems: stubs that report fake success, tools declared without a module, an automation engine that never runs its actions, and microphone audio streamed to the cloud without a wake word.

## 2. Architecture

The split between the two sides:

- **Rust backend**: services that must keep running while the window is hidden (microphone, wake word, global shortcuts, scheduler, rules, Telegram) and every call into the operating system.
- **WebView (TypeScript)**: the UI (orb, widgets, settings), the Gemini Live voice session, audio playback and vision (MediaPipe, OCR).

Reason: macOS throttles JavaScript timers in hidden windows (App Nap). Rust services are not affected.

```
jarvis-desktop/
  src/                         # Frontend (TypeScript + Vite)
    platform.ts                # typed wrapper around the platform_info command
    tools/                     # tool registry + tools implemented in TypeScript
    orb/                       # holographic orb (canvas 2D, port of legacy sphere.html)
    widgets/                   # (phase 2) clock, weather, Spotify, system, todo, notes, files
    settings/                  # (phase 2)
    voice/                     # voice state machine, Gemini Live session, Web Audio playback
    vision/                    # (phase 5) MediaPipe gestures, tesseract.js
  src-tauri/
    src/
      lib.rs                   # app setup
      commands.rs              # Tauri commands exposed to the frontend
      platform/
        mod.rs                 # Platform trait, capabilities, OS selection
        macos.rs               # real implementation (v1)
        windows.rs             # reports Unsupported until phase 8
        unsupported.rs         # Linux and other OSes (development and CI only)
      audio/                   # microphone capture (cpal), resampling, wake word (tract)
      secrets.rs               # API keys in the OS credential store
      shell.rs                 # tray, global shortcut, window helpers
      services/                # (phase 2) scheduler, rules, Telegram, memory, protocols, config
      sandbox/                 # (phase 6) execution of generated code (rquickjs)
    capabilities/              # Tauri v2 permissions per window
  docs/
  .github/workflows/ci.yml     # macOS + Windows
```

### Platform layer (Rust)

`src-tauri/src/platform/mod.rs` defines the `Platform` trait. Every method has a default implementation that returns `PlatformError::Unsupported`. A platform opts in to a feature by overriding the method **and** listing the matching `Capability`.

Rules:

- `#[cfg(target_os = ...)]` appears **only** inside `platform/`.
- Each tool declares `platforms` (operating systems) and `requires` (capabilities). The tool registry **only offers the model the tools the current platform supports**. A tool never reports success for work it did not do.

## 3. Technology

| Area                     | Technology                                                                                                                                                            |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desktop framework        | **Tauri v2** (WKWebView on macOS, WebView2 on Windows)                                                                                                                |
| Backend                  | **Rust** stable (edition 2024), `serde`, `thiserror`; `tokio` when services arrive                                                                                    |
| Frontend                 | **TypeScript 6 + Vite** (vanilla for the orb; Svelte optional for settings)                                                                                           |
| Tauri plugins            | opener (now); global-shortcut, single-instance, autostart, notification, shell, fs, clipboard-manager, store, http, os, window-state, positioner, updater (as needed) |
| Tray                     | Tauri `TrayIcon` (menu bar on macOS)                                                                                                                                  |
| Microphone               | `cpal`                                                                                                                                                                |
| Wake word                | **openWakeWord** (`hey_jarvis` model, ONNX) run with `tract` (pure Rust, nothing to bundle)                                                                           |
| Voice activity detection | Gemini's server-side VAD; local Silero VAD only if needed later                                                                                                       |
| Voice AI                 | `@google/genai` (Gemini Live API) in the WebView                                                                                                                      |
| Other LLMs               | OpenRouter and DeepSeek over `fetch`                                                                                                                                  |
| Audio playback           | Web Audio API + AudioWorklet                                                                                                                                          |
| Mouse and keyboard       | `enigo`                                                                                                                                                               |
| Screenshots              | `xcap`                                                                                                                                                                |
| Active windows           | `x-win` / `active-win-pos-rs`                                                                                                                                         |
| System stats             | `sysinfo`                                                                                                                                                             |
| Secrets                  | `keyring` v4 (macOS Keychain, Windows Credential Manager)                                                                                                             |
| macOS automation         | AppleScript / JXA through `osascript`                                                                                                                                 |
| Browser automation       | `chromiumoxide` (CDP). A Node sidecar with Playwright only if needed                                                                                                  |
| Gestures                 | `@mediapipe/tasks-vision`                                                                                                                                             |
| OCR                      | `tesseract.js`                                                                                                                                                        |
| Documents                | `pptxgenjs`, `docx`                                                                                                                                                   |
| Google                   | Gmail, Calendar, Drive and Maps REST APIs with OAuth (`oauth2` crate)                                                                                                 |
| Spotify                  | Web API over `fetch`                                                                                                                                                  |
| Telegram                 | Bot API long polling from Rust (`reqwest`)                                                                                                                            |
| Generated-code sandbox   | `rquickjs` (embedded QuickJS with memory and time limits)                                                                                                             |
| Tests                    | `cargo test`, Vitest; WebdriverIO with `tauri-driver` for end-to-end                                                                                                  |
| Code quality             | `clippy`, `rustfmt`, ESLint (typescript-eslint strict), Prettier                                                                                                      |
| CI                       | GitHub Actions: frontend checks on Ubuntu, Rust on `macos-latest` + `windows-latest`                                                                                  |

TypeScript is pinned to 6.x because typescript-eslint does not support TypeScript 7 yet.

## 4. Voice activation (configurable modes)

Legacy behaviour: the microphone is always open and any sound above the noise floor is streamed to Gemini. The wake word only works in sleep mode.

New modes:

1. **"Hey JARVIS" (default).** Audio is processed locally only. On detection: confirmation sound, open the Gemini Live session and stream audio. After N seconds of silence, return to idle and close the session (saves API cost and protects privacy).
2. **Push-to-talk** with a configurable shortcut (default `⌃⌥ Space`, picked in Settings; `⌥ Space` collides with Gemini and ChatGPT for Mac; macOS keyboards have no Insert key).
3. **Always listening**, equivalent to the legacy behaviour, with a noise gate.

While JARVIS speaks, microphone streaming pauses (as in legacy). To allow barge-in later, evaluate echo cancellation (`webrtc-audio-processing`).

Audio flow: `cpal` (Rust) → VAD and wake word → 16 kHz PCM over `tauri::ipc::Channel` → WebView → Gemini Live → 24 kHz audio → Web Audio.

## 5. macOS equivalents

| Feature              | Implementation                                                         | Permission                      |
| -------------------- | ---------------------------------------------------------------------- | ------------------------------- |
| Volume and mute      | `osascript -e "set volume output volume N"`                            | —                               |
| Brightness           | brightness keys via `enigo`, or CoreDisplay                            | Accessibility                   |
| Do Not Disturb       | `shortcuts run "JARVIS Focus On/Off"` (user creates the shortcut once) | —                               |
| Power mode           | `pmset -a lowpowermode 0/1`                                            | Administrator password          |
| Open apps            | `open -a`, list with `mdfind` / `/Applications`                        | —                               |
| Windows              | `x-win` + AppleScript (System Events)                                  | Accessibility, Screen Recording |
| Native UI automation | AppleScript / JXA                                                      | Accessibility, Automation       |
| Mouse and keyboard   | `enigo`                                                                | Accessibility                   |
| Screenshots / vision | `xcap`                                                                 | Screen Recording                |
| Terminal             | `zsh`, with user confirmation                                          | —                               |
| WhatsApp             | `whatsapp://send?phone=…&text=…` + Enter key press                     | Accessibility                   |
| Global shortcut      | global-shortcut plugin                                                 | —                               |
| Microphone / camera  | `cpal` / `getUserMedia`                                                | Microphone, Camera              |

Out of scope for v1: reading system notifications (macOS has no public API for it).

## 6. Phases

| Phase                             | Scope                                                                                                                                                                                                                | Estimate    | Status                                          |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ----------------------------------------------- |
| **0. Setup**                      | Repository, Tauri v2 + Vite + TypeScript, platform layer with Windows reporting Unsupported, tool registry, CI for macOS + Windows, legacy tool inventory                                                            | 2–3 days    | **Done**                                        |
| **1. Proof of concept**           | Transparent orb window, tray, global shortcut, microphone in Rust → Gemini Live → playback, "Hey JARVIS", permissions onboarding, `open_app`, `weather_report`. **Measure RAM, CPU and voice latency on a real Mac** | 3–5 days    | **Code done**: awaiting test on a Mac           |
| **2. Core**                       | Memory, protocols, profile, goals, reminders, scheduler, real rules engine, settings, voices, widgets, import of legacy `config/api_keys.json` into the Keychain                                                     | 1–1.5 weeks | **In progress**: see section 10                 |
| **3. Platform-independent tools** | Weather, YouTube, Spotify, web search, files and organizer, documents, Telegram, OpenRouter/DeepSeek, browser (`chromiumoxide`), Gmail, Calendar, morning brief                                                      | 1 week      | **Code done**: awaiting test with real accounts |
| **4. macOS integration**          | Everything in section 5                                                                                                                                                                                              | 1.5 weeks   | **Code done**: awaiting test on a Mac           |
| **5. Vision and gestures**        | `screen_vision`, `vision_guardian`, `visual_click` (OCR), camera, MediaPipe gestures                                                                                                                                 | 1 week      | **Code done**: awaiting test on a Mac           |
| **6. Safe self-programming**      | `code_helper`, `auto_programmer`, `tool_creator` and `self_edit`: generated JavaScript runs in `rquickjs`, with a restricted capability API and user confirmation. See section 14                                    | 1 week      |                                                 |
| **7. macOS distribution**         | Universal `.dmg`, code signing and notarization (Apple Developer account), Info.plist, auto-updates                                                                                                                  | 2–3 days    |                                                 |
| **8. Windows**                    | `platform/windows.rs` (PowerShell, UI Automation, `enigo`), MSI/NSIS installer, Insert as default shortcut, UI testing on WebView2                                                                                   | 1.5–2 weeks |                                                 |

**macOS total: about 7–9 weeks. Windows: 1.5–2 more weeks.**

The decision for every legacy tool (port, merge, redesign, defer) is in [legacy-tool-inventory.md](legacy-tool-inventory.md).

### Info.plist / macOS configuration (phase 1 and 7)

- `NSMicrophoneUsageDescription`, `NSCameraUsageDescription`, `NSAppleEventsUsageDescription` (AppleScript).
- `NSAppSleepDisabled = true` (prevent App Nap).
- `macOSPrivateApi: true` in `tauri.conf.json` for the transparent window. This blocks Mac App Store distribution; it does not affect the `.dmg`.
- Optional `LSUIElement` (hide from the Dock, menu bar only).

## 7. Security

- API keys in the Keychain, never in plain-text JSON.
- Tauri v2 capabilities: each window can only invoke the commands it needs.
- A strict Content Security Policy in `tauri.conf.json`; loosen it per feature (for example `connect-src` for the Gemini endpoint) instead of disabling it.
- `terminal_agent`, `self_edit` and generated-code execution require user confirmation and are logged.
- Generated code has no access to the file system, the network or the shell. Each version of a script is approved separately.
- In "Hey JARVIS" mode, no audio leaves the machine before the wake word.

## 8. Risks

| Risk                                                             | How it is validated                                                             |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Voice latency Rust → WebView → Gemini                            | Phase 1, measured on a Mac                                                      |
| "Hey JARVIS" false positives or misses with a Spanish accent     | Phase 1; tune the threshold, or train a custom openWakeWord model               |
| CSS and WebGL differences of the orb between WebKit and WebView2 | Phase 1 on macOS, phase 8 on Windows                                            |
| UI automation without pywinauto                                  | Phase 4 (AppleScript) and phase 8 (UI Automation)                               |
| Code signing and notarization                                    | Phase 7; requires an Apple Developer account                                    |
| Escape from the `rquickjs` sandbox, or a script that exhausts it | Phase 6; tests for endless loops, memory and stack exhaustion and large output  |
| The user allows code they do not understand                      | Phase 6; show a plain-language summary with the code, and keep the API harmless |
| Rust learning curve                                              | Keep Rust in small modules; keep tool logic in TypeScript when possible         |

## 9. Phase 1 notes

What was built and verified (on Linux CI-like conditions, without a microphone or a Mac):

- **Wake word**: Rust port of the openWakeWord streaming pipeline using `tract`. Scores match the reference Python implementation to four decimals on test clips. About 3 ms of CPU per 80 ms of audio in release builds.
- **Audio**: `cpal` capture on a dedicated thread, mono mixdown, custom low-pass + interpolation resampler to 16 kHz, input level events, PCM streaming to the WebView over a Tauri `Channel`. End-to-end test: a simulated 48 kHz microphone playing "hey jarvis" fires exactly one detection.
- **Voice controller**: state machine (`off`, `idle`, `connecting`, `listening`, `speaking`) for the three activation modes. Audio spoken while the session connects is buffered and sent, so "Hey JARVIS, open Safari" works in one breath.
- **Gemini Live**: the SDK (3.x) defaults to API version `v1`, where the Live WebSocket returns HTTP 404; the app pins `v1beta`. Verified against the real endpoint: an invalid key is rejected with a clear message.
- **Tools**: `get_current_time`, `open_app` (macOS `open -a`), `weather_report` (wttr.in).
- **Shell**: transparent always-on-top window, tray menu, global shortcut (default `Control+Alt+Space`, configurable, press and release events), single instance, API key in the Keychain, microphone onboarding with a link to System Settings.

Known limitations, to check on a Mac (see [TESTING_ON_MAC.md](TESTING_ON_MAC.md)):

- The model never hears itself because the microphone is not sent while JARVIS speaks; it also means you cannot interrupt by voice in wake-word mode. Push-to-talk interrupts.
- The synthetic Spanish-voiced "hey jarvis" clip scored only 0.04 (English voices: 0.98+). A Spanish accent may need a lower threshold (Settings → Wake-word sensitivity) or a custom model.
- The `hey_jarvis` model is licensed CC BY-NC-SA 4.0 (non-commercial). See [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).
- Settings live in `localStorage` until the settings store arrives in phase 2.

## 10. Phase 2 notes

Done so far:

- **Document store**: `memory`, `profile`, `goals` and `protocols` are JSON files in the app data folder (`data.rs`). Writes are atomic. Changes from concurrent tool calls to one document run in order (`src/data/document-store.ts`).
- **Reminders**: stored by the Rust backend (`reminders.rs`) and fired by a scheduler thread every 15 seconds, so they work while the window is hidden. The window is shown when one fires.
- **Tools**: `save_memory`, `activate_protocol`, `user_profile`, `goals` and `reminder`, with the legacy names and parameters where they still fit.
- **System instruction**: memory, profile, goals and protocol names are included at the start of each voice session.

Settings now live in the `settings` document, with a one-time move from `localStorage`. `shutdown_jarvis` asks for confirmation in the window.

`config/api_keys.json` can be imported from Settings → "Import api_keys.json…". Only the Gemini key is stored for now; other keys are listed as skipped until their feature exists. The file is left on disk, because it holds the keys in plain text: deleting it is a decision for the user.

Settings → "Import memory…" and "Import protocols…" merge the legacy `memory/long_term.json` and `protocols.json`. Entries replace older ones with the same name (memory) or are kept (protocols). Protocols can also be saved by the model with `save_protocol` (only when the user asks for it) and removed from the Protocols list in Settings.

The file pickers are opened by the Rust side with `tauri-plugin-dialog`, so the webview never chooses a path to read.

Widgets (block 4): clock, weather, reminders and goals, shown below the orb in the main window. They are chosen in Settings or with `jarvis_ui_control`. The weather widget uses the `weather_report` tool and a city from Settings. Widget text is set with DOM calls, never as HTML.

Automation (block 5): `rules_engine` holds rules in the `rules` document. Phrase rules use Gemini's input transcription, matched per user turn, each rule at most once per turn. Schedule rules are checked every 15 seconds by the Rust scheduler, which emits `rule:due`; the webview runs the action and sets the next time. A schedule missed by more than two minutes is skipped, not run late, and rules due while JARVIS was closed are advanced without running. Rules cannot run `shutdown_jarvis` or `rules_engine`. Creating a rule always asks for confirmation in the window.

Still open in phase 2: `agent_task` (priority task queue) and `show_hologram` (HTML or URL in an overlay). Each tool's status is in [legacy-tool-inventory.md](legacy-tool-inventory.md).

Known issues:

- `cargo clippy --all-targets -- -D warnings` fails on Rust 1.100 with `chunks_exact_to_as_chunks` in `audio/wake_word.rs` and `result_unit_err` on `audio_stop`. These predate phase 2 and are not fixed in this change.

## 11. Phase 3 notes

All the phase 3 tools are implemented. Weather was already ported in phase 1. Phase 2 still has `agent_task` and `show_hologram` open.

How the sensitive parts work:

- **Files** (`files.rs`): the backend accepts only paths inside Desktop, Documents and Downloads, without `..`, hidden names or symbolic links. A change is planned, shown in a native dialog opened by Rust, and applied only if allowed. Move, copy and rename never replace a file. `open` refuses programs, scripts, installers and link files.
- **Sending and account changes** (email, Telegram, Discord, calendar): the tool queues a question in the window (`src/approvals/queue.ts`) and tells the model that nothing has happened yet. The model does not learn the answer.
- **Credentials**: refresh tokens, the Telegram token and chat id and the OAuth client values cannot be read by the webview (`secrets.rs`). OAuth uses PKCE with a loopback redirect (`services/oauth.rs`); the user brings their own Google and Spotify OAuth clients.
- **Several Google accounts** (up to 5, one shared OAuth client): `services/google_accounts.rs` keeps the list in `google-accounts.json`, which the webview cannot write, and one refresh token per account in the credential store. The email comes from Gmail, so an account without Gmail cannot be added. Reads cover every account unless one is named, and an account that fails is reported next to the others. Sending and creating use the named account or the default; with several accounts and no default the user is asked. The confirmation names the account. Only each account's primary calendar is read. The single Google token of earlier builds is deleted, so that account has to be added again.
- **Telegram remote control** is off by default. Only recent messages from the configured private chat are accepted, and only the tools in `REMOTE_TOOLS` can run.
- **Voice**: the session now closes if a tool takes more than 100 seconds, so an unanswered dialog does not leave the microphone streaming. The change still happens if the user allows it later, but the model does not hear the result.
- **CSP**: `connect-src` gained OpenRouter, DeepSeek, Discord, Gmail, Google APIs and Spotify.

Verified on a Mac with automated tests: a real YouTube search and a real headless Chrome session (`cargo test live_ -- --ignored`). Word, Excel and PowerPoint files were generated in headless Chrome under the app's CSP, without violations. Everything that needs an account or the app window is listed in [TESTING_ON_MAC.md](TESTING_ON_MAC.md).

Known limitations:

- **Prompt injection**: email, web pages, files and search results reach the model. It is told to treat them as information, and sending or changing anything needs confirmation. Reading does not, and some tools send data out without asking (`openrouter_agent`, web addresses opened by `browser_control` or `youtube_video`). Text that tricks the model could use those to leak something it has read.
- The wake-word, voice and `googleSearch` combination has not been checked against the live API.
- `system_monitor` does not report the battery. Moving files to the Trash is implemented on macOS only.
- The Rust build on Windows has not been checked with the new dependencies; CI will show it.

## 12. Phase 4 notes

New tools: `computer_settings`, `list_apps`, `window_control`, `computer_control`, `app_macro`, `native_ui`, `terminal_agent` and `whatsapp`.

- **Confirmation lives in Rust.** An AppleScript can run shell commands, and typing into a terminal runs them too. So input, scripts, commands, WhatsApp and closing a window are confirmed in a native dialog that Rust opens (`with_consent` in `commands.rs`), as file changes are. The webview cannot skip it, and the model gets the real result.
- **The dialog lock is held until the allowed action ends**, so an allowed key press can never answer the next dialog.
- **Review limits** (`automation.rs`): what the user must read is at most 1000 characters and 20 lines, without control or invisible characters.
- **Input never reaches JARVIS**: its window is hidden while input is sent, and keys are sent only if the app named in the dialog is in front.
- What was allowed is appended to `actions.log` in the app data folder.
- These tools cannot be run by rules or from Telegram.
- AppleScript written by the app is fixed text; values are passed as arguments.

Differences from the plan: windows are listed with `xcap` (no `x-win`), and brightness moves in key steps, because setting a percentage needs private APIs.

Verified on a Mac with automated tests only: AppleScript argument passing, the app list, and the time and output limits of commands. Everything that needs a permission is listed in [TESTING_ON_MAC.md](TESTING_ON_MAC.md).

## 13. Phase 5 notes

New tools: `screen_vision` (also replaces `screen_process`), `visual_click`, `vision_guardian` and `camera_bus`.

- **Pictures**: Rust captures the screen (`screen_capture`) and fails without the Screen Recording permission. Questions about a picture go to a separate Gemini `generateContent` call (`src/vision/describe.ts`), not into the Live session.
- **`visual_click`**: `tesseract.js` reads the screenshot on the computer; the match is converted from picture pixels to screen points. With several matches it clicks none until told which.
- **`vision_guardian`**: the timer is in Rust (`services/guardian.rs`). It is never persisted. It turns itself off after three failures in a row.
- **Camera and gestures**: `getUserMedia` and MediaPipe in the webview, only after confirmation. Gestures can start or end a conversation (wake-word mode) and mute; none confirms anything. macOS slows them while the window is hidden.
- **Assets**: `scripts/vision-assets.mjs` copies the OCR and MediaPipe runtimes into `public/vendor/` (about 30 MB, plus the 8 MB gesture model), so nothing is loaded from a CDN.
- **CSP**: `script-src` gained `'wasm-unsafe-eval'`, and `worker-src 'self'` was added. No new network destinations.
- **Privacy and prompt injection**: screen and camera pictures are sent to Google. Text on screen can try to instruct the model; the vision call is told to report it, not follow it, and actions still need confirmation. `screen_vision` and `check_now` do not ask first, so the limitation about reading in section 11 applies to them.

Verified in headless Chrome with the app's CSP: OCR read an English and Spanish test picture, and MediaPipe loaded the gesture model and processed a frame, without violations. WKWebView, the camera and real gestures are not verified.

## 14. Phase 6 design

Not implemented yet. These points should be settled before writing code.

**Scope.** `code_helper`, `tool_creator`, `auto_programmer` and `self_edit`. `self_edit` changes only user-created tool scripts and settings, never the app's source.

**Sandbox** (`src-tauri/src/sandbox/`):

- `rquickjs` is a new dependency. CI must show that it builds on macOS and Windows.
- Each run has limits on memory, stack, time (interrupt handler) and output size.
- No module loading and no `std` or `os` modules.
- Scripts see only an explicit, minimal `jarvis` object. Start with arguments in and a result out.
- Scripts cannot call other tools. Allowing it later would require each such call to ask for its own confirmation.
- Script output reaches the model, so it is treated as information, not as instructions.

**Confirmation.**

- Saving a script and running generated code happen in Rust through `with_consent` (`commands.rs`), so the webview cannot skip the question. What was allowed goes to `actions.log`.
- Generated code asks before it runs, including saved user tools. This follows the rule in `CLAUDE.md`.
- The dialog shows a summary and the code, or the change for an edit. The summary comes from the model, so the code is what the user approves.
- Proposed: limit scripts to what `reviewable` (`automation.rs`) accepts, currently 1000 characters and 20 lines. If that is too small, Rust needs a read-only review window; do not raise the limit of the native dialog.
- The dialog lock is held while the script runs, so the time limit must be short. The voice session closes if a tool takes more than 100 seconds.

**Storage.**

- User tools live in a new `user-tools.json` that only Rust writes, as with `google-accounts.json`. It is not added to `DocumentName`, so the webview cannot save a script without the dialog.
- The `settings` document keeps the webview as its single writer. `self_edit` changes to settings go through `DocumentStore.update`, with an allowlist of the keys it may change and a confirmation.
- The user can list and delete their tools in Settings. Names and code are rendered with DOM calls, never as HTML.

**Registry.**

- User tool names have a `user_` prefix, so they cannot replace a built-in tool.
- Parameters are validated against the `JsonSchema` subset in `src/tools/types.ts`.
- Decide whether a new tool is offered in the current voice session or from the next one. Proposed: the next one.
- Limit the number of user tools and the length of their descriptions, which are sent to the model.

**Rules and Telegram.**

- Add the four tools to `RULE_EXCLUDED_TOOLS`. Also exclude every `user_` tool, which needs a prefix check because the list holds fixed names. Rules run unattended and each run asks.
- Keep all of them out of `REMOTE_TOOLS`.

**Tests.** `cargo test sandbox::` for the limits and the API, Vitest for registering user tools and for the rule exclusions, and a section in [TESTING_ON_MAC.md](TESTING_ON_MAC.md) for the real dialogs.

**Estimate.** 1 week if scripts fit the native dialog. A review window would add a few days.
