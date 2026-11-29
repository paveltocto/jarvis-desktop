# Legacy tool inventory

The Python app ([`paveltocto/jarvis-ai`](https://github.com/paveltocto/jarvis-ai), commit `027a357`) declares 66 tools to Gemini in `main.py` (`TOOL_DECLARATIONS`). This file records what each one actually does today and what happens to it in the migration.

Parameter schemas for all 66 tools are in [`legacy/tool-parameters.json`](legacy/tool-parameters.json), with the line number of each declaration in the legacy `main.py`.

## Legend

**Legacy status**

- **Working**: real implementation exists.
- **Partial**: implemented, but key behaviour is missing.
- **Stub**: the function returns a fixed success message without doing anything. The model then tells the user the task was done.
- **Missing**: declared to the model, but the module does not exist (the import fails silently and the handler is `None`).

**Decision**

- **Port**: rewrite with equivalent behaviour.
- **Merge**: fold into another tool.
- **Complete**: port and implement the missing behaviour.
- **Implement**: was a stub or missing; build it for real in v1.
- **Redesign**: the legacy approach does not fit a compiled app; rebuild with a new approach.
- **Defer**: not in v1. Not declared to the model until implemented.
- **Drop**: not planned.

**Phase** refers to [MIGRATION_PLAN.md](MIGRATION_PLAN.md#6-phases).

## Core, voice and UI

| Tool                | Legacy status | Decision | Phase | Notes                                                                                                                                                                                                               |
| ------------------- | ------------- | -------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_current_time`  | Working       | Port     | 0     | **Done.** Pure TypeScript; first tool in the registry.                                                                                                                                                              |
| `sleep_mode`        | Working       | Redesign | 1     | **Done.** Replaced by the `idle` voice state with local "Hey JARVIS" detection (openWakeWord). Legacy used Vosk and matched "jarvis" anywhere in the text.                                                          |
| `shutdown_jarvis`   | Working       | Port     | 2     | **Done.** Asks the user to confirm in the window; the app does not quit on the model’s word.                                                                                                                        |
| `jarvis_ui_control` | Working       | Port     | 2     | **Done.** `show`, `hide` and `list` for the widgets clock, weather, reminders and goals. Legacy widget names are not kept.                                                                                          |
| `show_hologram`     | Working       | Redesign | 2     | **Done**, not yet tried on a Mac. Static HTML in a separate, isolated window; web addresses open in the browser.                                                                                                    |
| `activate_protocol` | Working       | Port     | 2     | **Done.** Reads the `protocols` document. Protocols are created with `save_protocol` and removed from Settings or with `remove_protocol`; "Import protocols…" merges the legacy file.                               |
| `save_memory`       | Working       | Port     | 2     | **Done.** Stored as `memory.json` in the legacy layout. Settings → "Import memory…" merges the legacy `memory/long_term.json`.                                                                                      |
| `camera_bus`        | Working       | Port     | 5     | **Done**, not yet tried with a camera. Turned on only after confirmation, with its picture shown while on. `look` asks Gemini about a frame. New: hand gestures with MediaPipe (start or end a conversation, mute). |

## System control

| Tool                 | Legacy status | Decision | Phase | Notes                                                                                                                                                                                                                           |
| -------------------- | ------------- | -------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `open_app`           | Working       | Port     | 1     | **Done.** macOS: `open -a`. Platform capability `open_app`.                                                                                                                                                                     |
| `weather_report`     | Working       | Port     | 1     | **Done.** wttr.in JSON API, no API key.                                                                                                                                                                                         |
| `system_monitor`     | Working       | Port     | 3     | **Done**, except battery level, which `sysinfo` does not provide. CPU, memory, disks and top processes.                                                                                                                         |
| `window_control`     | Working       | Port     | 4     | **Done**, not yet tried on a real Mac with permissions. `list`, `focus`, `minimize`, `maximize`, `close` (asks in a native dialog). `xcap` lists the windows; fixed AppleScript acts on them.                                   |
| `computer_settings`  | Working       | Merge    | 4     | **Done**, not yet tried by hand. Volume, mute, brightness (key steps, not a percentage), Do Not Disturb (needs two user-made shortcuts) and Low Power Mode (administrator prompt).                                              |
| `contextual_control` | Working       | Merge    | 4     | **Done**: merged into `computer_settings`.                                                                                                                                                                                      |
| `computer_control`   | Working       | Port     | 4     | **Done**, not yet tried on a real Mac with permissions. Click, move, scroll, type and key presses with `enigo`; Rust asks in a native dialog before each one. Screenshots are `screen_vision`. No window or form-field actions. |
| `app_macro`          | Working       | Port     | 4     | **Done**, redesigned: opens an app and presses one of a fixed set of standard shortcuts, after confirmation. No font or menu actions.                                                                                           |
| `native_ui`          | Working       | Redesign | 4     | **Done**: runs an AppleScript that the user reads and allows in a native dialog (at most 1000 characters). No JXA.                                                                                                              |
| `terminal_agent`     | Working       | Port     | 4     | **Done**. `zsh` in the home folder, 60 s limit, bounded output. Rust shows the command in a native dialog first and logs what was allowed to `actions.log`.                                                                     |
| `windows_settings`   | Stub          | Defer    | 8     | Windows registry and display settings. Revisit with the Windows platform.                                                                                                                                                       |
| `desktop_control`    | Stub          | Defer    | —     | Overlaps with `computer_control` and `file_controller`.                                                                                                                                                                         |

## Vision

| Tool              | Legacy status | Decision | Phase | Notes                                                                                                                                                           |
| ----------------- | ------------- | -------- | ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `screen_vision`   | Working       | Port     | 5     | **Done**, not yet tried on a real Mac with permissions. One screenshot, answered by a Gemini vision model.                                                      |
| `screen_process`  | Working       | Merge    | 5     | **Done**: merged into `screen_vision`.                                                                                                                          |
| `vision_guardian` | Working       | Port     | 5     | **Done**, not yet tried on a real Mac. Off after every start; enabling asks first. Rust timer, window banner and menu bar mark while on.                        |
| `visual_click`    | Working       | Port     | 5     | **Done**, not yet tried on a real Mac. `tesseract.js` (English and Spanish, bundled) finds visible text on the main display; the click asks in a native dialog. |

## Files and documents

| Tool                   | Legacy status | Decision | Phase | Notes                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------- | ------------- | -------- | ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `file_controller`      | Working       | Port     | 3     | **Done**, limited to Desktop, Documents and Downloads; hidden files and symbolic links are refused. Rust asks in a native dialog before every change; delete uses the Trash (macOS only for now). `disk_usage` moved to `system_monitor`, `organize_desktop` to `smart_file_organizer`. `gui_search` and `select_and_copy` (Windows only) are not ported. |
| `smart_file_organizer` | Working       | Port     | 3     | **Done.** `organize`, `find_duplicates` (SHA-256, deletes nothing) and `disk_space`.                                                                                                                                                                                                                                                                      |
| `document_creator`     | Working       | Port     | 3     | **Done.** Word, Excel, PowerPoint and text on the Desktop, after confirmation. Excel files come from a small writer on `fflate`, because the CSP blocks the workers spreadsheet libraries use. No Google Docs or Sheets.                                                                                                                                  |
| `file_processor`       | Missing       | Defer    | —     | Image, audio, video and spreadsheet processing for dropped files.                                                                                                                                                                                                                                                                                         |

## Web and media

| Tool              | Legacy status | Decision  | Phase | Notes                                                                                                                                                     |
| ----------------- | ------------- | --------- | ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `youtube_video`   | Working       | Port      | 3     | **Done.** `play` opens the first result and says so when it can only open the results.                                                                    |
| `browser_control` | Working       | Port      | 3     | **Done.** `chromiumoxide` drives a Chrome window with its own profile: open, search, tabs, scroll, read. No clicking or typing. Needs Chrome or Chromium. |
| `spotify_control` | Working       | Port      | 3     | **Done**, not yet tried with a real account. Web API with the user's own app (PKCE); playback control needs Premium. No media-key fallback.               |
| `web_search`      | Stub          | Implement | 3     | **Done**, not yet checked against the live API. Gemini's built-in Google Search in the Live session.                                                      |

## Communication

| Tool                     | Legacy status | Decision  | Phase | Notes                                                                                                                                                                    |
| ------------------------ | ------------- | --------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `unified_communications` | Working       | Port      | 3     | **Done** for Telegram (own chat only) and Discord (own webhook), both after confirmation; `email` opens a draft. WhatsApp is the separate `whatsapp` tool.               |
| `send_message`           | Missing       | Merge     | 3     | **Done**: merged into `unified_communications`.                                                                                                                          |
| `whatsapp`               | Working       | Redesign  | 4     | **Done**, not yet tried with WhatsApp. `whatsapp://send` plus Return, after a native dialog; Return is pressed only if WhatsApp is in front. Delivery cannot be checked. |
| `gmail_control`          | Stub          | Implement | 3     | **Done**, not yet tried with a real account. Unread, search, read and send (after confirmation), across several Google accounts; the user brings their own OAuth client. |
| `google_calendar`        | Stub          | Implement | 3     | **Done**, not yet tried with a real account. List, create and delete on the primary calendar of each Google account; changes need confirmation and name the account.     |
| `google_drive`           | Stub          | Defer     | —     |                                                                                                                                                                          |
| `google_maps`            | Stub          | Defer     | —     |                                                                                                                                                                          |
| `social_media`           | Stub          | Defer     | —     |                                                                                                                                                                          |

The Telegram bot (`core/telegram_bot.py`) is not a tool. **Done**, not yet tried with a real bot: `services/telegram.rs` polls for the owner's messages (off by default) and the webview answers with DeepSeek or OpenRouter. It reaches only time, weather, system use, reminders, goals and Spotify; the legacy screenshot, typing, window and file commands are not available remotely.

## Productivity and automation

| Tool                   | Legacy status | Decision  | Phase | Notes                                                                                                                                                                                       |
| ---------------------- | ------------- | --------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reminder`             | Working       | Port      | 2     | **Done.** Fired by the Rust scheduler, so it works while the window is hidden. Recurring schedules are not done (`scheduler`).                                                              |
| `goals`                | Working       | Port      | 2     | **Done.** Add, list, progress, complete step and remove.                                                                                                                                    |
| `user_profile`         | Working       | Port      | 2     | **Done.** `get`, `set` and `remove` save for real. The legacy version reported success without saving.                                                                                      |
| `agent_task`           | Working       | Redesign  | 2     | **Done**, not yet tried on a Mac. A to-do list with priorities that nothing runs on its own.                                                                                                |
| `rules_engine`         | Partial       | Complete  | 2     | **Done.** Phrase rules run when the user says the phrase (Gemini input transcription). Schedules run daily, weekly or every N minutes. Creating a rule asks for confirmation in the window. |
| `proactive_automation` | Working       | Merge     | 2     | **Done** through `rules_engine`, which is the single automation engine.                                                                                                                     |
| `scheduler`            | Stub          | Implement | 2     | **Done** for one-shot reminders (Rust scheduler) and for recurring rules, which the Rust scheduler reports and the webview runs.                                                            |
| `morning_brief`        | Stub          | Implement | 3     | **Done.** Weather, calendar and unread email from every Google account, reminders and goals; a section or account that cannot be read says why.                                             |

## AI and development

| Tool               | Legacy status | Decision | Phase | Notes                                                                                                                                                                                    |
| ------------------ | ------------- | -------- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `openrouter_agent` | Working       | Port     | 3     | **Done**, not yet tried with a real key. OpenRouter or DeepSeek. Local Ollama is not ported.                                                                                             |
| `code_helper`      | Working       | Port     | 6     | **Done**, not yet tried on a Mac. Runs a short JavaScript script once in the sandbox, after confirmation. Also replaces `auto_programmer`.                                               |
| `tool_creator`     | Working       | Redesign | 6     | **Done**, not yet tried on a Mac. Saves a `custom_` JavaScript tool after confirmation; each run asks again. The legacy declaration required a `description` parameter it never defined. |
| `auto_programmer`  | Working       | Merge    | 6     | **Done** through `code_helper`.                                                                                                                                                          |
| `self_edit`        | Working       | Redesign | 6     | **Done**, not yet tried on a Mac. A compiled app cannot edit its own source: it lists, updates and removes saved tools, and changes three harmless settings.                             |
| `dev_agent`        | Missing       | Defer    | —     | Legacy declaration requires a `description` parameter it never defines.                                                                                                                  |

The legacy `deepseek_agent.py` exists but is not declared as a tool; it is called internally. **Done** as the `deepseek` provider of `openrouter_agent`.

## Deferred (stubs and missing modules)

None of these are declared to the model until they are really implemented.

| Tool                    | Legacy status | Notes                                                    |
| ----------------------- | ------------- | -------------------------------------------------------- |
| `flight_finder`         | Stub          |                                                          |
| `image_generation`      | Stub          |                                                          |
| `smart_home`            | Stub          |                                                          |
| `git_control`           | Stub          |                                                          |
| `codebase`              | Stub          |                                                          |
| `knowledge_base`        | Stub          |                                                          |
| `tiktok_analyzer`       | Stub          |                                                          |
| `arca_invoice`          | Stub          | Argentine tax invoicing (AFIP/ARCA).                     |
| `game_updater`          | Missing       |                                                          |
| `rgb_control`           | Missing       |                                                          |
| `accessibility`         | Missing       | Eye tracking, task simplification, routine gamification. |
| `accessibility_overlay` | Missing       |                                                          |

## Summary

| Decision  | Count  |
| --------- | ------ |
| Port      | 28     |
| Merge     | 6      |
| Complete  | 1      |
| Implement | 5      |
| Redesign  | 7      |
| Defer     | 19     |
| **Total** | **66** |
