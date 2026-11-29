//! macOS implementation (v1 target).
//!
//! Features are added phase by phase (see docs/MIGRATION_PLAN.md). Until a
//! method is overridden here it reports `Unsupported`, and the matching
//! capability must not be listed.
//!
//! AppleScript run by this module is fixed text: values go in as arguments
//! (`on run argv`), never pasted into the script.

mod input;
mod process;
mod screen;

use super::{
    AppInfo, Capability, FrontApp, InputAction, Platform, PlatformError, PowerMode, PrivacyPane,
    Result, ScreenImage, ShellOutput, WindowAction, WindowInfo, validate_app_name,
};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;
use trash::macos::{DeleteMethod, TrashContextExtMacos};

/// Shorter than the time the voice session waits for a tool.
const SCRIPT_LIMIT: Duration = Duration::from_secs(60);
/// For the system's own password prompt.
const PASSWORD_LIMIT: Duration = Duration::from_secs(90);

/// The user creates these two shortcuts once in the Shortcuts app.
const FOCUS_ON_SHORTCUT: &str = "JARVIS Focus On";
const FOCUS_OFF_SHORTCUT: &str = "JARVIS Focus Off";

const FRONTMOST_SCRIPT: &str = r#"tell application "System Events"
    set frontApp to first application process whose frontmost is true
    return ((unix id of frontApp) as text) & linefeed & (name of frontApp)
end tell"#;

const ACTIVATE_SCRIPT: &str = r#"on run argv
    set targetPid to (item 1 of argv) as integer
    tell application "System Events"
        set frontmost of (first application process whose unix id is targetPid) to true
    end tell
end run"#;

const WINDOW_SCRIPT: &str = r#"on run argv
    set targetPid to (item 1 of argv) as integer
    set windowTitle to item 2 of argv
    set wanted to item 3 of argv
    tell application "System Events"
        set targetApp to first application process whose unix id is targetPid
        set targetWindow to first window of targetApp whose name is windowTitle
        if wanted is "focus" then
            set value of attribute "AXMinimized" of targetWindow to false
            set frontmost of targetApp to true
            perform action "AXRaise" of targetWindow
        else if wanted is "minimize" then
            set value of attribute "AXMinimized" of targetWindow to true
        else if wanted is "maximize" then
            click (first button of targetWindow whose subrole is "AXFullScreenButton" or subrole is "AXZoomButton")
        else if wanted is "close" then
            click (first button of targetWindow whose subrole is "AXCloseButton")
        end if
    end tell
end run"#;

pub struct MacosPlatform;

impl Platform for MacosPlatform {
    fn capabilities(&self) -> Vec<Capability> {
        vec![
            Capability::OpenApp,
            Capability::PrivacySettings,
            Capability::Trash,
            Capability::Volume,
            Capability::Brightness,
            Capability::ListApps,
            Capability::Windows,
            Capability::UiScripting,
            Capability::Shell,
            Capability::DoNotDisturb,
            Capability::PowerMode,
            Capability::MouseKeyboard,
            Capability::ScreenCapture,
        ]
    }

    fn get_volume(&self) -> Result<u8> {
        let text = script("output volume of (get volume settings)", &[])?;
        // "missing value" on outputs without a software volume, such as HDMI.
        text.parse().map_err(|_| {
            failed("the current sound output does not let macOS control its volume".to_owned())
        })
    }

    fn set_volume(&self, percent: u8) -> Result<()> {
        // Reading first reports outputs where setting would silently do nothing.
        self.get_volume()?;
        let percent = percent.min(100).to_string();
        script(
            "on run argv\nset volume output volume ((item 1 of argv) as integer)\nend run",
            &[&percent],
        )
        .map(|_| ())
    }

    fn set_muted(&self, muted: bool) -> Result<()> {
        self.get_volume()?;
        let text = if muted {
            "set volume with output muted"
        } else {
            "set volume without output muted"
        };
        script(text, &[]).map(|_| ())
    }

    fn change_brightness(&self, steps: i8) -> Result<()> {
        input::brightness(steps)
    }

    fn ensure_input_access(&self) -> Result<()> {
        input::connect().map(|_| ())
    }

    fn send_input(&self, action: &InputAction) -> Result<()> {
        input::send(action)
    }

    fn frontmost_app(&self) -> Result<FrontApp> {
        let text = script(FRONTMOST_SCRIPT, &[])?;
        let (pid, name) = text
            .split_once('\n')
            .ok_or_else(|| failed("could not tell which app is in front".to_owned()))?;
        Ok(FrontApp {
            pid: pid
                .parse()
                .map_err(|_| failed("could not tell which app is in front".to_owned()))?,
            name: name.to_owned(),
        })
    }

    fn activate_app(&self, pid: u32) -> Result<()> {
        script(ACTIVATE_SCRIPT, &[&pid.to_string()]).map(|_| ())
    }

    fn capture_screen(&self, monitor: usize) -> Result<ScreenImage> {
        screen::capture(monitor)
    }

    fn list_windows(&self) -> Result<Vec<WindowInfo>> {
        Ok(screen::windows()?
            .into_iter()
            .map(|(window, _)| window)
            .collect())
    }

    fn window_action(&self, id: u64, action: WindowAction) -> Result<()> {
        let (window, pid) = screen::windows()?
            .into_iter()
            .find(|(window, _)| window.id == id)
            .ok_or_else(|| failed("that window is no longer open".to_owned()))?;
        let wanted = match action {
            WindowAction::Focus => "focus",
            WindowAction::Minimize => "minimize",
            WindowAction::Maximize => "maximize",
            WindowAction::Close => "close",
        };
        script(WINDOW_SCRIPT, &[&pid.to_string(), &window.title, wanted]).map(|_| ())
    }

