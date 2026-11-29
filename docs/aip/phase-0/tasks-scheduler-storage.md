# Task 0.3: `agent_task`, scheduler and persistence

## `agent_task`

[agent-task.ts](../../../src/tools/builtin/agent-task.ts) and [tasks.ts](../../../src/data/tasks.ts). It is a to-do list for the user, and nothing executes it (AIP D-02: **confirmed**, and deliberate: see MIGRATION_PLAN section 10).

- Fields: `id`, `title`, `priority`, `due`, `done`, `createdAtMs`. There is no state machine, plan, step, execution or checkpoint.
- At most 100 tasks. When full, the first finished task in the list is dropped.
- Consumers: the Tasks widget and `morning_brief`.

**Input for Phase 3 (task 3.9):** turning `agent_task` into a facade over a task manager changes what users and the model have been told it does. Existing to-do items must never become executable tasks.

## Scheduler

[reminders.rs](../../../src-tauri/src/reminders.rs) and [rules.rs](../../../src-tauri/src/rules.rs). One Rust thread ticks every 15 s.

| Behaviour               | Reminders                                      | Schedule rules                                                             |
| ----------------------- | ---------------------------------------------- | -------------------------------------------------------------------------- |
| Writer of the document  | Rust                                           | Webview (Rust only reads)                                                  |
| Delivery                | Removed from disk, **then** emitted (F-11)     | Emitted once per `(id, nextRunAtMs)`, remembered in memory                 |
| Overdue after a restart | Fires                                          | Advanced without running (`#reconcileRules`, or skipped by grace time)     |
| Failure                 | A failed emit is ignored: the reminder is lost | If the webview cannot advance the rule, it is not re-emitted until restart |
| Execution record        | None                                           | None                                                                       |

Both are at most once. Neither has acknowledgement or retry.

The vision guardian has a separate 1 s timer thread. It is never persisted.

## Persistence

All files are in the app data folder (AIP D-05: **confirmed**).

| Document           | Writer                  | Content                                                 |
| ------------------ | ----------------------- | ------------------------------------------------------- |
| `memory`           | Webview                 | Facts, injected into the system instruction             |
| `profile`          | Webview                 | User profile, injected                                  |
| `goals`            | Webview                 | Goals, injected                                         |
| `tasks`            | Webview                 | To-do list                                              |
| `protocols`        | Webview                 | Stored instructions; names injected                     |
| `settings`         | Webview (Rust reads it) | Includes `telegramRemote`                               |
| `rules`            | Webview (Rust reads it) | Rules and `nextRunAtMs`                                 |
| `reminders`        | Rust                    | Pending reminders                                       |
| `google-accounts`  | Rust                    | Account list; tokens are in the Keychain                |
| `user-tools`       | Rust                    | Saved scripts                                           |
| `actions.log`      | Rust, append only       | Actions allowed through `with_consent` only (F-05)      |
| `browser-profile/` | Chrome                  | Profile of the JARVIS browser window, including cookies |

The first seven are the allowlist in [data.rs](../../../src-tauri/src/data.rs#L16).

- **Atomicity:** write to `<name>.json.tmp`, then rename. There is no `fsync` (F-13), no backup and no schema version.
- **Concurrency:** `DocumentStore.update` ([document-store.ts](../../../src/data/document-store.ts)) serializes read-modify-write per document inside the webview. There are no transactions across documents.
- **Corruption:** a parse error is returned to the caller. There is no automatic recovery. A corrupt `reminders.json` makes `Reminders::load` fail, which fails application setup (found by reading `lib.rs`; not reproduced).
- **Legacy data:** `legacy_import.rs` imports keys into the Keychain and reads legacy memory and protocols through a Rust file picker. Settings moved once from `localStorage` ([settings-store.ts](../../../src/settings/settings-store.ts)).
