//! Tells friends whether the game is running, and which server was joined
//! from the app (`PUT /v1/me/presence`). Runs while the app is open and
//! someone is signed in.
//!
//! The app can't see inside the game: "playing" means the Bedrock process
//! is running, and the server is the one last joined with the app's Join
//! button. It is forgotten when the game closes.

use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_opener::OpenerExt;
use tokio::sync::Notify;

use crate::account;
use crate::error::{Error, Result};
use crate::versions;

/// How often the game process is checked; a change is sent right away.
const CHECK_EVERY: Duration = Duration::from_secs(10);
/// Until the API says otherwise.
const DEFAULT_INTERVAL: Duration = Duration::from_secs(60);
/// The game takes a while to start after Join; keep the server meanwhile.
const JOIN_GRACE: Duration = Duration::from_secs(180);
const DEFAULT_PORT: u16 = 19132;

pub struct PresenceState {
    session_id: String,
    inner: Mutex<Inner>,
    wake: Notify,
}

#[derive(Default)]
struct Inner {
    /// The catalog ID of the server joined from the app, and when.
    joined: Option<(String, Instant)>,
    /// What the API last accepted: playing, the server, and the game version.
    sent: Option<(bool, Option<String>, Option<String>)>,
    /// Whether the game was running at the last check.
    was_running: bool,
    last_beat: Option<Instant>,
    interval: Option<Duration>,
    session_token: Option<String>,
}

impl Default for PresenceState {
    fn default() -> Self {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|time| time.as_nanos())
            .unwrap_or_default();
        Self {
            session_id: format!("app-{:x}-{:x}", nanos, std::process::id()),
            inner: Mutex::new(Inner::default()),
            wake: Notify::new(),
        }
    }
}

impl PresenceState {
    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PresenceEvent {
    playing: bool,
    server_id: Option<String>,
}

/// The `minecraft://connect` link that joins a server directly.
pub fn connect_link(host: &str, port: u16) -> String {
    let mut link = format!("minecraft://connect/?serverUrl={}", encode(host));
    if port != DEFAULT_PORT {
        link.push_str(&format!("&serverPort={port}"));
    }
    link
}

fn encode(value: &str) -> String {
    value
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                (byte as char).to_string()
            }
            _ => format!("%{byte:02X}"),
        })
        .collect()
}

fn valid_host(host: &str) -> bool {
    !host.is_empty()
        && host.len() <= 253
        && host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':' | '[' | ']'))
}

/// The link that joins a server, once its ID and address are checked.
pub fn checked_link(server_id: &str, host: &str, port: u16) -> Result<String> {
    if server_id.is_empty() || server_id.len() > 64 || !valid_host(host) || port == 0 {
        return Err(Error::Other("That server address isn't valid.".into()));
    }
    Ok(connect_link(host, port))
}

/// Remembers the server joined from the app, so friends can join too.
pub fn remember_join(app: &AppHandle, server_id: &str) {
    let state = app.state::<PresenceState>();
    state.lock().joined = Some((server_id.to_string(), Instant::now()));
    state.wake.notify_one();
}

/// Opens the game that's running (or registered) on a server.
pub fn join_server(app: &AppHandle, server_id: &str, host: &str, port: u16) -> Result<()> {
    let link = checked_link(server_id, host, port)?;
    app.opener()
        .open_url(link, None::<&str>)
        .map_err(|error| Error::Other(error.to_string()))?;
    remember_join(app, server_id);
    Ok(())
}

/// Sends a status update now, e.g. after sign-in or a settings change.
pub fn refresh(app: &AppHandle) {
    let state = app.state::<PresenceState>();
    state.lock().sent = None;
    state.wake.notify_one();
}

/// Looks at the game again now, e.g. because it just closed.
pub fn wake(app: &AppHandle) {
    app.state::<PresenceState>().wake.notify_one();
}

