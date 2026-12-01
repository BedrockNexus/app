//! Installs and switches between Minecraft Bedrock versions.
//!
//! Versions are Microsoft's GDK packages, copied into the app's versions
//! folder (see job.rs) and started from there. The game hands over to a
//! registered package of its edition if there is one, so playing a version
//! first keeps a copy of the Store install and unregisters it. Nothing else
//! is registered, so no Developer Mode is needed. A version can keep its own
//! worlds (data.rs).

pub mod catalog;
pub mod data;
pub mod job;
pub mod system;

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use chrono::{DateTime, Utc};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_opener::OpenerExt;
use tokio::io::AsyncWriteExt;

use crate::error::{Error, Result};
use catalog::{AvailableVersion, CatalogCache, Edition, PackageVersion};
use data::{MAIN, Swap};

const STORE_PREFIX: &str = "store-";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledVersion {
    pub id: String,
    pub edition: Edition,
    pub version: String,
    pub package_version: String,
    pub path: PathBuf,
    /// Plays with its own worlds and packs instead of the main ones.
    pub own_data: bool,
    /// A copy of what the Microsoft Store had installed.
    pub from_store: bool,
    pub size: u64,
    pub installed_at: DateTime<Utc>,
    pub last_played_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct VersionsFile {
    installed: Vec<InstalledVersion>,
    default_id: Option<String>,
    /// The data set in the game's folder, per edition; missing means main.
    active: BTreeMap<Edition, String>,
    swap: Option<Swap>,
    /// Editions seen installed from the Store: Windows has the license.
    owned: Vec<Edition>,
}

#[derive(Default)]
pub struct VersionsState {
    lock: Mutex<()>,
    catalog: CatalogCache,
    installs: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

fn data_dir(app: &AppHandle) -> Result<PathBuf> {
    Ok(app.path().app_data_dir()?)
}

pub fn versions_dir(app: &AppHandle) -> Result<PathBuf> {
    Ok(app.path().app_local_data_dir()?.join("versions"))
}

fn profiles_dir(app: &AppHandle) -> Result<PathBuf> {
    // Beside %APPDATA%\Minecraft Bedrock, so swaps are renames on one drive.
    Ok(data_dir(app)?.join("profiles"))
}

impl VersionsFile {
    fn path(app: &AppHandle) -> Result<PathBuf> {
        Ok(data_dir(app)?.join("versions.json"))
    }

    fn load(app: &AppHandle) -> Result<Self> {
        Ok(std::fs::read(Self::path(app)?)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default())
    }

    fn save(&self, app: &AppHandle) -> Result<()> {
        let path = Self::path(app)?;
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let temp = path.with_extension("json.tmp");
        std::fs::write(
            &temp,
            serde_json::to_vec_pretty(self).map_err(|e| Error::Other(e.to_string()))?,
        )?;
        std::fs::rename(temp, path)?;
        Ok(())
    }

    fn active(&self, edition: Edition) -> &str {
        self.active
            .get(&edition)
            .map(String::as_str)
            .unwrap_or(MAIN)
    }

    fn find(&self, id: &str) -> Option<&InstalledVersion> {
        self.installed.iter().find(|version| version.id == id)
    }

    fn find_mut(&mut self, id: &str) -> Option<&mut InstalledVersion> {
        self.installed.iter_mut().find(|version| version.id == id)
    }

    fn note_owned(&mut self, edition: Edition) -> bool {
        if self.owned.contains(&edition) {
            return false;
        }
        self.owned.push(edition);
        true
    }
}

fn with_file<T>(app: &AppHandle, change: impl FnOnce(&mut VersionsFile) -> Result<T>) -> Result<T> {
    let state = app.state::<VersionsState>();
    let _guard = state.lock.lock().unwrap_or_else(|e| e.into_inner());
    let mut file = VersionsFile::load(app)?;
    let result = change(&mut file)?;
    file.save(app)?;
    Ok(result)
}

fn read_file(app: &AppHandle) -> Result<VersionsFile> {
    let state = app.state::<VersionsState>();
    let _guard = state.lock.lock().unwrap_or_else(|e| e.into_inner());
    VersionsFile::load(app)
}

// --- What the app shows -------------------------------------------------------

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionInfo {
    pub id: String,
    pub edition: Edition,
    pub version: String,
    pub package_version: String,
    /// `store`: the Microsoft Store's own install, which this app doesn't manage.
    pub source: &'static str,
    pub from_store: bool,
    pub own_data: bool,
    pub registered: bool,
    pub is_default: bool,
    pub worlds: usize,
    pub packs: usize,
    pub size: u64,
    pub installed_at: Option<DateTime<Utc>>,
    pub last_played_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditionInfo {
    pub edition: Edition,
    /// Windows has this PC's license for it, so versions can be installed.
    pub owned: bool,
    pub store_installed: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    pub editions: Vec<EditionInfo>,
    pub versions: Vec<VersionInfo>,
    pub default_id: Option<String>,
    pub versions_dir: String,
    pub running: Option<RunningInfo>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunningInfo {
    pub edition: Edition,
    pub version: String,
}

fn count_packs(set_root: &Path) -> usize {
    let com_mojang = data::shared_com_mojang(set_root);
    ["behavior_packs", "resource_packs"]
        .iter()
        .filter_map(|dir| std::fs::read_dir(com_mojang.join(dir)).ok())
        .map(|entries| {
            entries
                .filter_map(|e| e.ok())
                .filter(|e| e.path().is_dir())
                .count()
        })
        .sum()
}

/// The version running now: the Store install by its package, or one of
/// the app's versions by the folder its exe runs from.
pub fn running_game(app: &AppHandle) -> Option<RunningInfo> {
    let games = system::running_games();
    if let Some(game) = games.iter().find_map(|game| game.package) {
        return Some(RunningInfo {
            edition: game.edition,
            version: game.version.display(game.edition),
        });
    }
    let file = read_file(app).ok()?;
    games.iter().find_map(|game| {
        let folder = game.path.as_deref()?.parent()?.canonicalize().ok()?;
        file.installed
            .iter()
            .find(|version| version.path.canonicalize().ok().as_deref() == Some(folder.as_path()))
            .map(|version| RunningInfo {
                edition: version.edition,
                version: version.version.clone(),
            })
    })
}

pub fn overview(app: &AppHandle) -> Result<Overview> {
    let profiles = profiles_dir(app)?;
    let mut changed = false;
    let mut file = read_file(app)?;
    let mut versions = Vec::new();
    let mut editions = Vec::new();

    for edition in Edition::ALL {
        let registered = system::registered(edition).unwrap_or_default();
        let store = registered.iter().find(|package| package.from_store);
        if store.is_some() {
            changed |= file.note_owned(edition);
        }
        editions.push(EditionInfo {
            edition,
            owned: file.owned.contains(&edition),
            store_installed: store.is_some(),
        });
        let active = file.active(edition).to_string();
        if let Some(store) = store {
            let root = data::location(&profiles, edition, MAIN, &active).ok();
            versions.push(VersionInfo {
                id: format!("{STORE_PREFIX}{}", edition.as_str()),
                edition,
                version: store.version.display(edition),
                package_version: store.version.to_string(),
                source: "store",
                from_store: true,
                own_data: false,
                registered: true,
                is_default: false,
                worlds: root.as_deref().map(data::count_worlds).unwrap_or(0),
                packs: root.as_deref().map(count_packs).unwrap_or(0),
                size: 0,
                installed_at: None,
                last_played_at: None,
            });
        }
        for version in file.installed.iter().filter(|v| v.edition == edition) {
            let set = if version.own_data {
                version.id.as_str()
            } else {
                MAIN
            };
            let root = data::location(&profiles, edition, set, &active).ok();
            let is_registered = registered.iter().any(|package| {
                package.development_mode
                    && package
                        .path
                        .as_deref()
                        .zip(version.path.canonicalize().ok().as_deref())
                        .is_some_and(|(a, b)| a == b)
            });
            versions.push(VersionInfo {
                id: version.id.clone(),
                edition,
                version: version.version.clone(),
                package_version: version.package_version.clone(),
                source: "app",
                from_store: version.from_store,
                own_data: version.own_data,
                registered: is_registered,
                is_default: false,
                worlds: root.as_deref().map(data::count_worlds).unwrap_or(0),
                packs: root.as_deref().map(count_packs).unwrap_or(0),
                size: version.size,
                installed_at: Some(version.installed_at),
                last_played_at: version.last_played_at,
            });
        }
    }
    if changed {
        with_file(app, |stored| {
            stored.owned = file.owned.clone();
            Ok(())
        })?;
    }

    versions.sort_by(|a, b| {
        (a.edition, PackageVersion::parse(&b.package_version))
            .cmp(&(b.edition, PackageVersion::parse(&a.package_version)))
    });
    let default_id = file
        .default_id
        .clone()
        .filter(|id| versions.iter().any(|v| &v.id == id))
        .or_else(|| {
            versions
                .iter()
                .find(|v| v.edition == Edition::Release)
                .or(versions.first())
                .map(|v| v.id.clone())
        });
    for version in &mut versions {
        version.is_default = Some(&version.id) == default_id.as_ref();
    }
    file.default_id = default_id.clone();

    Ok(Overview {
        editions,
        versions,
        default_id,
        versions_dir: system::plain(&versions_dir(app)?),
        running: running_game(app),
    })
}

pub async fn available(app: &AppHandle, refresh: bool) -> Result<Vec<AvailableVersion>> {
    catalog::list(&app.state::<VersionsState>().catalog, refresh).await
}

// --- Installing ---------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress<'a> {
    id: &'a str,
    stage: &'a str,
    received: u64,
    total: Option<u64>,
    detail: Option<String>,
}

fn emit(
    app: &AppHandle,
    id: &str,
    stage: &str,
    received: u64,
    total: Option<u64>,
    detail: Option<String>,
) {
    let _ = app.emit(
        "version-progress",
        Progress {
            id,
            stage,
            received,
            total,
            detail,
        },
    );
}

fn require_owned(app: &AppHandle, edition: Edition) -> Result<()> {
    let mut file = read_file(app)?;
    let store = system::registered(edition)?
        .iter()
        .any(|package| package.from_store);
    if store && file.note_owned(edition) {
        with_file(app, |stored| {
            stored.owned = file.owned.clone();
            Ok(())
        })?;
    }
    if file.owned.contains(&edition) {
        return Ok(());
    }
    Err(Error::Other(match edition {
        Edition::Release => "Install Minecraft from the Microsoft Store or Xbox app once first, so Windows has your license.".into(),
        Edition::Preview => "Install Minecraft Preview from the Microsoft Store or Xbox app once first, so Windows has your license.".into(),
    }))
}

/// Downloads a package, picking up a part-finished download where it stopped.
async fn download(
    urls: &[String],
    to: &Path,
    cancel: &AtomicBool,
    mut progress: impl FnMut(u64, Option<u64>),
) -> Result<()> {
    let part = to.with_extension("msixvc.part");
    if let Some(parent) = part.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }
    let mut last_error = None;
    for url in urls {
        let have = tokio::fs::metadata(&part)
            .await
            .map(|m| m.len())
            .unwrap_or(0);
        let mut request = reqwest::Client::new()
            .get(url)
            .timeout(Duration::from_secs(60 * 60 * 3));
        if have > 0 {
            request = request.header(reqwest::header::RANGE, format!("bytes={have}-"));
        }
        let response = match request.send().await.and_then(|r| r.error_for_status()) {
            Ok(response) => response,
            Err(error) => {
                last_error = Some(Error::from(error));
                continue;
            }
        };
        let resumed = response.status() == reqwest::StatusCode::PARTIAL_CONTENT;
        let mut received = if resumed { have } else { 0 };
        let total = response.content_length().map(|length| length + received);
        let mut file = if resumed {
            tokio::fs::OpenOptions::new()
                .append(true)
                .open(&part)
                .await?
        } else {
            tokio::fs::File::create(&part).await?
        };
        let mut stream = response.bytes_stream();
        let mut last_emit = std::time::Instant::now();
        let mut failed = None;
        while let Some(chunk) = stream.next().await {
            if cancel.load(Ordering::Relaxed) {
                drop(file);
                let _ = tokio::fs::remove_file(&part).await;
                return Err(Error::Other("Cancelled.".into()));
            }
            match chunk {
                Ok(bytes) => {
                    file.write_all(&bytes).await?;
                    received += bytes.len() as u64;
                    if last_emit.elapsed() > Duration::from_millis(250) {
                        progress(received, total);
                        last_emit = std::time::Instant::now();
                    }
                }
                Err(error) => {
                    failed = Some(Error::from(error));
                    break;
                }
            }
        }
        file.flush().await?;
        drop(file);
        if let Some(error) = failed {
            last_error = Some(error);
            continue;
        }
        if total.is_some_and(|total| total != received) {
            last_error = Some(Error::Download("the download ended early".into()));
            continue;
        }
        tokio::fs::rename(&part, to).await?;
        return Ok(());
    }
    Err(last_error.unwrap_or_else(|| Error::Download("no download link".into())))
}

/// Runs job.rs as administrator, passing its progress on as events.
async fn run_job(app: &AppHandle, id: &str, job: job::Job) -> Result<job::JobResult> {
    let job_file = job.progress.with_extension("job.json");
    std::fs::write(
        &job_file,
        serde_json::to_vec(&job).map_err(|e| Error::Other(e.to_string()))?,
    )?;
    let args = format!("--versions-job \"{}\"", system::plain(&job_file));
    let running = tauri::async_runtime::spawn_blocking(move || system::run_elevated(&args));
    tokio::pin!(running);
    let mut last = String::new();
    let code = loop {
        tokio::select! {
            code = &mut running => break code.map_err(|e| Error::Other(e.to_string()))??,
            () = tokio::time::sleep(Duration::from_millis(500)) => {
                let text = std::fs::read_to_string(&job.progress).unwrap_or_default();
                if text != last {
                    emit(app, id, "installing", 0, None, Some(text.clone()));
                    last = text;
                }
            }
        }
    };
    let result: job::JobResult = std::fs::read(&job.result)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_else(|| job::JobResult {
            error: Some(format!("The installer stopped unexpectedly (code {code}).")),
            ..Default::default()
        });
    for path in [&job_file, &job.progress, &job.result] {
        let _ = std::fs::remove_file(path);
    }
    match &result.error {
        Some(error) => Err(Error::Other(error.clone())),
        None => Ok(result),
    }
}

fn job_paths(app: &AppHandle, id: &str) -> Result<(PathBuf, PathBuf)> {
    let dir = app.path().app_cache_dir()?.join("version-jobs");
    std::fs::create_dir_all(&dir)?;
    Ok((
        dir.join(format!("{id}.progress.txt")),
        dir.join(format!("{id}.result.json")),
    ))
}

fn record_kept_copy(file: &mut VersionsFile, edition: Edition, kept: &job::KeptCopy) {
    let Some(version) = PackageVersion::parse(&kept.package_version) else {
        return;
    };
    let id = version.id(edition);
    file.installed.retain(|v| v.id != id);
    file.installed.push(InstalledVersion {
        id: id.clone(),
        edition,
        version: version.display(edition),
        package_version: kept.package_version.clone(),
        path: kept.path.clone(),
        own_data: false,
        from_store: true,
        size: kept.size,
        installed_at: Utc::now(),
        last_played_at: None,
    });
    // It replaces the Store install, which was the default if anything was.
    let store_id = format!("{STORE_PREFIX}{}", edition.as_str());
    if file.default_id.as_deref() == Some(store_id.as_str()) {
        file.default_id = Some(id);
    }
}

pub async fn install(app: AppHandle, id: String) -> Result<InstalledVersion> {
    let entry = available(&app, false)
        .await?
        .into_iter()
        .find(|entry| entry.id == id)
        .ok_or_else(|| Error::Other("That version isn't in the list any more.".into()))?;
    require_owned(&app, entry.edition)?;
    if read_file(&app)?.find(&id).is_some() {
        return Err(Error::Other("That version is already installed.".into()));
    }

    let cancel = Arc::new(AtomicBool::new(false));
    {
        let state = app.state::<VersionsState>();
        let mut installs = state.installs.lock().unwrap_or_else(|e| e.into_inner());
        if !installs.is_empty() {
            return Err(Error::Other(
                "Another version is installing. Wait for it to finish.".into(),
            ));
        }
        installs.insert(id.clone(), cancel.clone());
    }
    let result = install_inner(&app, &entry, &cancel).await;
    app.state::<VersionsState>()
        .installs
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&id);
    match &result {
        Ok(_) => emit(&app, &id, "done", 0, None, None),
        Err(error) => emit(&app, &id, "error", 0, None, Some(error.to_string())),
    }
    result
}

async fn install_inner(
    app: &AppHandle,
    entry: &AvailableVersion,
    cancel: &AtomicBool,
) -> Result<InstalledVersion> {
    let versions = versions_dir(app)?;
    let destination = versions.join(&entry.id);
    let store_same = system::registered(entry.edition)?
        .iter()
        .any(|package| package.from_store && package.version.id(entry.edition) == entry.id);

    let msixvc = versions
        .join(".downloads")
        .join(format!("{}.msixvc", entry.id));
    if !store_same && !msixvc.is_file() {
        emit(app, &entry.id, "downloading", 0, None, None);
        download(&entry.urls, &msixvc, cancel, |received, total| {
            emit(app, &entry.id, "downloading", received, total, None)
        })
        .await?;
    }

    emit(
        app,
        &entry.id,
        "installing",
        0,
        None,
        Some("Waiting for permission".into()),
    );
    let (progress, result_path) = job_paths(app, &entry.id)?;
    let result = run_job(
        app,
        &entry.id,
        job::Job {
            edition: entry.edition,
            msixvc: (!store_same).then(|| msixvc.clone()),
            destination: (!store_same).then(|| destination.clone()),
            versions_dir: versions.clone(),
            progress,
            result: result_path,
        },
    )
    .await?;
    let _ = std::fs::remove_file(&msixvc);

    with_file(app, |file| {
        if let Some(kept) = &result.kept_store_copy {
            record_kept_copy(file, entry.edition, kept);
        }
        if !store_same {
            file.installed.retain(|v| v.id != entry.id);
            file.installed.push(InstalledVersion {
                id: entry.id.clone(),
                edition: entry.edition,
                version: entry.version.clone(),
                package_version: entry.package_version.clone(),
                path: destination.clone(),
                // Older and newer versions can damage each other's worlds.
                own_data: true,
                from_store: false,
                size: result.size,
                installed_at: Utc::now(),
                last_played_at: None,
            });
        }
        file.find(&entry.id)
            .cloned()
            .ok_or_else(|| Error::Other("The version wasn't recorded.".into()))
    })
}

pub fn cancel_install(app: &AppHandle, id: &str) {
    if let Some(flag) = app
        .state::<VersionsState>()
        .installs
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(id)
    {
        flag.store(true, Ordering::Relaxed);
    }
}

pub fn installing(app: &AppHandle) -> Vec<String> {
    app.state::<VersionsState>()
        .installs
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .keys()
        .cloned()
        .collect()
}

// --- Playing ------------------------------------------------------------------

fn edition_of(id: &str) -> Option<Edition> {
    if let Some(name) = id.strip_prefix(STORE_PREFIX) {
        return Edition::ALL.into_iter().find(|e| e.as_str() == name);
    }
    let (edition, _) = id.split_once('-')?;
    Edition::ALL.into_iter().find(|e| e.as_str() == edition)
}

/// Puts a data set in the game's folder, writing the swap down first.
fn activate_data(app: &AppHandle, edition: Edition, set: &str) -> Result<()> {
    let profiles = profiles_dir(app)?;
    let current = read_file(app)?.active(edition).to_string();
    if current == set {
        return Ok(());
    }
    let swap = Swap {
        edition,
        from: current,
        to: set.to_string(),
    };
    with_file(app, |file| {
        file.swap = Some(swap.clone());
        Ok(())
    })?;
    let outcome = data::swap(&profiles, &swap);
    with_file(app, |file| {
        file.swap = None;
        if outcome.is_ok() {
            file.active.insert(edition, swap.to.clone());
        }
        Ok(())
    })?;
    outcome
}

/// Gets a version ready to run: its worlds in place and it registered.
/// How to start a prepared version.
pub enum Start {
    /// The Store install, through its registered package.
    Store(Edition),
    /// One of the app's versions, from its folder.
    Folder(PathBuf),
}

pub async fn prepare(app: &AppHandle, id: &str) -> Result<Start> {
    let edition = edition_of(id).ok_or_else(|| Error::Other("Unknown version.".into()))?;
    if system::game_running() {
        return Err(Error::Other(
            "Minecraft is already running. Close it to switch versions.".into(),
        ));
    }

    if id.starts_with(STORE_PREFIX) {
        if !system::registered(edition)?.iter().any(|p| p.from_store) {
            return Err(Error::Other(
                "The Microsoft Store version isn't installed any more.".into(),
            ));
        }
        activate_data(app, edition, MAIN)?;
        return Ok(Start::Store(edition));
    }

    let version = read_file(app)?
        .find(id)
        .cloned()
        .ok_or_else(|| Error::Other("That version isn't installed.".into()))?;
    if !version.path.join("Minecraft.Windows.exe").is_file() {
        return Err(Error::Other(
            "This version's files are missing. Uninstall it and install it again.".into(),
        ));
    }
    let mut registered = system::registered(edition)?;

    // The Store's copy would be lost when another version is registered.
    if registered.iter().any(|p| p.from_store) {
        let (progress, result_path) = job_paths(app, id)?;
        emit(
            app,
            id,
            "installing",
            0,
            None,
            Some("Keeping a copy of your Microsoft Store version".into()),
        );
        let result = run_job(
            app,
            id,
            job::Job {
                edition,
                msixvc: None,
                destination: None,
                versions_dir: versions_dir(app)?,
                progress,
                result: result_path,
            },
        )
        .await;
        emit(app, id, "done", 0, None, None);
        let result = result?;
        with_file(app, |file| {
            if let Some(kept) = &result.kept_store_copy {
                record_kept_copy(file, edition, kept);
            }
            Ok(())
        })?;
        registered = system::registered(edition)?;
    }

    // A version runs from its own folder only while nothing else of the
    // edition is registered; otherwise the game hands over to that package.
    for package in &registered {
        system::remove(package, false)?;
    }

    activate_data(
        app,
        edition,
        if version.own_data { &version.id } else { MAIN },
    )?;
    with_file(app, |file| {
        if let Some(stored) = file.find_mut(id) {
            stored.last_played_at = Some(Utc::now());
        }
        Ok(())
    })?;
    Ok(Start::Folder(version.path))
}

/// Starts a version, optionally opening a `minecraft://` link in it.
pub async fn launch(app: &AppHandle, id: &str, link: Option<String>) -> Result<()> {
    match prepare(app, id).await? {
        Start::Store(edition) => match link {
            Some(link) => app
                .opener()
                .open_url(link, None::<&str>)
                .map_err(|error| Error::Other(error.to_string()))?,
            None => {
                std::process::Command::new("explorer.exe")
                    .arg(format!("shell:AppsFolder\\{}!Game", edition.family()))
                    .spawn()?;
            }
        },
        Start::Folder(folder) => {
            // The game reads a link given on its command line, as Windows
            // passes it when a minecraft:// link opens the game.
            let mut game = std::process::Command::new(folder.join("Minecraft.Windows.exe"));
            game.current_dir(&folder);
            if let Some(link) = link {
                game.arg(link);
            }
            game.spawn()?;
        }
    }
    Ok(())
}

/// Puts the main worlds back once the game has closed, so Minecraft opened
/// from the Start menu always finds them.
pub fn restore_main(app: &AppHandle) {
    let Ok(profiles) = profiles_dir(app) else {
        return;
    };
    if let Ok(Some(swap)) = read_file(app).map(|file| file.swap) {
        let active = data::recover(&profiles, &swap);
        let _ = with_file(app, |file| {
            file.swap = None;
            file.active.insert(swap.edition, active);
            Ok(())
        });
    }
    if system::game_running() {
        return;
    }
    for edition in Edition::ALL {
        let _ = activate_data(app, edition, MAIN);
    }
}

// --- Managing ----------------------------------------------------------------

pub fn set_default(app: &AppHandle, id: &str) -> Result<()> {
    with_file(app, |file| {
        file.default_id = Some(id.to_string());
        Ok(())
    })
}

pub fn set_own_data(app: &AppHandle, id: &str, own: bool) -> Result<()> {
    if system::game_running() {
        return Err(Error::Other("Close Minecraft first.".into()));
    }
    restore_main(app);
    with_file(app, |file| {
        let version = file
            .find_mut(id)
            .ok_or_else(|| Error::Other("That version isn't installed.".into()))?;
        version.own_data = own;
        Ok(())
    })
}

/// Where a version's worlds and packs are right now.
pub fn data_root(app: &AppHandle, id: &str) -> Result<(Edition, PathBuf)> {
    let edition = edition_of(id).ok_or_else(|| Error::Other("Unknown version.".into()))?;
    let file = read_file(app)?;
    let set = if id.starts_with(STORE_PREFIX) {
        MAIN.to_string()
    } else {
        let version = file
            .find(id)
            .ok_or_else(|| Error::Other("That version isn't installed.".into()))?;
        if version.own_data {
            version.id.clone()
        } else {
            MAIN.to_string()
        }
    };
    Ok((
        edition,
        data::location(&profiles_dir(app)?, edition, &set, file.active(edition))?,
    ))
}

/// The com.mojang folder packs install into, for a version (or the default
/// location when none is given).
pub fn com_mojang(app: &AppHandle, id: Option<&str>) -> Result<PathBuf> {
    match id {
        None => crate::minecraft::primary(),
        Some(id) => Ok(data::shared_com_mojang(&data_root(app, id)?.1)),
    }
}

pub fn copy_worlds(app: &AppHandle, from: &str, to: &str) -> Result<usize> {
    if system::game_running() {
        return Err(Error::Other("Close Minecraft first.".into()));
    }
    let (_, from_root) = data_root(app, from)?;
    let (_, to_root) = data_root(app, to)?;
    if from_root == to_root {
        return Err(Error::Other(
            "Those versions already share their worlds.".into(),
        ));
    }
    data::copy_worlds(&from_root, &to_root)
}

pub fn backup_worlds(app: &AppHandle, id: &str) -> Result<String> {
    let (edition, root) = data_root(app, id)?;
    let file = read_file(app)?;
    let name = file
        .find(id)
        .map(|v| v.version.clone())
        .unwrap_or_else(|| "store".into());
    let folder = app.path().document_dir()?.join("BedrockNexus backups");
    let zip = folder.join(format!(
        "{} {} worlds {}.zip",
        if edition == Edition::Preview {
            "Preview"
        } else {
            "Release"
        },
        name,
        Utc::now().format("%Y-%m-%d %H-%M")
    ));
    data::backup_worlds(&root, &zip)?;
    Ok(system::plain(&zip))
}

pub fn open_data(app: &AppHandle, id: &str) -> Result<()> {
    let (_, root) = data_root(app, id)?;
    std::fs::create_dir_all(&root)?;
    app.opener()
        .open_path(system::plain(&root), None::<&str>)
        .map_err(|error| Error::Other(error.to_string()))
}

pub fn open_versions_folder(app: &AppHandle) -> Result<()> {
    let dir = versions_dir(app)?;
    std::fs::create_dir_all(&dir)?;
    app.opener()
        .open_path(system::plain(&dir), None::<&str>)
        .map_err(|error| Error::Other(error.to_string()))
}

pub fn uninstall(app: &AppHandle, id: &str, delete_worlds: bool) -> Result<()> {
    if system::game_running() {
        return Err(Error::Other("Close Minecraft first.".into()));
    }
    restore_main(app);
    let version = read_file(app)?
        .find(id)
        .cloned()
        .ok_or_else(|| Error::Other("That version isn't installed.".into()))?;
    if let Ok(target) = version.path.canonicalize() {
        for package in system::registered(version.edition)? {
            if package.development_mode && package.path.as_deref() == Some(target.as_path()) {
                system::remove(&package, false)?;
            }
        }
    }
    if version.path.starts_with(versions_dir(app)?) && version.path.exists() {
        std::fs::remove_dir_all(&version.path)?;
    }
    if delete_worlds && version.own_data {
        let parked = data::parked(&profiles_dir(app)?, version.edition, &version.id);
        if parked.exists() {
            std::fs::remove_dir_all(parked)?;
        }
    }
    with_file(app, |file| {
        file.installed.retain(|v| v.id != id);
        if file.default_id.as_deref() == Some(id) {
            file.default_id = None;
        }
        Ok(())
    })
}

/// Paths the app may show in Explorer: version folders and parked worlds.
pub fn managed_roots(app: &AppHandle) -> Vec<PathBuf> {
    [versions_dir(app), profiles_dir(app)]
        .into_iter()
        .filter_map(|dir| dir.ok())
        .collect()
}

/// Downloads Release 1.26.60 into the app's real downloads folder, so a later
/// install reuses it. First fetches 50 MB on its own to check resuming.
/// Run with `cargo test download_probe -- --ignored --nocapture`.
#[cfg(test)]
#[tokio::test(flavor = "multi_thread")]
#[ignore = "downloads about 2 GB"]
async fn download_probe() {
    let cache = CatalogCache::default();
    let entry = catalog::list(&cache, true)
        .await
        .unwrap()
        .into_iter()
        .find(|entry| entry.edition == Edition::Release && entry.version == "1.26.60")
        .expect("1.26.60 is listed");
    let id = entry.id.clone();
    println!("{id}");
    let local = PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap());
    let to = local
        .join("com.bedrocknexus.app")
        .join("versions")
        .join(".downloads")
        .join(format!("{id}.msixvc"));
    let part = to.with_extension("msixvc.part");
    std::fs::create_dir_all(to.parent().unwrap()).unwrap();
    let _ = std::fs::remove_file(&to);

    // A part-finished download, as if the connection dropped.
    let head = reqwest::Client::new()
        .get(&entry.urls[0])
        .header(reqwest::header::RANGE, "bytes=0-52428799")
        .send()
        .await
        .unwrap();
    assert_eq!(head.status(), reqwest::StatusCode::PARTIAL_CONTENT);
    std::fs::write(&part, head.bytes().await.unwrap()).unwrap();
    println!(
        "part-finished: {} bytes",
        std::fs::metadata(&part).unwrap().len()
    );

    let started = std::time::Instant::now();
    let mut first = None;
    let mut last_print = std::time::Instant::now();
    download(
        &entry.urls,
        &to,
        &AtomicBool::new(false),
        |received, total| {
            first.get_or_insert(received);
            if last_print.elapsed() > Duration::from_secs(15) {
                println!("{received} of {total:?}");
                last_print = std::time::Instant::now();
            }
        },
    )
    .await
    .unwrap();
    let size = std::fs::metadata(&to).unwrap().len();
    println!(
        "done: {size} bytes in {:?}; first progress at {first:?} (resumed if over 50 MB)",
        started.elapsed()
    );
    assert!(
        first.unwrap_or(0) >= 52_428_800,
        "resumed from the part file"
    );
    assert!(!part.exists());
}
