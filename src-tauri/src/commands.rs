//! Tauri commands exposed to the frontend.
//!
//! Commands stay thin: they validate input, call into a service or the
//! platform layer, and map errors into a serializable form. Commands that
//! can block (devices, Keychain, processes) are `async` so they run off the
//! main thread.

use crate::audio::{AudioError, AudioEvents, AudioService, InputDeviceInfo};
use crate::audit::{self, Event};
use crate::automation::{self, AutomationError, InputRequest, ScreenShot};
use crate::data::{self, DataDir, DataError};
use crate::files::{self, FilesError};
use crate::hologram::{self, Hologram};
use crate::legacy_import;
use crate::platform::{
    self, AppInfo, FrontApp, PlatformError, PlatformInfo, PowerMode, PrivacyPane, ShellOutput,
    WindowAction, WindowInfo,
};
use crate::reminders::{self, Reminder, ReminderError, Reminders};
use crate::sandbox::Sandbox;
use crate::secrets::{self, SecretError};
use crate::services::browser::{self, BrowserService};
use crate::services::google_accounts::{AccountView, Connected, GoogleAccounts};
use crate::services::guardian::Guardian;
use crate::services::oauth::{self, OAuthError, Provider, TokenCache};
use crate::services::system_stats::{self, ProcessSort, SystemStats};
use crate::services::{telegram, youtube};
use crate::shell::{self, ShortcutError, events};
use crate::user_tools::{self, ToolDraft, UserTool, UserTools};
use serde_json::Value;
use std::sync::{Arc, Mutex, mpsc};
use std::time::{Duration, Instant};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;

/// Returns the current OS, architecture and the capabilities the platform
/// layer implements. The frontend uses this to decide which tools to offer
/// to the model.
#[tauri::command]
pub fn platform_info() -> PlatformInfo {
    platform::current().info()
}

#[tauri::command]
pub async fn open_app(name: String) -> Result<(), PlatformError> {
    platform::current().open_app(&name)
}

#[tauri::command]
pub async fn open_privacy_settings(pane: PrivacyPane) -> Result<(), PlatformError> {
    platform::current().open_privacy_settings(pane)
}

/// Forwards audio events to the webview.
struct WebviewAudioEvents(AppHandle);

impl AudioEvents for WebviewAudioEvents {
    fn level(&self, rms: f32) {
        let _ = self.0.emit(events::AUDIO_LEVEL, rms);
    }
    fn wake_word(&self, score: f32) {
        let _ = self.0.emit(events::AUDIO_WAKE_WORD, score);
    }
    fn error(&self, message: String) {
        log::warn!("{message}");
        let _ = self.0.emit(events::AUDIO_ERROR, message);
    }
}

/// Opens the microphone. On macOS the first call triggers the system
/// permission prompt.
#[tauri::command]
pub async fn audio_start(
    app: AppHandle,
    audio: State<'_, AudioService>,
) -> Result<InputDeviceInfo, AudioError> {
    audio.start(Arc::new(WebviewAudioEvents(app)))
}

#[tauri::command]
pub async fn audio_stop(audio: State<'_, AudioService>) -> Result<(), AudioError> {
    audio.stop();
    Ok(())
}

/// Streams 16 kHz mono PCM16 (little-endian) to `on_audio` until
/// `audio_stream_stop`.
#[tauri::command]
pub fn audio_stream_start(audio: State<'_, AudioService>, on_audio: Channel<InvokeResponseBody>) {
    audio.start_stream(on_audio);
}

#[tauri::command]
pub fn audio_stream_stop(audio: State<'_, AudioService>) {
    audio.stop_stream();
}

#[tauri::command]
pub fn audio_configure_wake_word(audio: State<'_, AudioService>, enabled: bool, threshold: f32) {
    audio.configure_wake_word(enabled, threshold);
}

#[tauri::command]
pub async fn secret_get(name: String) -> Result<Option<String>, SecretError> {
    secrets::get_for_webview(&name)
}

