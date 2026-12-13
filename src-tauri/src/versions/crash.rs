//! Notices when a game the app started stops by crashing, and says which
//! mods its crash report mentions.

use std::path::{Path, PathBuf};
use std::process::Child;
use std::time::SystemTime;

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::modded::mods;

const MAX_REPORT: u64 = 8 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Crashed {
    /// The version or setup that was playing.
    id: String,
    /// How long it ran, in seconds.
    seconds: u64,
    safe_mode: bool,
    /// Mods named in the crash report; a hint, not proof.
    suspects: Vec<String>,
}

/// Windows reports a crash as the exception that caused it (0xC0000005 and
/// so on), and `abort()` as 3. Closing the game is 0, ending it from Task
/// Manager 1.
fn is_crash(code: Option<i32>) -> bool {
    match code {
        Some(3) => true,
        // Not Ctrl+C or a debugger ending it.
        Some(code) => {
            let code = code as u32;
            code >= 0xC000_0000 && code != 0xC000_013A
        }
        None => false,
    }
}

/// Waits for the game in the background.
pub fn watch(
    app: &AppHandle,
    id: &str,
    folder: &Path,
    mut game: Child,
    started: SystemTime,
    safe_mode: bool,
) {
    let (app, id, folder) = (app.clone(), id.to_string(), folder.to_path_buf());
    std::thread::spawn(move || {
        let Ok(status) = game.wait() else { return };
        // The "game stopped" clean-up runs now instead of at the next check.
        crate::presence::wake(&app);
        if !is_crash(status.code()) {
            return;
        }
        // The app may be in the tray, and the prompt is in its window.
        crate::settings::show_window(&app);
        let _ = app.emit(
            "game-crashed",
            Crashed {
                id,
                seconds: started.elapsed().map(|time| time.as_secs()).unwrap_or(0),
                safe_mode,
                suspects: suspects(&folder, started),
            },
        );
    });
}

/// Text files under `logs` written since the game started, newest first.
fn reports(folder: &Path, since: SystemTime) -> Vec<PathBuf> {
    let mut found = Vec::new();
    let mut folders = vec![folder.join("logs")];
    while let Some(dir) = folders.pop() {
        for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let path = entry.path();
            let Ok(meta) = entry.metadata() else { continue };
            if meta.is_dir() {
                if folders.len() < 20 {
                    folders.push(path);
                }
                continue;
            }
            let text = path.extension().is_some_and(|ext| {
                ["log", "txt"]
                    .iter()
                    .any(|known| ext.eq_ignore_ascii_case(known))
            });
            // latest.log names every mod as it loads, so it says nothing.
            let is_log = path
                .file_name()
                .is_some_and(|name| name.eq_ignore_ascii_case("latest.log"));
            if text
                && !is_log
                && meta.len() <= MAX_REPORT
                && meta.modified().is_ok_and(|at| at >= since)
            {
                found.push((meta.modified().ok(), path));
            }
        }
    }
    found.sort_by_key(|(at, _)| std::cmp::Reverse(*at));
    found.into_iter().map(|(_, path)| path).collect()
}

fn suspects(folder: &Path, since: SystemTime) -> Vec<String> {
    let Some(report) = reports(folder, since).into_iter().next() else {
        return Vec::new();
    };
    let Ok(bytes) = std::fs::read(report) else {
        return Vec::new();
    };
    let text = String::from_utf8_lossy(&bytes).to_lowercase();
    // The list of loaded modules names every mod; the stack above it doesn't.
    let stack = text.split("modules:").next().unwrap_or(&text);
    mods::list(folder)
        .into_iter()
        .filter(|item| item.enabled)
        .filter(|item| stack.contains(&format!("{}.dll", item.name.to_lowercase())))
        .map(|item| item.name)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tells_crashes_from_closing() {
        assert!(is_crash(Some(0xC000_0005_u32 as i32)));
        assert!(is_crash(Some(0xC000_0409_u32 as i32)));
        assert!(is_crash(Some(3)));
        assert!(!is_crash(Some(0)));
        assert!(!is_crash(Some(1)));
        assert!(!is_crash(Some(0xC000_013A_u32 as i32)));
        assert!(!is_crash(None));
    }

    #[test]
    fn names_the_mods_in_a_crash_report() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        for name in ["Map", "Dim"] {
            let folder = root.join("mods").join(name);
            std::fs::create_dir_all(&folder).unwrap();
            std::fs::write(
                folder.join("manifest.json"),
                format!(
                    r#"{{"name":"{name}","entry":"{name}.dll","type":"native","version":"1"}}"#
                ),
            )
            .unwrap();
        }
        std::fs::create_dir_all(root.join("logs/crash")).unwrap();
        let since = SystemTime::now() - std::time::Duration::from_secs(5);
        std::fs::write(root.join("logs/latest.log"), "Loading Dim.dll").unwrap();
        assert!(suspects(root, since).is_empty());
        std::fs::write(
            root.join("logs/crash/trace.log"),
            "#0 at Map.dll+0x10\n#1 at Minecraft.Windows.exe\nModules:\nMap.dll\nDim.dll",
        )
        .unwrap();
        assert_eq!(suspects(root, since), ["Map"]);
        // A report from an earlier run doesn't count.
        let later = SystemTime::now() + std::time::Duration::from_secs(5);
        assert!(suspects(root, later).is_empty());
    }
}
