# Task 0.6: Dependencies, secrets, licenses and native capabilities

Versions and license identifiers come from `pnpm licenses list --prod`, installed `package.json` files and `cargo metadata`. This is not a legal review.

## npm, runtime

| Package                                            | Version | License           | Purpose                |
| -------------------------------------------------- | ------- | ----------------- | ---------------------- |
| `@google/genai`                                    | 3.6.1   | Apache-2.0        | Gemini Live and vision |
| `@mediapipe/tasks-vision`                          | 1.2.3   | Apache-2.0        | Gestures               |
| `@tauri-apps/api`                                  | 2.12.5  | Apache-2.0 OR MIT | IPC                    |
| `@tauri-apps/plugin-opener`                        | 2.7.3   | MIT OR Apache-2.0 | Open links             |
| `tesseract.js`, `tesseract.js-core`                | 7.0.0   | Apache-2.0        | OCR                    |
| `@tesseract.js-data/eng`, `@tesseract.js-data/spa` | 1.0.0   | MIT (package)     | OCR language data      |
| `docx`                                             | 9.16.1  | MIT               | Word documents         |
| `pptxgenjs`                                        | 4.0.1   | MIT               | PowerPoint documents   |
| `fflate`                                           | 0.8.3   | MIT               | Excel writer (zip)     |

Transitive production licenses are permissive. One package is `MIT OR GPL-3.0-or-later`, so MIT can be chosen.

`THIRD_PARTY_NOTICES.md` calls the Tesseract language data Apache-2.0, while the npm packages declare MIT (F-10).

## npm, development

`@eslint/js` 10.0.1, `@tauri-apps/cli` 2.12.6, `@types/node` 26.6.11, `eslint` 10.15.0, `globals` 17.14.0, `prettier` 3.10.1, `typescript` 6.0.3, `typescript-eslint` 8.74.0, `vite` 8.4.0, `vitest` 5.1.2. All MIT, except TypeScript (Apache-2.0) and the Tauri CLI (Apache-2.0 OR MIT).

## Rust crates, direct

| Crates                                                                                        | Purpose                 |
| --------------------------------------------------------------------------------------------- | ----------------------- |
| `tauri` 2.12.7 and the dialog, global-shortcut, single-instance and opener plugins            | App shell               |
| `cpal` 0.18.2, `tract-onnx` 0.23.10                                                           | Microphone, wake word   |
| `keyring` 4.2.0, `sha2` 0.11.2, `base64` 0.23.1, `getrandom` 0.4.3                            | Secrets, OAuth, hashing |
| `reqwest` 0.13.5 (rustls), `url` 2.5.9, `chromiumoxide` 0.9.1, `futures-util`, `tokio` 1.54.1 | Network and browser     |
| `rquickjs` 0.15.0                                                                             | Script sandbox          |
| `sysinfo` 0.40.4, `trash` 5.4.0, `image` 0.25.10                                              | System figures, files   |
| macOS only: `enigo` 0.6.1, `xcap` 0.9.11, `core-graphics` 0.25.0                              | Input and screen        |
| `serde` 1, `serde_json` 1, `thiserror` 2, `log` 0.4                                           | Support                 |
| Build and test: `tauri-build`, `hound`                                                        |                         |

All direct crates are MIT, Apache-2.0 or both. Transitive crates include MPL-2.0 ones (`cssparser`, `cssparser-macros`, `selectors`, `dtoa-short`, `option-ext`), whose file-level obligations apply on distribution.

The repository has **no `LICENSE` file**.

## Bundled models and assets

| Asset                                                | License                    | Note                                         |
| ---------------------------------------------------- | -------------------------- | -------------------------------------------- |
| `src-tauri/resources/wake-word/hey_jarvis_v0.1.onnx` | **CC BY-NC-SA 4.0**        | No commercial use. Replace before any (F-10) |
| `melspectrogram.onnx`, `embedding_model.onnx`        | See below                  | Derived from Google speech_embedding         |
| `public/models/gesture_recognizer.task` (8 MB)       | Apache-2.0                 | MediaPipe                                    |
| `public/vendor/` (generated, ignored by git)         | As the npm packages        | `scripts/vision-assets.mjs`                  |
| `src-tauri/tests/fixtures/*.wav`                     | Synthesized with eSpeak NG | Tests only                                   |
| `assets/app-icon.png`                                | From the legacy app        |                                              |

`THIRD_PARTY_NOTICES.md` says all openWakeWord pre-trained models are CC BY-NC-SA 4.0, and also that the two feature models are derived from an Apache-2.0 model. Treat all three ONNX files as non-commercial until this is clarified.

## External services

| Host                                                                             | Called from                         | In CSP `connect-src` |
| -------------------------------------------------------------------------------- | ----------------------------------- | -------------------- |
| `generativelanguage.googleapis.com` (HTTPS and WSS)                              | Webview                             | yes                  |
| `openrouter.ai`, `api.deepseek.com`, `discord.com`, `wttr.in`, `api.spotify.com` | Webview                             | yes                  |
| `gmail.googleapis.com`, `www.googleapis.com`                                     | Webview and Rust                    | yes                  |
| `accounts.google.com`, `oauth2.googleapis.com`, `accounts.spotify.com`           | Rust (OAuth) and system browser     | not needed           |
| `api.telegram.org`, `www.youtube.com`                                            | Rust                                | not needed           |
| `www.google.com`, any web address                                                | Controlled Chrome or system browser | not needed           |

There is no reference to Ollama or port 11434 in `src/` or `src-tauri/src/`.

## Secrets (`secrets.rs`, service `com.jarvis.desktop`)

| Group        | Names                                                                                                     | Webview                      |
| ------------ | --------------------------------------------------------------------------------------------------------- | ---------------------------- |
| Readable     | `gemini_api_key`, `openrouter_api_key`, `deepseek_api_key`, `discord_webhook_url`                         | read, set, delete            |
| Backend only | `telegram_bot_token`, `telegram_chat_id`, `google_client_id`, `google_client_secret`, `spotify_client_id` | set, delete, exists; no read |
| OAuth tokens | `spotify_refresh_token`, `google_refresh_token.<id>` (and the obsolete `google_refresh_token`)            | exists only                  |

Short-lived OAuth access tokens are returned to the webview (`oauth_access_token`).

## Native capabilities

`platform::Capability` and `src/platform.ts` list the same 14 values. `macos.rs` reports 13: all except `reveal_in_file_manager`. `windows.rs` and `unsupported.rs` report none. No `#[cfg(target_os)]` appears outside `src-tauri/src/platform/` (checked by search; `Cargo.toml` has target-specific dependencies).

`camera_bus` declares no capability; it is limited by `platforms: ["macos"]` alone.