#[tauri::command]
pub async fn secret_set(name: String, value: String) -> Result<(), SecretError> {
    secrets::set_from_webview(&name, &value)
}

/// Whether a secret is stored, without returning it.
#[tauri::command]
pub async fn secret_exists(name: String) -> Result<bool, SecretError> {
    Ok(secrets::get(&name)?.is_some())
}

#[tauri::command]
pub async fn secret_delete(name: String) -> Result<(), SecretError> {
    secrets::delete_from_webview(&name)
}

/// Reads a JSON document (memory, profile, goals, protocols). `null` when
/// the document has not been written yet.
#[tauri::command]
pub async fn data_read(
    dir: State<'_, DataDir>,
    name: String,
) -> Result<Option<serde_json::Value>, DataError> {
    data::read(&dir.0, &name)
}

#[tauri::command]
pub async fn data_write(
    dir: State<'_, DataDir>,
    name: String,
    value: serde_json::Value,
) -> Result<(), DataError> {
    data::write(&dir.0, &name, &value)
}

#[tauri::command]
pub async fn reminder_add(
    reminders: State<'_, Arc<Reminders>>,
    message: String,
    due_at_ms: i64,
) -> Result<Reminder, ReminderError> {
    reminders.add(&message, due_at_ms, reminders::now_ms())
}

#[tauri::command]
pub async fn reminder_list(
    reminders: State<'_, Arc<Reminders>>,
) -> Result<Vec<Reminder>, ReminderError> {
    reminders.list()
}

#[tauri::command]
pub async fn reminder_cancel(
    reminders: State<'_, Arc<Reminders>>,
    id: String,
) -> Result<bool, ReminderError> {
    reminders.cancel(&id)
}

/// Quits the app. The frontend only calls this after the user confirmed in the window.
#[tauri::command]
pub fn app_quit(app: AppHandle) {
    app.exit(0);
}

/// Asks the user to pick the legacy api_keys.json and stores its keys.
/// `None` when the user cancels. Returns key names only, never values.
/// Async so it runs off the main thread: the picker blocks until the user
/// answers, and blocking the main thread would freeze the picker itself.
#[tauri::command]
pub async fn legacy_import_keys(
    app: AppHandle,
) -> Result<Option<legacy_import::ImportReport>, legacy_import::ImportError> {
    legacy_import::pick_and_import_keys(&app)
}

/// Asks the user to pick a legacy JSON file (memory or protocols) and returns its content.
/// `None` when the user cancels. Async for the same reason as `legacy_import_keys`.
#[tauri::command]
pub async fn legacy_read_document(
    app: AppHandle,
) -> Result<Option<serde_json::Value>, legacy_import::ImportError> {
    legacy_import::pick_and_read_json(&app)
}

/// Replaces the global voice shortcut. Synchronous so it runs on the main
/// thread, which macOS requires for hotkey registration.
#[tauri::command]
pub fn voice_shortcut_set(app: AppHandle, accelerator: String) -> Result<(), ShortcutError> {
    shell::set_voice_shortcut(&app, &accelerator)
}

