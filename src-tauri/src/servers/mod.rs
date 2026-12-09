//! Local servers: Bedrock Dedicated Server installs the app creates, runs
//! and looks after. Each lives in its own folder under the app's local data;
//! servers.json lists them. A running server is a hidden bedrock_server.exe
//! whose console the app reads and writes.

pub mod bds;
pub mod properties;

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_opener::OpenerExt;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::ChildStdin;
use tokio::sync::Notify;

use crate::error::{Error, Result};
use crate::versions::catalog::Edition;
use crate::versions::system::plain;

const EXE: &str = "bedrock_server.exe";
const PROPERTIES: &str = "server.properties";
const FIRST_PORT: u16 = 19132;
/// Console lines kept per server.
const LOG_LINES: usize = 2000;
/// How long a server gets to save and stop before it's ended.
const STOP_GRACE: Duration = Duration::from_secs(20);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerRecord {
    pub id: String,
    pub name: String,
    /// Only "bds" for now.
    pub software: String,
    pub edition: Edition,
    /// The server build, e.g. 1.26.65.1.
    pub version: String,
    pub path: PathBuf,
    pub created_at: DateTime<Utc>,
    pub last_started_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct ServersFile {
    servers: Vec<ServerRecord>,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Stopped,
    Starting,
    Running,
    Stopping,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogLine {
    pub at: DateTime<Utc>,
    pub text: String,
    /// `out` from the server, `cmd` typed in the app, `app` the app's notes.
    pub kind: &'static str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Player {
    pub name: String,
    pub xuid: String,
    pub joined_at: DateTime<Utc>,
}

struct Session {
    status: Status,
    log: VecDeque<LogLine>,
    players: Vec<Player>,
    started_at: DateTime<Utc>,
}

struct Live {
    stdin: tokio::sync::Mutex<Option<ChildStdin>>,
    session: Mutex<Session>,
    kill: Notify,
}

impl Live {
    fn session(&self) -> std::sync::MutexGuard<'_, Session> {
        self.session.lock().unwrap_or_else(|e| e.into_inner())
    }
}

#[derive(Default)]
pub struct ServersState {
    lock: Mutex<()>,
    live: Mutex<HashMap<String, Arc<Live>>>,
    latest: tokio::sync::Mutex<Option<(Instant, bds::Latest)>>,
}

fn state(app: &AppHandle) -> tauri::State<'_, ServersState> {
    app.state::<ServersState>()
}

fn live(app: &AppHandle, id: &str) -> Option<Arc<Live>> {
    state(app)
        .live
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(id)
        .cloned()
}

fn status_of(app: &AppHandle, id: &str) -> Status {
    live(app, id)
        .map(|live| live.session().status)
        .unwrap_or(Status::Stopped)
}

// --- Records -----------------------------------------------------------------

fn file_path(app: &AppHandle) -> Result<PathBuf> {
    Ok(app.path().app_data_dir()?.join("servers.json"))
}

pub fn servers_dir(app: &AppHandle) -> Result<PathBuf> {
    Ok(app.path().app_local_data_dir()?.join("servers"))
}

fn load(app: &AppHandle) -> Result<ServersFile> {
    Ok(std::fs::read(file_path(app)?)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default())
}

fn with_file<T>(app: &AppHandle, change: impl FnOnce(&mut ServersFile) -> Result<T>) -> Result<T> {
    let state = state(app);
    let _guard = state.lock.lock().unwrap_or_else(|e| e.into_inner());
    let mut file = load(app)?;
    let result = change(&mut file)?;
    let path = file_path(app)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let temp = path.with_extension("json.tmp");
    std::fs::write(
        &temp,
        serde_json::to_vec_pretty(&file).map_err(|e| Error::Other(e.to_string()))?,
    )?;
    std::fs::rename(temp, path)?;
    Ok(result)
}

fn record(app: &AppHandle, id: &str) -> Result<ServerRecord> {
    load(app)?
        .servers
        .into_iter()
        .find(|server| server.id == id)
        .ok_or_else(|| Error::Other("That server isn't here any more.".into()))
}