    fn list_apps(&self) -> Result<Vec<AppInfo>> {
        let mut folders = vec![
            PathBuf::from("/Applications"),
            PathBuf::from("/Applications/Utilities"),
            PathBuf::from("/System/Applications"),
            PathBuf::from("/System/Applications/Utilities"),
        ];
        if let Some(home) = std::env::var_os("HOME") {
            folders.push(PathBuf::from(home).join("Applications"));
        }
        let mut apps: Vec<AppInfo> = folders
            .iter()
            .filter_map(|folder| std::fs::read_dir(folder).ok())
            .flatten()
            .filter_map(|entry| {
                let path = entry.ok()?.path();
                if path.extension()? != "app" {
                    return None;
                }
                Some(AppInfo {
                    name: path.file_stem()?.to_str()?.to_owned(),
                    path: path.display().to_string(),
                })
            })
            .collect();
        apps.sort_by_key(|app| app.name.to_lowercase());
        Ok(apps)
    }

    fn ui_script(&self, source: &str) -> Result<String> {
        script(source, &[])
    }

    fn run_shell(&self, command: &str) -> Result<ShellOutput> {
        let mut shell = Command::new("/bin/zsh");
        shell.args(["-c", command]);
        if let Some(home) = std::env::var_os("HOME") {
            shell.current_dir(home);
        }
        process::run_limited(shell, SCRIPT_LIMIT)
    }

    fn set_do_not_disturb(&self, enabled: bool) -> Result<()> {
        let name = if enabled {
            FOCUS_ON_SHORTCUT
        } else {
            FOCUS_OFF_SHORTCUT
        };
        let mut command = Command::new("/usr/bin/shortcuts");
        command.args(["run", name]);
        let output = process::run_limited(command, SCRIPT_LIMIT)?;
        if output.status == 0 {
            Ok(())
        } else {
            Err(failed(format!(
                "the shortcut \"{name}\" did not run. The user must create it once in the Shortcuts app with the \"Set Focus\" action. {}",
                output.stderr
            )))
        }
    }

    /// Needs an administrator: macOS shows its own password prompt.
    fn set_power_mode(&self, mode: PowerMode) -> Result<()> {
        let text = match mode {
            PowerMode::LowPower => {
                r#"do shell script "/usr/bin/pmset -a lowpowermode 1" with administrator privileges"#
            }
            PowerMode::Balanced => {
                r#"do shell script "/usr/bin/pmset -a lowpowermode 0" with administrator privileges"#
            }
            PowerMode::HighPerformance => {
                return Err(failed(
                    "macOS has no high performance mode to switch to".to_owned(),
                ));
            }
        };
        script_within(text, &[], PASSWORD_LIMIT).map(|_| ())
    }

    /// Uses `NSFileManager`, which needs no Automation permission (the
    /// default asks Finder through AppleScript).
    fn move_to_trash(&self, path: &Path) -> Result<()> {
        let mut context = trash::TrashContext::default();
        context.set_delete_method(DeleteMethod::NsFileManager);
        context
            .delete(path)
            .map_err(|error| failed(format!("could not move to the Trash: {error}")))
    }

    /// `open -a` resolves names through Launch Services, case-insensitively
    /// ("safari", "Visual Studio Code").
    fn open_app(&self, name: &str) -> Result<()> {
        let name = validate_app_name(name)?;
        run("open", &["-a", name])
    }

    fn open_privacy_settings(&self, pane: PrivacyPane) -> Result<()> {
        let anchor = match pane {
            PrivacyPane::Microphone => "Privacy_Microphone",
            PrivacyPane::Accessibility => "Privacy_Accessibility",
            PrivacyPane::ScreenRecording => "Privacy_ScreenCapture",
            PrivacyPane::Camera => "Privacy_Camera",
        };
        let url = format!("x-apple.systempreferences:com.apple.preference.security?{anchor}");
        run("open", &[&url])
    }
}

fn failed(message: String) -> PlatformError {
    PlatformError::Failed { message }
}

/// Runs AppleScript. `args` reach its `on run argv` handler.
fn script(source: &str, args: &[&str]) -> Result<String> {
    script_within(source, args, SCRIPT_LIMIT)
}

fn script_within(source: &str, args: &[&str], limit: Duration) -> Result<String> {
    let mut command = Command::new("/usr/bin/osascript");
    // `--` stops an argument starting with "-" from being read as an option.
    command.args(["-e", source, "--"]).args(args);
    let output = process::run_limited(command, limit)?;
    if output.status == 0 {
        Ok(output.stdout)
    } else {
        Err(failed(output.stderr))
    }
}

fn run(program: &str, args: &[&str]) -> Result<()> {
    let output = Command::new(program)
        .args(args)
        .output()
        .map_err(|error| failed(format!("could not run {program}: {error}")))?;
    if output.status.success() {
        Ok(())
    } else {
        Err(failed(
            String::from_utf8_lossy(&output.stderr).trim().to_owned(),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn script_arguments_are_data_not_code() {
        let hostile = r#"-e "quit" & (do shell script "echo no")"#;
        let echoed = script("on run argv\nreturn item 1 of argv\nend run", &[hostile])
            .expect("osascript runs");
        assert_eq!(echoed, hostile);
    }

    #[test]
    fn lists_installed_apps() {
        let apps = MacosPlatform.list_apps().expect("list");
        assert!(!apps.is_empty());
    }
}