#[tauri::command]
pub async fn system_stats(sort: ProcessSort, process_count: usize) -> Result<SystemStats, String> {
    tauri::async_runtime::spawn_blocking(move || system_stats::sample(sort, process_count))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn youtube_search(query: String) -> Result<Option<String>, String> {
    youtube::first_video_url(&query).await
}

/// Sends to the user's own chat only. The frontend asks the user first.
#[tauri::command]
pub async fn telegram_send(text: String) -> Result<(), String> {
    telegram::send(&text).await
}

fn browser_opener(app: &AppHandle) -> impl FnOnce(&str) -> Result<(), String> {
    let app = app.clone();
    move |url| {
        app.opener()
            .open_url(url, None::<&str>)
            .map_err(|error| format!("could not open the browser: {error}"))
    }
}

#[tauri::command]
pub async fn spotify_status() -> Result<oauth::Status, OAuthError> {
    oauth::spotify_status()
}

/// Opens the consent page in the system browser and waits for the sign-in.
#[tauri::command]
pub async fn spotify_connect(
    app: AppHandle,
    cache: State<'_, TokenCache>,
) -> Result<(), OAuthError> {
    oauth::spotify_connect(&cache, browser_opener(&app)).await
}

#[tauri::command]
pub async fn spotify_disconnect(cache: State<'_, TokenCache>) -> Result<(), OAuthError> {
    oauth::spotify_disconnect(&cache)
}

#[tauri::command]
pub async fn google_accounts(
    accounts: State<'_, GoogleAccounts>,
) -> Result<Vec<AccountView>, OAuthError> {
    // Earlier builds kept one unnamed Google token; it is no longer used.
    secrets::delete("google_refresh_token")?;
    accounts.list()
}

/// Adds an account, or signs one in again when `login_hint` names it.
#[tauri::command]
pub async fn google_connect(
    app: AppHandle,
    cache: State<'_, TokenCache>,
    accounts: State<'_, GoogleAccounts>,
    login_hint: Option<String>,
) -> Result<Connected, OAuthError> {
    accounts
        .connect(&cache, login_hint.as_deref(), browser_opener(&app))
        .await
}

#[tauri::command]
pub async fn google_disconnect(
    cache: State<'_, TokenCache>,
    accounts: State<'_, GoogleAccounts>,
    id: String,
) -> Result<(), OAuthError> {
    accounts.disconnect(&cache, &id)
}

#[tauri::command]
pub async fn google_account_update(
    accounts: State<'_, GoogleAccounts>,
    id: String,
    alias: Option<String>,
    make_default: bool,
) -> Result<(), OAuthError> {
    accounts.update(&id, alias.as_deref(), make_default)
}

/// A short-lived access token. Google needs the id of the account.
#[tauri::command]
pub async fn oauth_access_token(
    cache: State<'_, TokenCache>,
    accounts: State<'_, GoogleAccounts>,
    provider: Provider,
    account: Option<String>,
) -> Result<String, OAuthError> {
    match (provider, account) {
        (Provider::Google, Some(id)) => accounts.access_token(&cache, &id).await,
        (Provider::Spotify, None) => oauth::spotify_access_token(&cache).await,
        (Provider::Google, None) => Err(oauth::failed("say which Google account to use")),
        (Provider::Spotify, Some(_)) => Err(oauth::failed("Spotify has a single account")),
    }
}

#[tauri::command]
pub async fn browser_run(
    service: State<'_, BrowserService>,
    request: browser::Request,
) -> Result<String, String> {
    service.run(request).await
}

/// Keeps native confirmation dialogs one at a time.
#[derive(Default)]
pub struct DialogLock(Arc<Mutex<()>>);

/// Asks in a native dialog. It is opened by Rust so the webview cannot act
/// without the user's answer. Blocks: never call it on the main thread.
fn user_allows(app: &AppHandle, title: &str, message: &str) -> bool {
    // It would stay above the dialog.
    hologram::close(app);
    shell::show_main_window(app);
    app.dialog()
        .message(message)
        .title(title)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(
            "Allow".to_owned(),
            "Cancel".to_owned(),
        ))
        .blocking_show()
}

fn file_roots(app: &AppHandle) -> Result<files::Roots, FilesError> {
    let paths = app.path();
    let roots: Vec<_> = [
        ("desktop", paths.desktop_dir()),
        ("documents", paths.document_dir()),
        ("downloads", paths.download_dir()),
    ]
    .into_iter()
    .filter_map(|(name, path)| path.ok().map(|path| (name, path)))
    .collect();
    if roots.is_empty() {
        return Err(FilesError::Invalid(
            "the user folders could not be found".to_owned(),
        ));
    }
    Ok(files::Roots::new(roots))
}