// --- What the app shows ------------------------------------------------------

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerInfo {
    pub id: String,
    pub name: String,
    pub software: String,
    pub edition: Edition,
    pub version: String,
    pub path: String,
    pub port: u16,
    pub max_players: u32,
    pub level_name: String,
    pub gamemode: String,
    pub status: Status,
    pub players: Vec<Player>,
    pub started_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub last_started_at: Option<DateTime<Utc>>,
}

fn port_of(path: &Path) -> u16 {
    properties::get(&path.join(PROPERTIES), "server-port")
        .and_then(|port| port.parse().ok())
        .unwrap_or(FIRST_PORT)
}

fn info(app: &AppHandle, record: ServerRecord) -> ServerInfo {
    let props = properties::read(&record.path.join(PROPERTIES));
    let prop = |key: &str| {
        props
            .iter()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.clone())
            .unwrap_or_default()
    };
    let session = live(app, &record.id).map(|live| {
        let session = live.session();
        (session.status, session.players.clone(), session.started_at)
    });
    let (status, players, started_at) = match session {
        Some((status, players, started)) if status != Status::Stopped => {
            (status, players, Some(started))
        }
        _ => (Status::Stopped, Vec::new(), None),
    };
    ServerInfo {
        port: prop("server-port").parse().unwrap_or(FIRST_PORT),
        max_players: prop("max-players").parse().unwrap_or(10),
        level_name: prop("level-name"),
        gamemode: prop("gamemode"),
        id: record.id,
        name: record.name,
        software: record.software,
        edition: record.edition,
        version: record.version,
        path: plain(&record.path),
        status,
        players,
        started_at,
        created_at: record.created_at,
        last_started_at: record.last_started_at,
    }
}

pub fn list(app: &AppHandle) -> Result<Vec<ServerInfo>> {
    Ok(load(app)?
        .servers
        .into_iter()
        .map(|record| info(app, record))
        .collect())
}

pub fn get(app: &AppHandle, id: &str) -> Result<ServerInfo> {
    Ok(info(app, record(app, id)?))
}

pub async fn latest(app: &AppHandle) -> Result<bds::Latest> {
    let state = state(app);
    let mut cached = state.latest.lock().await;
    if let Some((at, latest)) = cached.as_ref()
        && at.elapsed() < Duration::from_secs(30 * 60)
    {
        return Ok(latest.clone());
    }
    let latest = bds::latest().await?;
    *cached = Some((Instant::now(), latest.clone()));
    Ok(latest)
}

