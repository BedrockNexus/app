//! How the app itself behaves: closing to the tray, starting with Windows
//! and showing the game on Discord. Saved in `settings.json`.

use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::menu::{MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, WindowEvent};
use tauri_plugin_autostart::ManagerExt;

use crate::discord;
use crate::error::{Error, Result};

/// Passed when Windows starts the app, so it opens in the tray.
pub const HIDDEN: &str = "--hidden";
const TRAY: &str = "main";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Saved {
    close_to_tray: bool,
    discord: bool,
}

impl Default for Saved {
    fn default() -> Self {
        Self {
            close_to_tray: false,
            discord: true,
        }
    }
}

#[derive(Default)]
pub struct SettingsState(Mutex<Saved>);

impl SettingsState {
    fn get(&self) -> Saved {
        self.0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }
}

/// What the settings page shows.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    close_to_tray: bool,
    start_on_login: bool,
    /// None when this build has no Discord application to show.
    discord: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    close_to_tray: Option<bool>,
    start_on_login: Option<bool>,
    discord: Option<bool>,
}

fn file(app: &AppHandle) -> Result<PathBuf> {
    Ok(app.path().app_data_dir()?.join("settings.json"))
}

fn load(app: &AppHandle) -> Saved {
    file(app)
        .ok()
        .and_then(|path| std::fs::read(path).ok())
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn started_hidden() -> bool {
    std::env::args().any(|arg| arg == HIDDEN)
}

pub fn discord_on(app: &AppHandle) -> bool {
    app.state::<SettingsState>().get().discord
}

pub fn get(app: &AppHandle) -> AppSettings {
    let saved = app.state::<SettingsState>().get();
    AppSettings {
        close_to_tray: saved.close_to_tray,
        start_on_login: app.autolaunch().is_enabled().unwrap_or(false),
        discord: discord::available().then_some(saved.discord),
    }
}

pub fn set(app: &AppHandle, change: Change) -> Result<AppSettings> {
    if let Some(on) = change.start_on_login {
        let launcher = app.autolaunch();
        // Turning it off when Windows has no entry is an error; it's off.
        if on {
            launcher.enable()
        } else if launcher.is_enabled().unwrap_or(false) {
            launcher.disable()
        } else {
            Ok(())
        }
        .map_err(|error| Error::Other(error.to_string()))?;
    }
    let mut saved = app.state::<SettingsState>().get();
    saved.close_to_tray = change.close_to_tray.unwrap_or(saved.close_to_tray);
    saved.discord = change.discord.unwrap_or(saved.discord);
    let path = file(app)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(path, serde_json::to_vec_pretty(&saved).unwrap_or_default())?;
    show_tray(app, saved.close_to_tray);
    *app.state::<SettingsState>()
        .0
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) = saved;
    crate::presence::wake(app);
    Ok(get(app))
}

fn show_tray(app: &AppHandle, visible: bool) {
    if let Some(tray) = app.tray_by_id(TRAY) {
        let _ = tray.set_visible(visible);
    }
}

/// Brings the window to the front, from the tray or from behind others.
pub fn show_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    // The icon stays only for people who close to the tray.
    show_tray(app, app.state::<SettingsState>().get().close_to_tray);
}

/// Makes the tray icon and shows the window, unless Windows started the app.
pub fn setup(app: &AppHandle) -> Result<()> {
    let saved = load(app);
    let close_to_tray = saved.close_to_tray;
    *app.state::<SettingsState>()
        .0
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) = saved;

    let open = MenuItemBuilder::with_id("open", "Open BedrockNexus").build(app)?;
    let play = MenuItemBuilder::with_id("play", "Play Minecraft").build(app)?;
    let quit = MenuItemBuilder::with_id("quit", "Quit").build(app)?;
    let menu = MenuBuilder::new(app)
        .items(&[&open, &play])
        .separator()
        .item(&quit)
        .build()?;
    let mut tray = TrayIconBuilder::with_id(TRAY)
        .tooltip("BedrockNexus")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show_window(app),
            // The page knows which version is picked next to Play.
            "play" => {
                let _ = app.emit("tray-play", ());
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;

    if started_hidden() {
        show_tray(app, true);
    } else {
        show_tray(app, close_to_tray);
        show_window(app);
    }
    Ok(())
}

/// Closing hides the window instead when that's what the player chose.
pub fn on_window_event(window: &tauri::Window, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event
        && window.state::<SettingsState>().get().close_to_tray
    {
        api.prevent_close();
        let _ = window.hide();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_older_and_partial_files() {
        let saved: Saved = serde_json::from_str("{}").unwrap();
        assert!(!saved.close_to_tray);
        assert!(saved.discord);
        let saved: Saved = serde_json::from_str(r#"{"closeToTray":true,"x":1}"#).unwrap();
        assert!(saved.close_to_tray);
    }
}