fn task_error(error: impl std::fmt::Display) -> FilesError {
    FilesError::Invalid(format!("the file task failed: {error}"))
}

#[tauri::command]
pub async fn files_query(app: AppHandle, query: files::Query) -> Result<String, FilesError> {
    let roots = file_roots(&app)?;
    tauri::async_runtime::spawn_blocking(move || files::query(&roots, &query))
        .await
        .map_err(task_error)?
}

/// Applies a change after the user allows it in a native dialog. The dialog
/// is opened here so the webview cannot make a change without asking.
#[tauri::command]
pub async fn files_change(
    app: AppHandle,
    lock: State<'_, DialogLock>,
    change: files::Change,
) -> Result<String, FilesError> {
    let roots = file_roots(&app)?;
    let lock = Arc::clone(&lock.0);
    tauri::async_runtime::spawn_blocking(move || {
        let _one_at_a_time = lock.lock().map_err(task_error)?;
        let pending = files::plan(&roots, change)?;
        let title = "JARVIS wants to change your files";
        let summary = pending.summary.clone();
        if !user_allows(&app, title, &summary) {
            record(&app, Event::Declined, &summary);
            return Err(FilesError::Declined);
        }
        record(&app, Event::Allowed, &summary);
        let result = pending.apply().and_then(|step| match step {
            files::Step::Done(text) => Ok(text),
            files::Step::Open(path) => {
                app.opener()
                    .open_path(path.display().to_string(), None::<&str>)
                    .map_err(task_error)?;
                Ok(format!("Opened {}.", path.display()))
            }
        });
        record_outcome(&app, title, &result);
        result
    })
    .await
    .map_err(task_error)?
}

fn record(app: &AppHandle, event: Event, summary: &str) {
    audit::record(
        &app.state::<DataDir>().0,
        reminders::now_ms(),
        event,
        summary,
    );
}

/// Records how an allowed action ended. It comes right after its `allowed`
/// entry, because the dialog lock is still held. Results are not stored.
fn record_outcome<T, E: std::fmt::Display>(app: &AppHandle, title: &str, result: &Result<T, E>) {
    match result {
        Ok(_) => record(app, Event::Finished, title),
        Err(error) => record(app, Event::Failed, &format!("{title}: {error}")),
    }
}

/// A question answered in the window, or a tool run, for the audit trail.
#[tauri::command]
pub async fn audit_record(
    dir: State<'_, DataDir>,
    event: audit::WindowEvent,
    subject: String,
) -> Result<(), String> {
    audit::record_from_window(&dir.0, reminders::now_ms(), event, &subject);
    Ok(())
}

/* -------------------------------------------------------------- hologram */

/// Shows HTML from the model in its own window. Refused while a question is
/// open or an allowed action is running, which it would otherwise cover.
#[tauri::command]
pub async fn hologram_show(
    app: AppHandle,
    lock: State<'_, DialogLock>,
    html: String,
) -> Result<(), String> {
    let lock = Arc::clone(&lock.0);
    tauri::async_runtime::spawn_blocking(move || {
        let _no_question_open = lock.try_lock().map_err(|_| {
            "JARVIS is waiting for the user to answer or finishing an action; try again after it"
                .to_owned()
        })?;
        hologram::open(&app, html)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// For the hologram page.
#[tauri::command]
pub fn hologram_content(content: State<'_, Hologram>) -> Option<String> {
    content.content()
}

#[tauri::command]
pub async fn hologram_close(app: AppHandle) {
    hologram::close(&app);
}

/* ------------------------------------------------------ computer control */

/// Time for macOS to finish moving the focus between apps.
const FOCUS_DELAY: Duration = Duration::from_millis(400);
const APP_LAUNCH_DELAY: Duration = Duration::from_millis(1_500);

async fn blocking<T: Send + 'static>(
    task: impl FnOnce() -> Result<T, AutomationError> + Send + 'static,
) -> Result<T, AutomationError> {
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|error| AutomationError::Invalid(format!("the task failed: {error}")))?
}

/// Runs `task` on the main thread, which key lookups on macOS require.
fn on_main<T: Send + 'static>(
    app: &AppHandle,
    task: impl FnOnce() -> Result<T, PlatformError> + Send + 'static,
) -> Result<T, AutomationError> {
    let (sender, receiver) = mpsc::channel();
    app.run_on_main_thread(move || {
        let _ = sender.send(task());
    })
    .map_err(|error| AutomationError::Invalid(error.to_string()))?;
    receiver
        .recv()
        .map_err(|error| AutomationError::Invalid(error.to_string()))?
        .map_err(AutomationError::from)
}