// --- Creating ----------------------------------------------------------------

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorldSource {
    /// A version or setup id (see versions/mod.rs).
    pub setup: String,
    pub folder: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateRequest {
    pub name: String,
    pub edition: Edition,
    pub version: String,
    pub gamemode: String,
    pub difficulty: String,
    pub max_players: u32,
    pub allow_cheats: bool,
    pub allow_list: bool,
    pub seed: Option<String>,
    pub world: Option<WorldSource>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    id: String,
    stage: &'static str,
    received: u64,
    total: Option<u64>,
}

fn emit_progress(
    app: &AppHandle,
    id: &str,
    stage: &'static str,
    received: u64,
    total: Option<u64>,
) {
    let _ = app.emit(
        "server-progress",
        Progress {
            id: id.to_string(),
            stage,
            received,
            total,
        },
    );
}

/// A port no other server here uses: 19132, 19134, 19136… (each also takes
/// the next one for IPv6).
fn free_port(app: &AppHandle) -> Result<u16> {
    let used: Vec<u16> = load(app)?
        .servers
        .iter()
        .map(|server| port_of(&server.path))
        .collect();
    (0..100)
        .map(|step| FIRST_PORT + step * 2)
        .find(|port| !used.contains(port) && !used.contains(&(port + 1)))
        .ok_or_else(|| Error::Other("No free port left for another server.".into()))
}

fn folder_name(name: &str) -> String {
    let safe: String = name
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || matches!(c, ' ' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let safe = safe.trim().to_string();
    if safe.is_empty() {
        "world".into()
    } else {
        safe
    }
}

/// Downloads (or reuses) a server build and sets it up as a new server.
/// `create_id` names the progress events, so the page can follow them.
pub async fn create(
    app: AppHandle,
    create_id: String,
    request: CreateRequest,
) -> Result<ServerInfo> {
    let name = request.name.trim().to_string();
    if name.is_empty() || name.chars().count() > 40 {
        return Err(Error::Other(
            "Give the server a name under 40 characters.".into(),
        ));
    }
    if !bds::valid_version(&request.version) {
        return Err(Error::Other("That server version isn't valid.".into()));
    }
    let root = servers_dir(&app)?;
    let zip = root.join(".downloads").join(format!(
        "bedrock-server-{}-{}.zip",
        request.edition.as_str(),
        request.version
    ));
    if !zip.is_file() {
        let app_for_progress = app.clone();
        let id_for_progress = create_id.clone();
        let mut last = Instant::now() - Duration::from_secs(1);
        bds::download(
            request.edition,
            &request.version,
            &zip,
            move |received, total| {
                if last.elapsed() > Duration::from_millis(200) {
                    last = Instant::now();
                    emit_progress(
                        &app_for_progress,
                        &id_for_progress,
                        "downloading",
                        received,
                        total,
                    );
                }
            },
        )
        .await?;
    }
    emit_progress(&app, &create_id, "installing", 0, None);

    let id = format!("{:x}", Utc::now().timestamp_millis());
    let path = root.join(&id);
    let port = free_port(&app)?;
    let level_name = match &request.world {
        Some(source) => {
            let (_, set_root) = crate::versions::data_root(&app, &source.setup)?;
            let world = crate::versions::worlds::find(&set_root, &source.folder)?;
            std::fs::read_to_string(world.join("levelname.txt"))
                .map(|name| folder_name(name.trim()))
                .unwrap_or_else(|_| "world".into())
        }
        None => "world".into(),
    };
    let app_for_setup = app.clone();
    let setup_path = path.clone();
    let outcome = tauri::async_runtime::spawn_blocking(move || -> Result<()> {
        std::fs::create_dir_all(&setup_path)?;
        bds::extract(&zip, &setup_path)?;
        let mut changes: Vec<(String, String)> = vec![
            ("server-name".into(), name_for_props(&request.name)),
            ("gamemode".into(), request.gamemode.clone()),
            ("difficulty".into(), request.difficulty.clone()),
            ("max-players".into(), request.max_players.to_string()),
            ("allow-cheats".into(), request.allow_cheats.to_string()),
            ("allow-list".into(), request.allow_list.to_string()),
            ("server-port".into(), port.to_string()),
            ("server-portv6".into(), (port + 1).to_string()),
            ("level-name".into(), level_name.clone()),
        ];
        if let Some(seed) = request
            .seed
            .as_ref()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
        {
            changes.push(("level-seed".into(), seed.to_string()));
        }
        properties::update(&setup_path.join(PROPERTIES), &changes)?;
        if let Some(source) = &request.world {
            let (_, set_root) = crate::versions::data_root(&app_for_setup, &source.setup)?;
            let world = crate::versions::worlds::find(&set_root, &source.folder)?;
            copy_tree(&world, &setup_path.join("worlds").join(&level_name))?;
        }
        Ok(())
    })
    .await
    .map_err(|error| Error::Other(error.to_string()))?;
    if let Err(error) = outcome {
        let _ = std::fs::remove_dir_all(&path);
        emit_progress(&app, &create_id, "error", 0, None);
        return Err(error);
    }
    let record = ServerRecord {
        id: id.clone(),
        name: name.clone(),
        software: "bds".into(),
        edition: request.edition,
        version: request.version.clone(),
        path,
        created_at: Utc::now(),
        last_started_at: None,
    };
    with_file(&app, |file| {
        file.servers.push(record.clone());
        Ok(())
    })?;
    emit_progress(&app, &create_id, "done", 0, None);
    Ok(info(&app, record))
}

fn name_for_props(name: &str) -> String {
    let name: String = name
        .trim()
        .chars()
        .filter(|c| !matches!(c, ';' | '\n' | '\r'))
        .collect();
    if name.is_empty() {
        "BedrockNexus server".into()
    } else {
        name
    }
}

fn copy_tree(from: &Path, to: &Path) -> Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)?.filter_map(|e| e.ok()) {
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_tree(&entry.path(), &target)?;
        } else {
            std::fs::copy(entry.path(), &target)?;
        }
    }
    Ok(())
}

// --- Running -----------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct LogEvent<'a> {
    id: &'a str,
    line: &'a LogLine,
}