pub async fn run(app: AppHandle) {
    let state = app.state::<PresenceState>();
    loop {
        tokio::select! {
            () = tokio::time::sleep(CHECK_EVERY) => {}
            () = state.wake.notified() => {}
        }
        let (playing, game) = tauri::async_runtime::spawn_blocking({
            let app = app.clone();
            move || {
                let playing = versions::system::game_running();
                let game = playing.then(|| versions::running_game(&app)).flatten();
                crate::discord::update(&app, game.as_ref());
                (playing, game)
            }
        })
        .await
        .unwrap_or_default();
        let stopped = {
            let mut inner = state.lock();
            let stopped = inner.was_running && !playing;
            inner.was_running = playing;
            stopped
        };
        if stopped {
            // A version with its own worlds gives the main ones back.
            let handle = app.clone();
            tauri::async_runtime::spawn_blocking(move || versions::restore_main(&handle));
            let _ = app.emit("game-stopped", ());
        }
        if !account::has_session() {
            let mut inner = state.lock();
            inner.sent = None;
            inner.session_token = None;
            continue;
        }
        let game_key = game
            .as_ref()
            .map(|game| format!("{}:{}", game.edition.as_str(), game.version));
        let (server_id, due) = {
            let mut inner = state.lock();
            if !playing
                && inner
                    .joined
                    .as_ref()
                    .is_some_and(|(_, at)| at.elapsed() > JOIN_GRACE)
            {
                inner.joined = None;
            }
            let server_id = if playing {
                inner.joined.as_ref().map(|(id, _)| id.clone())
            } else {
                None
            };
            let changed =
                inner.sent.as_ref() != Some(&(playing, server_id.clone(), game_key.clone()));
            let interval = inner.interval.unwrap_or(DEFAULT_INTERVAL);
            let due = changed || inner.last_beat.is_none_or(|at| at.elapsed() >= interval);
            (server_id, due)
        };
        if !due {
            continue;
        }

        let body = serde_json::json!({
            "sessionId": state.session_id,
            "playing": playing,
            "serverId": server_id,
            "game": game.as_ref().map(|game| serde_json::json!({
                "edition": game.edition.as_str(),
                "version": game.version,
            })),
        });
        let response = account::me_request(&app, "PUT", "/v1/me/presence", Some(body)).await;
        let mut inner = state.lock();
        // Retried at the next interval whatever happened.
        inner.last_beat = Some(Instant::now());
        let Ok(response) = response else { continue };
        if response.status != 200 {
            continue;
        }
        let data = &response.body["data"];
        inner.session_token = data["sessionToken"].as_str().map(str::to_string);
        if let Some(ms) = data["intervalMs"].as_u64() {
            inner.interval = Some(Duration::from_millis(ms.clamp(15_000, 600_000)));
        }
        let previous = inner
            .sent
            .replace((playing, server_id.clone(), game_key.clone()));
        drop(inner);
        if previous.as_ref().map(|(p, s, _)| (*p, s.clone())) != Some((playing, server_id.clone()))
        {
            let _ = app.emit("presence-changed", PresenceEvent { playing, server_id });
        }
    }
}

/// Shows the person offline as the app closes, instead of minutes later.
pub async fn disconnect(app: &AppHandle) {
    let token = app.state::<PresenceState>().lock().session_token.take();
    if let Some(token) = token {
        let body = serde_json::json!({ "sessionToken": token });
        let _ = account::me_request(app, "POST", "/v1/me/presence/disconnect", Some(body)).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_connect_links() {
        assert_eq!(
            connect_link("play.example.com", 19132),
            "minecraft://connect/?serverUrl=play.example.com"
        );
        assert_eq!(
            connect_link("play.example.com", 25565),
            "minecraft://connect/?serverUrl=play.example.com&serverPort=25565"
        );
        assert_eq!(
            connect_link("a b&c", 19132),
            "minecraft://connect/?serverUrl=a%20b%26c"
        );
    }

    #[test]
    fn checks_hosts() {
        assert!(valid_host("play.example.com"));
        assert!(valid_host("192.168.1.10"));
        assert!(!valid_host(""));
        assert!(!valid_host("evil.com/?x=1"));
        assert!(!valid_host("a&b"));
    }
}