/// Asks, runs `action` only on a yes, and records the answer and the outcome.
///
/// The dialog lock is held until the action has finished. Otherwise the next
/// dialog could open while an allowed key press or script is still running,
/// and be answered by it instead of by the user. `prepare` runs under the
/// same lock, before the dialog takes the focus, and returns what to ask.
fn with_consent<P, T>(
    app: &AppHandle,
    title: &str,
    prepare: impl FnOnce() -> Result<(String, P), AutomationError>,
    action: impl FnOnce(P) -> Result<T, AutomationError>,
) -> Result<T, AutomationError> {
    let lock = Arc::clone(&app.state::<DialogLock>().0);
    let _one_at_a_time = lock
        .lock()
        .map_err(|error| AutomationError::Invalid(error.to_string()))?;
    let (summary, prepared) = prepare()?;
    if !user_allows(app, title, &summary) {
        record(app, Event::Declined, &summary);
        return Err(AutomationError::Declined);
    }
    record(app, Event::Allowed, &summary);
    let result = action(prepared);
    record_outcome(app, title, &result);
    result
}

/// Mirrored by `ComputerSetting` in `src/tools/types.ts`.
#[derive(Debug, serde::Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ComputerSetting {
    GetVolume,
    SetVolume { percent: u8 },
    SetMuted { muted: bool },
    Brightness { steps: i8 },
    DoNotDisturb { enabled: bool },
    LowPower { enabled: bool },
}

const MAX_BRIGHTNESS_STEPS: i8 = 16;

/// Returns the volume for `get_volume`, otherwise `null`.
#[tauri::command]
pub async fn computer_setting(
    app: AppHandle,
    setting: ComputerSetting,
) -> Result<Option<u8>, AutomationError> {
    blocking(move || {
        let os = platform::current();
        match setting {
            ComputerSetting::GetVolume => return Ok(Some(os.get_volume()?)),
            ComputerSetting::SetVolume { percent } => os.set_volume(percent)?,
            ComputerSetting::SetMuted { muted } => os.set_muted(muted)?,
            ComputerSetting::Brightness { steps } => {
                let steps = steps.clamp(-MAX_BRIGHTNESS_STEPS, MAX_BRIGHTNESS_STEPS);
                on_main(&app, move || platform::current().change_brightness(steps))?;
            }
            ComputerSetting::DoNotDisturb { enabled } => os.set_do_not_disturb(enabled)?,
            ComputerSetting::LowPower { enabled } => os.set_power_mode(if enabled {
                PowerMode::LowPower
            } else {
                PowerMode::Balanced
            })?,
        }
        Ok(None)
    })
    .await
}

#[tauri::command]
pub async fn list_apps() -> Result<Vec<AppInfo>, AutomationError> {
    blocking(|| Ok(platform::current().list_apps()?)).await
}

#[tauri::command]
pub async fn list_windows() -> Result<Vec<WindowInfo>, AutomationError> {
    blocking(|| Ok(platform::current().list_windows()?)).await
}