fn push_line(app: &AppHandle, id: &str, live: &Live, text: String, kind: &'static str) {
    let line = LogLine {
        at: Utc::now(),
        text,
        kind,
    };
    let mut changed = false;
    {
        let mut session = live.session();
        if kind == "out" {
            if line.text.contains("Server started.") && session.status == Status::Starting {
                session.status = Status::Running;
                changed = true;
            }
            if let Some(player) = parse_player(&line.text, "Player connected: ") {
                session
                    .players
                    .retain(|p| p.xuid != player.xuid || p.name != player.name);
                session.players.push(player);
                changed = true;
            } else if let Some(player) = parse_player(&line.text, "Player disconnected: ") {
                session.players.retain(|p| p.name != player.name);
                changed = true;
            }
        }
        if session.log.len() >= LOG_LINES {
            session.log.pop_front();
        }
        session.log.push_back(line.clone());
    }
    let _ = app.emit("server-log", LogEvent { id, line: &line });
    if changed {
        let _ = app.emit("server-status", id);
    }
}

/// "… Player connected: Steve, xuid: 2535…" → Steve and the xuid.
fn parse_player(line: &str, marker: &str) -> Option<Player> {
    let rest = &line[line.find(marker)? + marker.len()..];
    let (name, rest) = rest.split_once(", xuid: ")?;
    let xuid: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    Some(Player {
        name: name.trim().to_string(),
        xuid,
        joined_at: Utc::now(),
    })
}

pub async fn start(app: AppHandle, id: &str) -> Result<()> {
    if matches!(
        status_of(&app, id),
        Status::Starting | Status::Running | Status::Stopping
    ) {
        return Ok(());
    }
    let server = record(&app, id)?;
    let exe = server.path.join(EXE);
    if !exe.is_file() {
        return Err(Error::Other(
            "This server's files are missing. Delete it and create it again.".into(),
        ));
    }
    let port = port_of(&server.path);
    for other in load(&app)?.servers.iter().filter(|other| other.id != id) {
        let other_port = port_of(&other.path);
        let busy = matches!(
            status_of(&app, &other.id),
            Status::Starting | Status::Running
        );
        if busy && (other_port == port || other_port == port + 1 || other_port + 1 == port) {
            return Err(Error::Other(format!(
                "{} is running on the same port. Stop it, or change this server's port.",
                other.name
            )));
        }
    }

    let mut command = tokio::process::Command::new(&exe);
    command
        .current_dir(&server.path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let mut child = command.spawn()?;

    let keep_log = live(&app, id)
        .map(|old| old.session().log.clone())
        .unwrap_or_default();
    let session = Arc::new(Live {
        stdin: tokio::sync::Mutex::new(child.stdin.take()),
        session: Mutex::new(Session {
            status: Status::Starting,
            log: keep_log,
            players: Vec::new(),
            started_at: Utc::now(),
        }),
        kill: Notify::new(),
    });
    state(&app)
        .live
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(id.to_string(), session.clone());
    push_line(
        &app,
        id,
        &session,
        format!("Starting {}…", server.name),
        "app",
    );
    with_file(&app, |file| {
        if let Some(stored) = file.servers.iter_mut().find(|s| s.id == id) {
            stored.last_started_at = Some(Utc::now());
        }
        Ok(())
    })?;
    let _ = app.emit("server-status", id);

    for (stream, kind) in [
        (
            child
                .stdout
                .take()
                .map(|s| Box::new(s) as Box<dyn tokio::io::AsyncRead + Send + Unpin>),
            "out",
        ),
        (
            child
                .stderr
                .take()
                .map(|s| Box::new(s) as Box<dyn tokio::io::AsyncRead + Send + Unpin>),
            "out",
        ),
    ] {
        let Some(stream) = stream else { continue };
        let app = app.clone();
        let id = id.to_string();
        let session = session.clone();
        tauri::async_runtime::spawn(async move {
            let mut lines = BufReader::new(stream).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if !line.trim().is_empty() {
                    push_line(&app, &id, &session, line, kind);
                }
            }
        });
    }

    let app_for_wait = app.clone();
    let id_for_wait = id.to_string();
    tauri::async_runtime::spawn(async move {
        let code = tokio::select! {
            status = child.wait() => status.ok().and_then(|s| s.code()),
            _ = session.kill.notified() => {
                let _ = child.kill().await;
                child.wait().await.ok().and_then(|s| s.code())
            }
        };
        let note = match code {
            Some(0) | None => "The server stopped.".to_string(),
            Some(code) => format!("The server stopped unexpectedly (exit code {code})."),
        };
        push_line(&app_for_wait, &id_for_wait, &session, note, "app");
        {
            let mut state = session.session();
            state.status = Status::Stopped;
            state.players.clear();
        }
        *session.stdin.lock().await = None;
        let _ = app_for_wait.emit("server-status", &id_for_wait);
    });
    Ok(())
}

