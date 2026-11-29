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
| **2. Core**                       | Memory, protocols, profile, goals, reminders, scheduler, real rules engine, settings, voices, widgets, import of legacy `config/api_keys.json` into the Keychain                                                     | 1–1.5 weeks | **Code done**: awaiting test on a Mac           |
| **3. Platform-independent tools** | Weather, YouTube, Spotify, web search, files and organizer, documents, Telegram, OpenRouter/DeepSeek, browser (`chromiumoxide`), Gmail, Calendar, morning brief                                                      | 1 week      | **Code done**: awaiting test with real accounts |
| **4. macOS integration**          | Everything in section 5                                                                                                                                                                                              | 1.5 weeks   | **Code done**: awaiting test on a Mac           |
| **5. Vision and gestures**        | `screen_vision`, `vision_guardian`, `visual_click` (OCR), camera, MediaPipe gestures                                                                                                                                 | 1 week      | **Code done**: awaiting test on a Mac           |
| **6. Safe self-programming**      | `code_helper` (which absorbs `auto_programmer`), `tool_creator` and `self_edit`: generated JavaScript runs in `rquickjs`, with no access to the computer, and asks the user first. See section 14                    | 1 week      | **Code done**: awaiting test on a Mac           |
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

**Tasks**: `agent_task` was redesigned. Legacy kept a priority queue of work for the agent; running tools unattended would skip the user's confirmation, so it is now a to-do list that nothing runs. Tasks have a priority and an optional due date, live in the `tasks` document, and appear in a Tasks widget and in the morning brief. At most 100; when full, the oldest finished one is dropped.

**Hologram**: `show_hologram` shows HTML from the model in a separate window that stays above others. The HTML is untrusted:

- `src/hologram/sanitize.ts` keeps only listed elements and attributes. Scripts, links, forms, refresh tags and remote sources are removed.
- The frame is sandboxed with no permissions, and has a CSP without network access, on top of the app's CSP, which it does not change.
- A fixed label outside the frame says the content was generated.
- The window has no capability file, and the backend lets it call only `hologram_content` and `hologram_close`. The capability alone would not be enough: Tauri lets any local window call the app's own commands.
- Because it stays on top, Rust closes it before every native dialog, before mouse and keyboard input and before screenshots that hide JARVIS (used by `visual_click`), and refuses to open it while the dialog lock is held. The webview closes it when it asks a question in the main window, and does not open it while one is waiting.
- Web addresses are never loaded in it: `open_url` uses the user's browser. Only `http` and `https`.

It has a normal title bar, not the transparent frame first proposed: dragging a window without one needs a capability, which this window does not get.

Rules may run both tools; Telegram may run neither. Each tool's status is in [legacy-tool-inventory.md](legacy-tool-inventory.md).

Verified in headless Chrome with the built page and the app's CSP: hostile HTML (scripts, a refresh tag, links, forms, remote images, CSS and SVG references) made no request to a local server, and Close and Escape asked to close the window. The CSP blocked two CSS addresses that the sanitizer leaves in place. WebKit, the real window and the dialog interplay are not verified.

Known issues:

- `cargo clippy --all-targets -- -D warnings` fails on Rust 1.100 with `chunks_exact_to_as_chunks` in `audio/wake_word.rs` and `result_unit_err` on `audio_stop`. These predate phase 2 and are not fixed in this change.

## 11. Phase 3 notes

All the phase 3 tools are implemented. Weather was already ported in phase 1.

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

- **Prompt injection**: email, web pages, files and search results reach the model. It is told to treat them as information, and sending or changing anything needs confirmation. Reading does not, and some tools send data out without asking (`openrouter_agent`, web addresses opened by `browser_control`, `youtube_video` or `show_hologram`). Text that tricks the model could use those to leak something it has read.
- The wake-word, voice and `googleSearch` combination has not been checked against the live API.
- `system_monitor` does not report the battery. Moving files to the Trash is implemented on macOS only.
- The Rust build on Windows has not been checked with the new dependencies; CI will show it.

## 12. Phase 4 notes

New tools: `computer_settings`, `list_apps`, `window_control`, `computer_control`, `app_macro`, `native_ui`, `terminal_agent` and `whatsapp`.