/// Closing can lose unsaved work, so it asks first.
#[tauri::command]
pub async fn window_action(
    app: AppHandle,
    id: u64,
    action: WindowAction,
) -> Result<(), AutomationError> {
    blocking(move || {
        let os = platform::current();
        if action != WindowAction::Close {
            return Ok(os.window_action(id, action)?);
        }
        with_consent(
            &app,
            "JARVIS wants to close a window",
            || {
                let window = os
                    .list_windows()?
                    .into_iter()
                    .find(|window| window.id == id)
                    .ok_or_else(|| {
                        AutomationError::Invalid("that window is no longer open".to_owned())
                    })?;
                let summary = format!("Close \"{}\" of {}.", window.title, window.app_name);
                Ok((summary, ()))
            },
            |()| Ok(os.window_action(id, action)?),
        )
    })
    .await
}

/// The app that should receive the input: the one in front before JARVIS
/// asked, unless that was JARVIS itself.
fn other_app(front: Result<FrontApp, PlatformError>) -> Option<FrontApp> {
    front.ok().filter(|front| front.pid != std::process::id())
}

/// Moves or types after the user allows it. The JARVIS window is hidden
/// meanwhile, so the input can never press its own buttons. `open` names an
/// app to bring to the front first.
#[tauri::command]
pub async fn input_perform(
    app: AppHandle,
    request: InputRequest,
    open: Option<String>,
) -> Result<String, AutomationError> {
    blocking(move || {
        let os = platform::current();
        os.ensure_input_access()?;
        let planned = automation::plan_input(request)?;
        with_consent(
            &app,
            "JARVIS wants to use your mouse or keyboard",
            || {
                let before = other_app(os.frontmost_app());
                let place = match (&open, &before) {
                    (Some(name), _) => format!("In {}", automation::reviewable(name, "app name")?),
                    (None, Some(front)) if planned.needs_target_app => {
                        format!("In {}", front.name)
                    }
                    // The question must name the app that will get the keys.
                    (None, None) if planned.needs_target_app => {
                        return Err(AutomationError::Invalid(
                            "no other app is in front to receive the keys; focus its window first"
                                .to_owned(),
                        ));
                    }
                    _ => "On your screen".to_owned(),
                };
                Ok((format!("{place}:\n\n{}", planned.summary), before))
            },
            |before| perform_input(&app, &planned, open.as_deref(), before),
        )
    })
    .await
}

/// Sends allowed input with the JARVIS window out of the way.
fn perform_input(
    app: &AppHandle,
    planned: &automation::PlannedInput,
    open: Option<&str>,
    before: Option<FrontApp>,
) -> Result<String, AutomationError> {
    let os = platform::current();
    // The input must not land on it.
    hologram::close(app);
    let window = app.get_webview_window("main");
    let was_visible = window
        .as_ref()
        .is_some_and(|w| w.is_visible().unwrap_or(false));
    if let Some(window) = &window {
        let _ = window.hide();
    }
    let result = (|| {
        match (open, &before) {
            (Some(name), _) => {
                os.open_app(name)?;
                std::thread::sleep(APP_LAUNCH_DELAY);
            }
            (None, Some(front)) => os.activate_app(front.pid)?,
            (None, None) => {}
        }
        std::thread::sleep(FOCUS_DELAY);
        if planned.needs_target_app {
            let front = other_app(os.frontmost_app());
            let expected = front.as_ref().is_some_and(|front| match (open, &before) {
                (Some(name), _) => same_app_name(name, &front.name),
                (None, Some(before)) => before.pid == front.pid,
                (None, None) => false,
            });
            if !expected {
                return Err(AutomationError::Invalid(
                    "the app that was meant to receive the keys did not come to the front, so nothing was typed"
                        .to_owned(),
                ));
            }
        }
        let action = planned.action.clone();
        on_main(app, move || platform::current().send_input(&action))?;
        std::thread::sleep(FOCUS_DELAY);
        Ok(planned.summary.clone())
    })();
    if was_visible && let Some(window) = &window {
        // Showing takes the focus; give it back so the next keys arrive.
        let after = other_app(os.frontmost_app());
        let _ = window.show();
        if let Some(front) = after {
            let _ = os.activate_app(front.pid);
        }
    }
    result
}