async fn write_line(live: &Live, line: &str) -> Result<()> {
    let mut stdin = live.stdin.lock().await;
    let pipe = stdin
        .as_mut()
        .ok_or_else(|| Error::Other("The server isn't running.".into()))?;
    pipe.write_all(format!("{line}\n").as_bytes()).await?;
    pipe.flush().await?;
    Ok(())
}

/// Types a command into the server's console.
pub async fn command(app: &AppHandle, id: &str, line: &str) -> Result<()> {
    let line = line.trim();
    if line.is_empty() || line.len() > 1000 || line.contains(['\n', '\r']) {
        return Err(Error::Other("That command isn't valid.".into()));
    }
    let live = live(app, id)
        .filter(|live| matches!(live.session().status, Status::Starting | Status::Running))
        .ok_or_else(|| Error::Other("Start the server first.".into()))?;
    push_line(app, id, &live, format!("> {line}"), "cmd");
    write_line(&live, line).await
}

/// Asks the server to save and stop; ends it if it hasn't after a while.
pub async fn stop(app: &AppHandle, id: &str) -> Result<()> {
    let Some(live) = live(app, id) else {
        return Ok(());
    };
    {
        let mut session = live.session();
        if matches!(session.status, Status::Stopped | Status::Stopping) {
            return Ok(());
        }
        session.status = Status::Stopping;
    }
    let _ = app.emit("server-status", id);
    if write_line(&live, "stop").await.is_err() {
        live.kill.notify_one();
        return Ok(());
    }
    let app = app.clone();
    let id = id.to_string();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(STOP_GRACE).await;
        if live.session().status == Status::Stopping {
            push_line(
                &app,
                &id,
                &live,
                "The server didn't stop in time, so it was ended.".into(),
                "app",
            );
            live.kill.notify_one();
        }
    });
    Ok(())
}