- **Confirmation lives in Rust.** An AppleScript can run shell commands, and typing into a terminal runs them too. So input, scripts, commands, WhatsApp and closing a window are confirmed in a native dialog that Rust opens (`with_consent` in `commands.rs`), as file changes are. The webview cannot skip it, and the model gets the real result.
- **The dialog lock is held until the allowed action ends**, so an allowed key press can never answer the next dialog.
- **Review limits** (`automation.rs`): what the user must read is at most 1000 characters and 20 lines, without control or invisible characters.
- **Input never reaches JARVIS**: its window is hidden while input is sent, and keys are sent only if the app named in the dialog is in front.
- What was asked, the answer and the outcome are appended to `actions.log` in the app data folder (see section 15).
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

## 14. Phase 6 notes

New tools: `code_helper` (replaces legacy `code_helper` and `auto_programmer`), `tool_creator` and `self_edit`.

- **Sandbox** (`sandbox/mod.rs`): each run gets a new QuickJS engine with 16 MiB of memory, a 512 KiB stack, 2 seconds and 4000 characters of output. No modules, files, network, timers, async code or other tools. A script gets `args`, may call `console.log` and returns a value.
- **Time limit**: the engine does not interrupt some of its own built-in loops (`reverse`, `sort`, `join`, `shift` and `copyWithin` on huge arrays did not stop). A script therefore runs on its own thread, and the caller stops waiting after 3 seconds, so the dialog lock is released. A thread cannot be killed: that one keeps a CPU core busy until it ends or JARVIS quits, and no other script runs meanwhile. Running scripts in a separate process would make them killable.
- **Confirmation** is in Rust (`with_consent`). Running new code, running a saved tool, saving a new version and removing a tool each ask, and what was allowed goes to `actions.log`. The question shows the code when it is run once or saved; running a saved tool shows its name, description and input.
- **Review limits**: code is at most 1000 characters and 20 lines. Descriptions and parameter texts are single lines, so they cannot imitate another part of the question. A script's input is at most 300 characters. If longer scripts are needed, Rust needs a read-only review window; do not raise the limit of the native dialog.
- **Saved tools** (`user_tools.rs`): at most 20, in `user-tools.json`, which only Rust writes. Running one reads the code from that file, so the webview cannot swap it. A file with a tool that could not have been shown to the user is refused.
- **Names** have the prefix `custom_`. The planned `user_` would have collided with the built-in `user_profile`.
- **Next conversation**: Gemini fixes the tool list when a session opens, so a new tool is offered from the next one.
- **Settings**: `self_edit` can change only the voice, the weather city and the silence timeout. That confirmation is in the window, not in a Rust dialog, because the webview writes `settings`. Do not add settings that affect privacy or security. A voice or timeout change restarts the voice session.
- **Rules and Telegram**: the three tools and every `custom_` tool are excluded from both.
- **CSP**: unchanged. Scripts run in Rust.

Verified with automated tests on a Mac: the sandbox limits, the validation and storage of saved tools, and the tools with a fake backend. The native dialogs, the Settings list and a voice session are not verified; see [TESTING_ON_MAC.md](TESTING_ON_MAC.md). The Windows build with `rquickjs` has not been checked; CI will show it.

## 15. Fixes from the AIP phase 0 audit

Findings F-01, F-03 and F-05 of the [audit](aip/phase-0/README.md#findings).

- **Rule confirmation** now uses the question queue in the window and shows the tool, all its arguments and the trigger. Settings shows the arguments too. A rule's arguments are at most 1000 characters, and its name and arguments may not contain invisible characters.
- **Stored text:** `save_memory`, setting a profile value, adding a goal and `save_protocol` ask first and show what will be stored, including what it replaces. Invisible characters are refused, and only protocol instructions may have several lines. Removing and goal progress do not ask. A goal added from Telegram is confirmed on the computer. The system instruction presents stored data as information, not instructions.
- **Logging:** `actions.log` records, for Rust dialogs, `allowed` or `declined` and then `finished` or `failed`; for the window, each answer and its outcome; and each tool run with its channel, without arguments. `tool_ok` means the tool returned, which may be with a question still unanswered. Entries marked `window` are only as trustworthy as the webview. `jarvis.log` keeps JARVIS's own messages. Both files rotate at 5 MB, keeping one old file.

Not covered: entries stored before this change were never reviewed; Rust entries still hold scripts, messages, phone numbers and file previews in plain text; changes made in Settings are not recorded.

Verified with automated tests only. The questions in the window and both log files have not been tried in the running app.