/// Process names are often shorter than app names ("Chrome" and "Google Chrome").
fn same_app_name(asked: &str, process: &str) -> bool {
    let (asked, process) = (asked.trim().to_lowercase(), process.to_lowercase());
    !process.is_empty() && (asked.contains(&process) || process.contains(&asked))
}

#[tauri::command]
pub async fn ui_script_run(app: AppHandle, script: String) -> Result<String, AutomationError> {
    blocking(move || {
        automation::reviewable(&script, "script")?;
        with_consent(
            &app,
            "JARVIS wants to run an AppleScript",
            || {
                let summary =
                    format!("A script can do anything you can do on this Mac.\n\n{script}");
                Ok((summary, ()))
            },
            |()| Ok(platform::current().ui_script(&script)?),
        )
    })
    .await
}

#[tauri::command]
pub async fn shell_run(app: AppHandle, command: String) -> Result<ShellOutput, AutomationError> {
    blocking(move || {
        automation::reviewable(&command, "command")?;
        with_consent(
            &app,
            "JARVIS wants to run a terminal command",
            || Ok((format!("It runs in your home folder.\n\n{command}"), ())),
            |()| Ok(platform::current().run_shell(&command)?),
        )
    })
    .await
}

/// Runs a script in the sandbox. The caller must already have the user's yes.
fn run_script(app: &AppHandle, code: &str, input: &Value) -> Result<String, AutomationError> {
    app.state::<Sandbox>()
        .run(code, input)
        .map_err(|error| AutomationError::Invalid(error.to_string()))
}

/// Runs code the model just wrote, once.
#[tauri::command]
pub async fn script_run(
    app: AppHandle,
    code: String,
    input: Value,
) -> Result<String, AutomationError> {
    blocking(move || {
        automation::reviewable(&code, "script")?;
        let shown = user_tools::reviewable_input(&input)?;
        with_consent(
            &app,
            "JARVIS wants to run a script it wrote",
            || {
                let summary = format!(
                    "It cannot reach your files, the network or other apps. Its result goes to JARVIS.\n\nInput: {shown}\n\nCode:\n{code}"
                );
                Ok((summary, ()))
            },
            |()| run_script(&app, &code, &input),
        )
    })
    .await
}

/// Only reads, so it does not ask.
#[tauri::command]
pub async fn user_tool_list(app: AppHandle) -> Result<Vec<UserTool>, AutomationError> {
    blocking(move || app.state::<UserTools>().list()).await
}

/// Saves a new tool, or a new version of one, after the user has read it.
#[tauri::command]
pub async fn user_tool_save(
    app: AppHandle,
    tool: ToolDraft,
    replace: bool,
) -> Result<(), AutomationError> {
    blocking(move || {
        with_consent(
            &app,
            "JARVIS wants to save a tool it wrote",
            || {
                app.state::<UserTools>().check_save(&tool, replace)?;
                let change = if replace {
                    "This REPLACES the saved version of"
                } else {
                    "New tool"
                };
                let summary = format!(
                    "{change} {}. JARVIS asks again before each run. It cannot reach your files, the network or other apps.\n\nDescription: {}\n\nParameters:\n{}\n\nCode:\n{}",
                    tool.name,
                    tool.description,
                    tool.parameters.summary(),
                    tool.code
                );
                Ok((summary, tool))
            },
            |tool| {
                app.state::<UserTools>()
                    .save(tool, replace, reminders::now_ms())
            },
        )
    })
    .await
}

#[tauri::command]
pub async fn user_tool_remove(app: AppHandle, name: String) -> Result<(), AutomationError> {
    blocking(move || {
        with_consent(
            &app,
            "Remove a saved tool",
            || {
                let tool = app.state::<UserTools>().get(&name)?;
                let summary = format!(
                    "Remove {}? This cannot be undone.\n\nDescription: {}",
                    tool.name, tool.description
                );
                Ok((summary, ()))
            },
            |()| app.state::<UserTools>().remove(&name),
        )
    })
    .await
}

