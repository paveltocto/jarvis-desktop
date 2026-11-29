//! JARVIS desktop backend.
//!
//! The backend owns everything that must keep running while the window is
//! hidden (microphone, wake word, global shortcut, tray) and every call into
//! the operating system. OS-specific code lives only in [`platform`].

pub mod audio;
pub mod audit;
pub mod automation;
pub mod commands;
pub mod data;
pub mod files;
pub mod hologram;
pub mod legacy_import;
pub mod platform;
pub mod reminders;
pub mod rules;
pub mod sandbox;
pub mod secrets;
pub mod services;
pub mod shell;
pub mod user_tools;

use std::sync::Arc;
use tauri::Manager;

type CommandHandler = Box<dyn Fn(tauri::ipc::Invoke) -> bool + Send + Sync>;

/// Refuses app commands the calling window may not use (see [`hologram`]).
fn only_allowed_windows(handler: CommandHandler) -> impl Fn(tauri::ipc::Invoke) -> bool {
    move |invoke| {
        let label = invoke.message.webview_ref().label().to_owned();
        if hologram::may_invoke(&label, invoke.message.command()) {
            return handler(invoke);
        }
        invoke
            .resolver
            .reject(format!("the {label} window may not use this command"));
        true
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Must be registered first: a second launch focuses the running instance.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            shell::show_main_window(app);
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(audio::AudioService::new())
        .manage(shell::VoiceShortcut::default())
        .manage(services::oauth::TokenCache::default())
        .manage(commands::DialogLock::default())
        .manage(sandbox::Sandbox::default())
        .manage(hologram::Hologram::default())
        // Closing the window only hides it: JARVIS keeps listening until the
        // user quits from the tray.
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event
                && window.label() == shell::MAIN_WINDOW
            {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .setup(|app| {
            let data_dir = data::DataDir(app.path().app_data_dir()?);
            // First, so that what fails below is recorded.
            audit::logger::init(data_dir.0.clone());
            let reminders = Arc::new(reminders::Reminders::load(data_dir.clone())?);
            app.manage(data_dir.clone());
            app.manage(Arc::clone(&reminders));
            let profile = data_dir.0.join("browser-profile");
            app.manage(services::browser::BrowserService::new(profile));
            app.manage(user_tools::UserTools::new(data_dir.clone()));
            app.manage(services::google_accounts::GoogleAccounts::new(
                data_dir.clone(),
            ));
            reminders::spawn_scheduler(app.handle().clone(), reminders, data_dir.clone());
            services::telegram::spawn_listener(app.handle().clone(), data_dir);
            let guardian = services::guardian::Guardian::default();
            app.manage(guardian.clone());
            services::guardian::spawn_timer(app.handle().clone(), guardian);
            shell::setup_tray(app)?;
            shell::register_voice_shortcut(app.handle());
            Ok(())
        })
        .invoke_handler(only_allowed_windows(Box::new(tauri::generate_handler![
            commands::platform_info,
            commands::open_app,
            commands::open_privacy_settings,
            commands::audio_start,
            commands::audio_stop,
            commands::audio_stream_start,
            commands::audio_stream_stop,
            commands::audio_configure_wake_word,
            commands::secret_get,
            commands::secret_set,
            commands::secret_delete,
            commands::secret_exists,
            commands::system_stats,
            commands::youtube_search,
            commands::telegram_send,
            commands::spotify_status,
            commands::spotify_connect,
            commands::spotify_disconnect,
            commands::google_accounts,
            commands::google_connect,
            commands::google_disconnect,
            commands::google_account_update,
            commands::oauth_access_token,
            commands::browser_run,
            commands::files_query,
            commands::files_change,
            commands::computer_setting,
            commands::list_apps,
            commands::list_windows,
            commands::window_action,
            commands::input_perform,
            commands::ui_script_run,
            commands::shell_run,
            commands::script_run,
            commands::user_tool_list,
            commands::user_tool_save,
            commands::user_tool_remove,
            commands::user_tool_run,
            commands::whatsapp_send,
            commands::screen_capture,
            commands::guardian_set,
            commands::voice_shortcut_set,
            commands::data_read,
            commands::data_write,
            commands::reminder_add,
            commands::reminder_list,
            commands::reminder_cancel,
            commands::app_quit,
            commands::legacy_import_keys,
            commands::legacy_read_document,
            commands::audit_record,
            commands::hologram_show,
            commands::hologram_content,
            commands::hologram_close,
        ])))
        .build(tauri::generate_context!())
        .expect("error while building the JARVIS application")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                // Chrome would keep running and keep its profile locked.
                let browser = app.state::<services::browser::BrowserService>();
                tauri::async_runtime::block_on(browser.close());
            }
            if platform::is_dock_reopen(&event) {
                shell::show_main_window(app);
            }
        });
}