/// Stops every server when the app closes, ending any that don't stop soon.
pub async fn stop_all(app: &AppHandle) {
    let ids: Vec<String> = state(app)
        .live
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .iter()
        .filter(|(_, live)| live.session().status != Status::Stopped)
        .map(|(id, _)| id.clone())
        .collect();
    if ids.is_empty() {
        return;
    }
    for id in &ids {
        let _ = stop(app, id).await;
    }
    let deadline = Instant::now() + Duration::from_secs(10);
    while Instant::now() < deadline && ids.iter().any(|id| status_of(app, id) != Status::Stopped) {
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    for id in &ids {
        if let Some(live) = live(app, id) {
            live.kill.notify_one();
        }
    }
    tokio::time::sleep(Duration::from_millis(300)).await;
}

pub fn console(app: &AppHandle, id: &str) -> Vec<LogLine> {
    live(app, id)
        .map(|live| live.session().log.iter().cloned().collect())
        .unwrap_or_default()
}

// --- Settings, files and backups ---------------------------------------------

fn require_stopped(app: &AppHandle, id: &str) -> Result<()> {
    if status_of(app, id) != Status::Stopped {
        return Err(Error::Other("Stop the server first.".into()));
    }
    Ok(())
}

pub fn settings(app: &AppHandle, id: &str) -> Result<Vec<(String, String)>> {
    let server = record(app, id)?;
    Ok(properties::read(&server.path.join(PROPERTIES)))
}

pub fn set_settings(app: &AppHandle, id: &str, changes: Vec<(String, String)>) -> Result<()> {
    let server = record(app, id)?;
    if let Some((_, port)) = changes.iter().find(|(key, _)| key == "server-port")
        && let Ok(port) = port.parse::<u16>()
    {
        for other in load(app)?.servers.iter().filter(|other| other.id != id) {
            let other_port = port_of(&other.path);
            if other_port == port || other_port == port + 1 || other_port + 1 == port {
                return Err(Error::Other(format!(
                    "{} already uses that port.",
                    other.name
                )));
            }
        }
    }
    properties::update(&server.path.join(PROPERTIES), &changes)?;
    if let Some((_, name)) = changes.iter().find(|(key, _)| key == "server-name") {
        let name = name.clone();
        with_file(app, |file| {
            if let Some(stored) = file.servers.iter_mut().find(|s| s.id == id) {
                stored.name = name;
            }
            Ok(())
        })?;
    }
    Ok(())
}

pub fn open_folder(app: &AppHandle, id: &str) -> Result<()> {
    let server = record(app, id)?;
    app.opener()
        .open_path(plain(&server.path), None::<&str>)
        .map_err(|error| Error::Other(error.to_string()))
}

pub fn delete(app: &AppHandle, id: &str) -> Result<()> {
    require_stopped(app, id)?;
    let server = record(app, id)?;
    if server.path.starts_with(servers_dir(app)?) && server.path.exists() {
        std::fs::remove_dir_all(&server.path)?;
    }
    state(app)
        .live
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(id);
    with_file(app, |file| {
        file.servers.retain(|s| s.id != id);
        Ok(())
    })
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Backup {
    pub name: String,
    pub path: String,
    pub size: u64,
    pub created: Option<DateTime<Utc>>,
}

fn level_dir(server: &ServerRecord) -> PathBuf {
    let level = properties::get(&server.path.join(PROPERTIES), "level-name")
        .filter(|name| {
            !name.is_empty() && !name.contains(['/', '\\', ':']) && name != ".." && name != "."
        })
        .unwrap_or_else(|| "Bedrock level".into());
    server.path.join("worlds").join(level)
}

pub fn backups(app: &AppHandle, id: &str) -> Result<Vec<Backup>> {
    let server = record(app, id)?;
    let Ok(entries) = std::fs::read_dir(server.path.join("backups")) else {
        return Ok(Vec::new());
    };
    let mut list: Vec<Backup> = entries
        .filter_map(|e| e.ok())
        .filter(|e| e.path().extension().is_some_and(|ext| ext == "zip"))
        .map(|e| {
            let meta = e.metadata().ok();
            Backup {
                name: e.file_name().to_string_lossy().to_string(),
                path: plain(&e.path()),
                size: meta.as_ref().map(|m| m.len()).unwrap_or(0),
                created: meta
                    .and_then(|m| m.modified().ok())
                    .map(DateTime::<Utc>::from),
            }
        })
        .collect();
    list.sort_by_key(|backup| std::cmp::Reverse(backup.created));
    Ok(list)
}

/// Zips the server's world into its backups folder; the server must be
/// stopped, so the world isn't half written.
pub fn backup(app: &AppHandle, id: &str) -> Result<String> {
    require_stopped(app, id)?;
    let server = record(app, id)?;
    let world = level_dir(&server);
    if !world.is_dir() {
        return Err(Error::Other(
            "The world hasn't been created yet. Start the server once first.".into(),
        ));
    }
    let folder = server.path.join("backups");
    std::fs::create_dir_all(&folder)?;
    let name = format!(
        "{} {}.zip",
        world
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default(),
        Utc::now().format("%Y-%m-%d %H-%M-%S")
    );
    let zip_path = folder.join(&name);
    zip_dir(&world, &zip_path)?;
    Ok(name)
}

/// Puts a backup back in place of the world.
pub fn restore(app: &AppHandle, id: &str, name: &str) -> Result<()> {
    require_stopped(app, id)?;
    if name.contains(['/', '\\', ':']) || !name.ends_with(".zip") {
        return Err(Error::Other(
            "That isn't one of this server's backups.".into(),
        ));
    }
    let server = record(app, id)?;
    let zip_path = server.path.join("backups").join(name);
    if !zip_path.is_file() {
        return Err(Error::Other("That backup isn't there any more.".into()));
    }
    let world = level_dir(&server);
    let staging = world.with_extension("restoring");
    let old = world.with_extension("old");
    let _ = std::fs::remove_dir_all(&staging);
    let _ = std::fs::remove_dir_all(&old);
    let mut archive = zip::ZipArchive::new(std::fs::File::open(&zip_path)?)?;
    std::fs::create_dir_all(&staging)?;
    for index in 0..archive.len() {
        let mut entry = archive.by_index(index)?;
        let Some(relative) = entry.enclosed_name() else {
            continue;
        };
        let path = staging.join(relative);
        if entry.is_dir() {
            std::fs::create_dir_all(&path)?;
        } else {
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            std::io::copy(&mut entry, &mut std::fs::File::create(&path)?)?;
        }
    }
    if world.exists() {
        std::fs::rename(&world, &old)?;
    }
    if let Err(error) = std::fs::rename(&staging, &world) {
        let _ = std::fs::rename(&old, &world);
        return Err(error.into());
    }
    let _ = std::fs::remove_dir_all(&old);
    Ok(())
}

pub fn delete_backup(app: &AppHandle, id: &str, name: &str) -> Result<()> {
    if name.contains(['/', '\\', ':']) || !name.ends_with(".zip") {
        return Err(Error::Other(
            "That isn't one of this server's backups.".into(),
        ));
    }
    let server = record(app, id)?;
    std::fs::remove_file(server.path.join("backups").join(name))?;
    Ok(())
}

fn zip_dir(dir: &Path, zip_path: &Path) -> Result<()> {
    use zip::write::SimpleFileOptions;
    let file = std::fs::File::create(zip_path)?;
    let mut zip = zip::ZipWriter::new(file);
    let options = SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .large_file(true);
    fn add(
        zip: &mut zip::ZipWriter<std::fs::File>,
        path: &Path,
        base: &Path,
        options: SimpleFileOptions,
    ) -> Result<()> {
        for entry in std::fs::read_dir(path)?.filter_map(|e| e.ok()) {
            let entry_path = entry.path();
            let name = entry_path
                .strip_prefix(base)
                .map_err(|_| Error::Other("Unexpected world path".into()))?
                .to_string_lossy()
                .replace('\\', "/");
            if entry.file_type()?.is_dir() {
                zip.add_directory(format!("{name}/"), options)?;
                add(zip, &entry_path, base, options)?;
            } else {
                zip.start_file(name, options)?;
                std::io::copy(&mut std::fs::File::open(&entry_path)?, zip)?;
            }
        }
        Ok(())
    }
    if let Err(error) = add(&mut zip, dir, dir, options) {
        drop(zip);
        let _ = std::fs::remove_file(zip_path);
        return Err(error);
    }
    zip.finish()?;
    Ok(())
}

/// Paths the app may show in Explorer: server folders.
pub fn managed_roots(app: &AppHandle) -> Vec<PathBuf> {
    servers_dir(app).into_iter().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_players_from_the_console() {
        let player = parse_player(
            "[2026-12-09 10:00:00:000 INFO] Player connected: Steve Two, xuid: 2535412345678901",
            "Player connected: ",
        )
        .unwrap();
        assert_eq!(player.name, "Steve Two");
        assert_eq!(player.xuid, "2535412345678901");
        assert!(parse_player("Player connected without a name", "Player connected: ").is_none());
    }

    #[test]
    fn backs_up_a_folder_into_a_zip() {
        let temp = tempfile::tempdir().unwrap();
        let world = temp.path().join("world");
        std::fs::create_dir_all(world.join("db")).unwrap();
        std::fs::write(world.join("db/CURRENT"), "x").unwrap();
        std::fs::write(world.join("levelname.txt"), "My world").unwrap();
        let zip_path = temp.path().join("b.zip");
        zip_dir(&world, &zip_path).unwrap();
        let archive = zip::ZipArchive::new(std::fs::File::open(zip_path).unwrap()).unwrap();
        let names: Vec<String> = archive
            .file_names()
            .filter_map(|n| n.ok().map(|n| n.to_string()))
            .collect();
        assert!(names.contains(&"db/CURRENT".to_string()));
        assert!(names.contains(&"levelname.txt".to_string()));
    }

    #[test]
    fn makes_safe_folder_names() {
        assert_eq!(folder_name("My: World"), "My_ World");
        assert_eq!(folder_name("  "), "world");
        assert_eq!(name_for_props("A;B"), "AB");
    }
}
