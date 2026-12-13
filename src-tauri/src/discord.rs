//! Shows the running game on the player's Discord profile.
//!
//! Discord needs an application ID, read at compile time (`DISCORD_APP_ID`,
//! a public number). Without one nothing is shown and the setting is hidden.
//! Only the game version is sent, never the server.

use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use discord_rich_presence::activity::{Activity, Assets, Timestamps};
use discord_rich_presence::{DiscordIpc, DiscordIpcClient};
use tauri::{AppHandle, Manager};

use crate::settings;
use crate::versions::{RunningInfo, catalog::Edition};

fn app_id() -> Option<&'static str> {
    option_env!("DISCORD_APP_ID").filter(|id| !id.is_empty())
}

pub fn available() -> bool {
    app_id().is_some()
}

#[derive(Default)]
pub struct DiscordState(Mutex<Option<Shown>>);

struct Shown {
    client: DiscordIpcClient,
    text: String,
}

fn describe(game: &RunningInfo) -> String {
    let modded = game
        .id
        .as_deref()
        .is_some_and(|id| id.starts_with(crate::versions::MODDED_PREFIX));
    match (game.edition, modded) {
        (Edition::Preview, _) => format!("Minecraft Preview {}", game.version),
        (_, true) => format!("Minecraft {} with mods", game.version),
        _ => format!("Minecraft {}", game.version),
    }
}

/// Shows, changes or clears the status. Blocking; quiet when Discord isn't
/// running, and tried again at the next check.
pub fn update(app: &AppHandle, game: Option<&RunningInfo>) {
    let Some(app_id) = app_id() else { return };
    let state = app.state::<DiscordState>();
    let mut shown = state
        .0
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let text = game.filter(|_| settings::discord_on(app)).map(describe);
    let Some(text) = text else {
        if let Some(mut old) = shown.take() {
            let _ = old.client.clear_activity();
            let _ = old.client.close();
        }
        return;
    };
    if shown.as_ref().is_some_and(|old| old.text == text) {
        return;
    }
    if let Some(mut old) = shown.take() {
        let _ = old.client.close();
    }
    let mut client = DiscordIpcClient::new(app_id);
    if client.connect().is_err() {
        return;
    }
    let started = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|time| time.as_millis() as i64)
        .unwrap_or_default();
    let activity = Activity::new()
        .details(text.as_str())
        .timestamps(Timestamps::new().start(started))
        .assets(
            Assets::new()
                .large_image("logo")
                .large_text("Started with BedrockNexus"),
        );
    if client.set_activity(activity).is_ok() {
        *shown = Some(Shown { client, text });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn describes_the_game() {
        let game = |edition, id: &str| RunningInfo {
            edition,
            version: "1.26.60".into(),
            id: Some(id.into()),
        };
        assert_eq!(
            describe(&game(Edition::Release, "release-1")),
            "Minecraft 1.26.60"
        );
        assert_eq!(
            describe(&game(Edition::Release, "modded-1")),
            "Minecraft 1.26.60 with mods"
        );
        assert_eq!(
            describe(&game(Edition::Preview, "preview-1")),
            "Minecraft Preview 1.26.60"
        );
    }
}