/// Runs a saved tool. The code comes from the saved file, never from the
/// webview, and is read under the same lock as the question.
#[tauri::command]
pub async fn user_tool_run(
    app: AppHandle,
    name: String,
    input: Value,
) -> Result<String, AutomationError> {
    blocking(move || {
        let shown = user_tools::reviewable_input(&input)?;
        with_consent(
            &app,
            "JARVIS wants to run a saved tool",
            || {
                let tool = app.state::<UserTools>().get(&name)?;
                let summary = format!(
                    "Run {}?\n\nDescription: {}\n\nInput: {shown}",
                    tool.name, tool.description
                );
                Ok((summary, tool))
            },
            |tool| run_script(&app, &tool.code, &input),
        )
    })
    .await
}

/// Opens the chat with the text filled in and presses Return, only if
/// WhatsApp is the app in front. `false`: the draft is open but not sent.
#[tauri::command]
pub async fn whatsapp_send(
    app: AppHandle,
    phone: String,
    text: String,
) -> Result<bool, AutomationError> {
    blocking(move || {
        let os = platform::current();
        os.ensure_input_access()?;
        let phone = automation::phone_number(&phone)?;
        automation::reviewable(&text, "message")?;
        let url = automation::whatsapp_url(&phone, &text)?;
        with_consent(
            &app,
            "JARVIS wants to send a WhatsApp message",
            || Ok((format!("To +{phone}:\n\n{text}"), ())),
            |()| send_whatsapp(&app, url),
        )
    })
    .await
}

fn send_whatsapp(app: &AppHandle, url: String) -> Result<bool, AutomationError> {
    let os = platform::current();
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|error| AutomationError::Invalid(format!("could not open WhatsApp: {error}")))?;
    // WhatsApp may need to start and load the chat.
    let deadline = Instant::now() + Duration::from_secs(10);
    let in_front = || {
        os.frontmost_app()
            .is_ok_and(|front| front.name.to_lowercase().contains("whatsapp"))
    };
    while !in_front() {
        if Instant::now() >= deadline {
            return Ok(false);
        }
        std::thread::sleep(FOCUS_DELAY);
    }
    std::thread::sleep(APP_LAUNCH_DELAY);
    if !in_front() {
        return Ok(false);
    }
    let (modifiers, key) = automation::parse_keys("return")?;
    on_main(app, move || {
        platform::current().send_input(&platform::InputAction::KeyCombo { modifiers, key })
    })?;
    Ok(true)
}

/// `hide_self` keeps the JARVIS window out of the picture.
#[tauri::command]
pub async fn screen_capture(
    app: AppHandle,
    monitor: usize,
    hide_self: bool,
    max_width: u32,
) -> Result<ScreenShot, AutomationError> {
    blocking(move || {
        let os = platform::current();
        if hide_self {
            // Text in it must not be taken for something on the screen.
            hologram::close(&app);
        }
        let window = app
            .get_webview_window("main")
            .filter(|w| hide_self && w.is_visible().unwrap_or(false));
        let before = window.as_ref().map(|_| os.frontmost_app());
        if let Some(window) = &window {
            let _ = window.hide();
            std::thread::sleep(FOCUS_DELAY);
        }
        let captured = os.capture_screen(monitor);
        if let Some(window) = &window {
            let _ = window.show();
            if let Some(front) = before.and_then(other_app) {
                let _ = os.activate_app(front.pid);
            }
        }
        automation::encode_screen(captured?, max_width)
    })
    .await
}

/// Starts (with an interval) or stops the screen watching timer. Returns the
/// interval in use. The webview asks the user before starting it.
#[tauri::command]
pub fn guardian_set(
    app: AppHandle,
    guardian: State<'_, Guardian>,
    seconds: Option<u64>,
) -> Option<u64> {
    let active = guardian.set(seconds, Instant::now());
    shell::set_watching(&app, active.is_some());
    active
}
