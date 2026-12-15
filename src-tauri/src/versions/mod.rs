//! Installs and switches between Minecraft Bedrock versions.
//!
//! Versions are Microsoft's GDK packages, copied into the app's versions
//! folder (see job.rs) and started from there. The game hands over to a
//! registered package of its edition if there is one, so playing a version
//! first keeps a copy of the Store install and unregisters it. Nothing else
//! is registered, so no Developer Mode is needed. A version can keep its own
//! worlds (data.rs).

pub mod catalog;
pub mod crash;
pub mod data;
pub mod import;
pub mod job;
pub mod modded;
pub mod share;
pub mod system;
pub mod worlds;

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
/// Modded versions (see modded.rs): `modded-19a2b3c4d5e`.
pub const MODDED_PREFIX: &str = "modded-";
/// Joins a version id and a setup id: `release-1.26.6501.0:19a2b3c4d5e`.
const SETUP_SEP: char = ':';

/// A version with more than its main worlds: its own worlds, packs and
/// options, kept in a data set beside the version's main one.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Setup {
    pub id: String,
    pub name: String,
    pub created_at: DateTime<Utc>,
    pub last_played_at: Option<DateTime<Utc>>,
}

/// Splits `version:setup` into its parts; a plain version id is its Main setup.
fn split_ref(id: &str) -> (&str, Option<&str>) {
    match id.split_once(SETUP_SEP) {
        Some((base, setup)) => (base, Some(setup)),
        None => (id, None),
    }
}

fn setup_set(base: &str, setup: &str) -> String {
    format!("{base}__{setup}")
}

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
    /// Stays on this version: no update is offered for it.
    #[serde(default)]
    pub keep_version: bool,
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
    /// Extra setups per version id (the Store's too), besides Main.
    #[serde(default)]
    setups: BTreeMap<String, Vec<Setup>>,
    /// Download game updates in the background, ready to install.
    #[serde(default)]
    auto_download: bool,
    #[serde(default)]
    modded: Vec<modded::ModdedVersion>,
}

#[derive(Default)]
pub struct VersionsState {
    lock: Mutex<()>,
    catalog: CatalogCache,
    loaders: crate::modded::levi::LoaderCache,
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
        let mut file: Self = std::fs::read(Self::path(app)?)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        modded::refresh_names(&mut file.modded);
        Ok(file)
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

    fn setup(&self, base: &str, setup: &str) -> Option<&Setup> {
        self.setups.get(base)?.iter().find(|item| item.id == setup)
    }

    fn modded(&self, id: &str) -> Result<&modded::ModdedVersion> {
        self.modded
            .iter()
            .find(|version| version.id == id)
            .ok_or_else(|| Error::Other("That modded version doesn't exist any more.".into()))
    }

    fn modded_mut(&mut self, id: &str) -> Result<&mut modded::ModdedVersion> {
        self.modded
            .iter_mut()
            .find(|version| version.id == id)
            .ok_or_else(|| Error::Other("That modded version doesn't exist any more.".into()))
    }

    /// The data set a version or setup plays with.
    fn data_set(&self, id: &str) -> Result<String> {
        let (base, setup) = split_ref(id);
        if let Some(setup) = setup {
            self.setup(base, setup)
                .ok_or_else(|| Error::Other("That setup doesn't exist any more.".into()))?;
            return Ok(setup_set(base, setup));
        }
        if base.starts_with(STORE_PREFIX) {
            return Ok(MAIN.to_string());
        }
        let version = self
            .find(base)
            .ok_or_else(|| Error::Other("That version isn't installed.".into()))?;
        Ok(if version.own_data {
            version.id.clone()
        } else {
            MAIN.to_string()
        })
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
    /// The version id, or `version:setup` for a setup other than Main.
    pub id: String,
    /// The version id alone.
    pub base_id: String,
    /// Set for setups other than Main.
    pub setup_id: Option<String>,
    pub setup_name: Option<String>,
    pub edition: Edition,
    pub version: String,
    pub package_version: String,
    /// `store`: the Microsoft Store's own install, which this app doesn't manage.
    pub source: &'static str,
    pub from_store: bool,
    pub own_data: bool,
    /// Stays on this version: no update is offered for it.
    pub keep_version: bool,
    pub registered: bool,
    pub is_default: bool,
    pub worlds: usize,
    pub packs: usize,
    pub size: u64,
    pub installed_at: Option<DateTime<Utc>>,
    pub last_played_at: Option<DateTime<Utc>>,
    /// Set for modded versions.
    pub modded: Option<modded::ModdedInfo>,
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
    pub auto_download: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunningInfo {
    pub edition: Edition,
    pub version: String,
    /// The app's version it runs from; None for the Store install.
    pub id: Option<String>,
    /// LeviLamina's version, in a modded version.
    pub loader_version: Option<String>,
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
            id: None,
            loader_version: None,
        });
    }
    let file = read_file(app).ok()?;
    games.iter().find_map(|game| {
        let folder = game.path.as_deref()?.parent()?.canonicalize().ok()?;
        let here = |path: &Path| path.canonicalize().ok().as_deref() == Some(folder.as_path());
        file.installed
            .iter()
            .find(|version| here(&version.path))
            .map(|version| RunningInfo {
                edition: version.edition,
                version: version.version.clone(),
                id: Some(version.id.clone()),
                loader_version: None,
            })
            .or_else(|| {
                file.modded
                    .iter()
                    .find(|version| here(&version.path))
                    .map(|version| RunningInfo {
                        edition: Edition::Release,
                        version: version.version.clone(),
                        id: Some(version.id.clone()),
                        loader_version: Some(version.loader_version.clone()),
                    })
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
            let id = format!("{STORE_PREFIX}{}", edition.as_str());
            versions.push(VersionInfo {
                id: id.clone(),
                base_id: id.clone(),
                setup_id: None,
                setup_name: None,
                edition,
                version: store.version.display(edition),
                package_version: store.version.to_string(),
                source: "store",
                from_store: true,
                own_data: false,
                keep_version: false,
                registered: true,
                is_default: false,
                worlds: root.as_deref().map(data::count_worlds).unwrap_or(0),
                packs: root.as_deref().map(count_packs).unwrap_or(0),
                size: 0,
                installed_at: None,
                last_played_at: None,
                modded: None,
            });
            push_setups(&mut versions, &file, &profiles, &active, &id);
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
                base_id: version.id.clone(),
                setup_id: None,
                setup_name: None,
                edition,
                version: version.version.clone(),
                package_version: version.package_version.clone(),
                source: "app",
                from_store: version.from_store,
                own_data: version.own_data,
                keep_version: version.keep_version,
                registered: is_registered,
                is_default: false,
                worlds: root.as_deref().map(data::count_worlds).unwrap_or(0),
                packs: root.as_deref().map(count_packs).unwrap_or(0),
                size: version.size,
                installed_at: Some(version.installed_at),
                last_played_at: version.last_played_at,
                modded: None,
            });
            push_setups(&mut versions, &file, &profiles, &active, &version.id);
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
    versions.extend(file.modded.iter().map(modded::row));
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
        auto_download: file.auto_download,
    })
}

/// Adds a row per extra setup, right after its version's row.
fn push_setups(
    versions: &mut Vec<VersionInfo>,
    file: &VersionsFile,
    profiles: &Path,
    active: &str,
    base: &str,
) {
    let Some(main) = versions.last() else {
        return;
    };
    let (edition, version, package_version, source, from_store, keep_version, registered) = (
        main.edition,
        main.version.clone(),
        main.package_version.clone(),
        main.source,
        main.from_store,
        main.keep_version,
        main.registered,
    );
    let mut rows = Vec::new();
    for setup in file.setups.get(base).into_iter().flatten() {
        let set = setup_set(base, &setup.id);
        let root = data::location(profiles, edition, &set, active).ok();
        rows.push(VersionInfo {
            id: format!("{base}{SETUP_SEP}{}", setup.id),
            base_id: base.to_string(),
            setup_id: Some(setup.id.clone()),
            setup_name: Some(setup.name.clone()),
            edition,
            version: version.clone(),
            package_version: package_version.clone(),
            source,
            from_store,
            own_data: true,
            keep_version,
            registered,
            is_default: false,
            worlds: root.as_deref().map(data::count_worlds).unwrap_or(0),
            packs: root.as_deref().map(count_packs).unwrap_or(0),
            size: 0,
            installed_at: Some(setup.created_at),
            last_played_at: setup.last_played_at,
            modded: None,
        });
    }
    versions.extend(rows);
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
        keep_version: false,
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
    let list = available(&app, false).await?;
    let entry = list
        .iter()
        .find(|entry| entry.id == id)
        .cloned()
        .ok_or_else(|| Error::Other("That version isn't in the list any more.".into()))?;
    // An older version was picked on purpose, so updates leave it alone.
    let keep_version = newest(&list, entry.edition).is_some_and(|newest| newest.id != entry.id);
    require_owned(&app, entry.edition)?;
    if read_file(&app)?.find(&id).is_some() {
        return Err(Error::Other("That version is already installed.".into()));
    }

    let cancel = begin_install(&app, &id)?;
    let result = install_inner(&app, &entry, keep_version, &cancel).await;
    end_install(&app, &id, &result);
    result
}

/// Claims the one install slot; the flag turns true when it's cancelled.
fn begin_install(app: &AppHandle, id: &str) -> Result<Arc<AtomicBool>> {
    let state = app.state::<VersionsState>();
    let mut installs = state.installs.lock().unwrap_or_else(|e| e.into_inner());
    if !installs.is_empty() {
        return Err(Error::Other(
            "Another version is installing. Wait for it to finish.".into(),
        ));
    }
    let cancel = Arc::new(AtomicBool::new(false));
    installs.insert(id.to_string(), cancel.clone());
    Ok(cancel)
}

fn end_install<T>(app: &AppHandle, id: &str, result: &Result<T>) {
    app.state::<VersionsState>()
        .installs
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(id);
    match result {
        Ok(_) => emit(app, id, "done", 0, None, None),
        Err(error) => emit(app, id, "error", 0, None, Some(error.to_string())),
    }
}

async fn install_inner(
    app: &AppHandle,
    entry: &AvailableVersion,
    keep_version: bool,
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
                keep_version,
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
    let (id, _) = split_ref(id);
    if let Some(name) = id.strip_prefix(STORE_PREFIX) {
        return Edition::ALL.into_iter().find(|e| e.as_str() == name);
    }
    if id.starts_with(MODDED_PREFIX) {
        return Some(Edition::Release);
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

/// How to start a prepared version.
pub enum Start {
    /// The Store install, through its registered package.
    Store(Edition),
    /// One of the app's versions, from its folder.
    Folder(PathBuf),
}

/// A version runs from its own folder only while nothing of its edition is
/// registered; otherwise the game hands over to that package. The Store's
/// install is copied first.
async fn clear_registered(app: &AppHandle, id: &str, edition: Edition) -> Result<()> {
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

    for package in &registered {
        system::remove(package, false)?;
    }
    Ok(())
}

/// Gets a version ready to run, with its worlds in place.
pub async fn prepare(app: &AppHandle, setup_ref: &str, safe_mode: bool) -> Result<Start> {
    let edition = edition_of(setup_ref).ok_or_else(|| Error::Other("Unknown version.".into()))?;
    if system::game_running() {
        return Err(Error::Other(
            "Minecraft is already running. Close it to switch versions.".into(),
        ));
    }
    let (id, _) = split_ref(setup_ref);
    if id.starts_with(MODDED_PREFIX) {
        return modded::prepare(app, id, safe_mode).await.map(Start::Folder);
    }
    let set = read_file(app)?.data_set(setup_ref)?;

    if id.starts_with(STORE_PREFIX) {
        if !system::registered(edition)?.iter().any(|p| p.from_store) {
            return Err(Error::Other(
                "The Microsoft Store version isn't installed any more.".into(),
            ));
        }
        activate_data(app, edition, &set)?;
        note_played(app, setup_ref)?;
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
    clear_registered(app, id, edition).await?;
    activate_data(app, edition, &set)?;
    note_played(app, setup_ref)?;
    Ok(Start::Folder(version.path))
}

fn note_played(app: &AppHandle, setup_ref: &str) -> Result<()> {
    let (id, setup) = split_ref(setup_ref);
    let now = Utc::now();
    with_file(app, |file| {
        if let Some(stored) = file.find_mut(id) {
            stored.last_played_at = Some(now);
        }
        if let Some(setup) = setup
            && let Some(stored) = file
                .setups
                .get_mut(id)
                .and_then(|list| list.iter_mut().find(|item| item.id == setup))
        {
            stored.last_played_at = Some(now);
        }
        Ok(())
    })
}

/// Starts a version, optionally opening a `minecraft://` link in it. Safe
/// mode starts a modded version with every mod off, once.
pub async fn launch(
    app: &AppHandle,
    id: &str,
    link: Option<String>,
    safe_mode: bool,
) -> Result<()> {
    match prepare(app, id, safe_mode).await? {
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
            let started = std::time::SystemTime::now();
            let game = game.spawn()?;
            crash::watch(app, id, &folder, game, started, safe_mode);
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
    // Safe mode was for one launch.
    for version in read_file(app).map(|file| file.modded).unwrap_or_default() {
        let _ = crate::modded::mods::leave_safe_mode(&version.path);
    }
}

// --- Managing ----------------------------------------------------------------

pub fn set_default(app: &AppHandle, id: &str) -> Result<()> {
    let file = read_file(app)?;
    if id.starts_with(MODDED_PREFIX) {
        file.modded(id)?;
    } else {
        file.data_set(id)?;
    }
    with_file(app, |file| {
        file.default_id = Some(id.to_string());
        Ok(())
    })
}

pub fn set_own_data(app: &AppHandle, id: &str, own: bool) -> Result<()> {
    if system::game_running() {
        return Err(Error::Other("Close Minecraft first.".into()));
    }
    if split_ref(id).1.is_some() {
        return Err(Error::Other("Setups always keep their own worlds.".into()));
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
    if id.starts_with(MODDED_PREFIX) {
        return Ok((edition, crate::modded::data_dir(&file.modded(id)?.path)));
    }
    let set = file.data_set(id)?;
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

/// One place worlds live, with every version and setup that plays there.
/// Versions without their own worlds share the main place.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Place {
    /// Empty when no version is known and packs are read from the game's
    /// default folder.
    pub ids: Vec<String>,
    pub packs: Vec<crate::packs::InstalledPack>,
}

pub fn places(
    app: &AppHandle,
    list: impl Fn(&Path) -> Vec<crate::packs::InstalledPack>,
) -> Result<Vec<Place>> {
    let overview = overview(app)?;
    let mut places: Vec<(PathBuf, Place)> = Vec::new();
    for version in &overview.versions {
        let Ok((_, root)) = data_root(app, &version.id) else {
            continue;
        };
        if let Some((_, place)) = places.iter_mut().find(|(seen, _)| *seen == root) {
            place.ids.push(version.id.clone());
            continue;
        }
        let packs = list(&data::shared_com_mojang(&root));
        places.push((
            root,
            Place {
                ids: vec![version.id.clone()],
                packs,
            },
        ));
    }
    if places.is_empty()
        && let Ok(primary) = crate::minecraft::primary()
    {
        let packs = list(&primary);
        places.push((
            primary,
            Place {
                ids: Vec::new(),
                packs,
            },
        ));
    }
    Ok(places.into_iter().map(|(_, place)| place).collect())
}

#[derive(Debug, Serialize)]
pub struct CopyResult {
    pub worlds: usize,
    /// Packs the worlds use that were copied along.
    pub packs: usize,
}

pub fn copy_worlds(app: &AppHandle, from: &str, to: &str) -> Result<CopyResult> {
    if system::game_running() {
        return Err(Error::Other("Close Minecraft first.".into()));
    }
    let (_, from_root) = data_root(app, from)?;
    let (_, to_root) = data_root(app, to)?;
    if from_root == to_root {
        return Err(Error::Other("Those already share their worlds.".into()));
    }
    modded::copy_data(&from_root, &to_root)
}

pub fn backup_worlds(app: &AppHandle, id: &str) -> Result<String> {
    let (edition, root) = data_root(app, id)?;
    let file = read_file(app)?;
    let (base, setup) = split_ref(id);
    let mut name = file
        .find(base)
        .map(|v| v.version.clone())
        .or_else(|| file.modded(base).ok().map(|v| file_safe(&v.name)))
        .unwrap_or_else(|| "store".into());
    if let Some(setup) = setup.and_then(|setup| file.setup(base, setup)) {
        name = format!("{name} {}", file_safe(&setup.name));
    }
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
    if split_ref(id).1.is_some() {
        return Err(Error::Other("Delete a setup from its own menu.".into()));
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
    let profiles = profiles_dir(app)?;
    if delete_worlds {
        for setup in read_file(app)?.setups.get(id).into_iter().flatten() {
            let parked = data::parked(&profiles, version.edition, &setup_set(id, &setup.id));
            if parked.exists() {
                std::fs::remove_dir_all(parked)?;
            }
        }
    }
    with_file(app, |file| {
        file.installed.retain(|v| v.id != id);
        // Kept setups come back if the version is installed again.
        if delete_worlds {
            file.setups.remove(id);
        }
        if file
            .default_id
            .as_deref()
            .is_some_and(|default| split_ref(default).0 == id)
        {
            file.default_id = None;
        }
        Ok(())
    })
}

// --- Updates -----------------------------------------------------------------
//
// The Store keeps its own install current, but versions installed here (and
// the copy kept of the Store's) stay put. The newest version of each edition
// that isn't kept on purpose follows Microsoft's newest release: updating
// installs that and moves worlds, setups and the default over to it.

fn newest(list: &[AvailableVersion], edition: Edition) -> Option<&AvailableVersion> {
    list.iter()
        .filter(|entry| entry.edition == edition)
        .filter_map(|entry| Some((PackageVersion::parse(&entry.package_version)?, entry)))
        .max_by_key(|(version, _)| *version)
        .map(|(_, entry)| entry)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionUpdate {
    /// The installed version that would be replaced.
    pub from_id: String,
    pub edition: Edition,
    pub from_version: String,
    pub to_id: String,
    pub to_version: String,
    /// Already downloaded, so updating only installs.
    pub downloaded: bool,
}

/// The installed version that follows `latest`, if it is behind.
fn behind<'a>(
    installed: &'a [InstalledVersion],
    store: Option<PackageVersion>,
    latest: &AvailableVersion,
) -> Option<&'a InstalledVersion> {
    let latest_version = PackageVersion::parse(&latest.package_version)?;
    if installed.iter().any(|version| version.id == latest.id) {
        return None;
    }
    let (current_version, current) = installed
        .iter()
        .filter(|version| version.edition == latest.edition && !version.keep_version)
        .filter_map(|version| Some((PackageVersion::parse(&version.package_version)?, version)))
        .max_by_key(|(version, _)| *version)?;
    // Playing from the Store's own install: the Store updates that one.
    if store.is_some_and(|store| store >= current_version) {
        return None;
    }
    (current_version < latest_version).then_some(current)
}

fn download_path(app: &AppHandle, id: &str) -> Result<PathBuf> {
    Ok(versions_dir(app)?
        .join(".downloads")
        .join(format!("{id}.msixvc")))
}

pub async fn updates(app: &AppHandle) -> Result<Vec<VersionUpdate>> {
    let list = available(app, false).await?;
    let file = read_file(app)?;
    let mut found = Vec::new();
    for edition in Edition::ALL {
        let Some(latest) = newest(&list, edition) else {
            continue;
        };
        let store = system::registered(edition)
            .unwrap_or_default()
            .iter()
            .filter(|package| package.from_store)
            .map(|package| package.version)
            .max();
        if let Some(current) = behind(&file.installed, store, latest) {
            found.push(VersionUpdate {
                from_id: current.id.clone(),
                edition,
                from_version: current.version.clone(),
                to_id: latest.id.clone(),
                to_version: latest.version.clone(),
                downloaded: download_path(app, &latest.id)?.is_file(),
            });
        }
    }
    Ok(found)
}

/// Downloads an update ahead of time, so updating later only installs it.
pub async fn download_update(app: &AppHandle, id: &str) -> Result<()> {
    let update = updates(app)
        .await?
        .into_iter()
        .find(|update| update.to_id == id)
        .ok_or_else(|| Error::Other("There's no update to download.".into()))?;
    let path = download_path(app, id)?;
    if path.is_file() {
        return Ok(());
    }
    let entry = available(app, false)
        .await?
        .into_iter()
        .find(|entry| entry.id == id)
        .ok_or_else(|| Error::Other("That version isn't in the list any more.".into()))?;
    let cancel = begin_install(app, id)?;
    // An update that was downloaded and then overtaken is no use any more.
    if let Ok(entries) = std::fs::read_dir(path.parent().unwrap_or(&path)) {
        let prefix = format!("{}-", update.edition.as_str());
        for entry in entries.filter_map(|e| e.ok()) {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with(&prefix)
                && name.ends_with(".msixvc")
                && name != format!("{id}.msixvc")
            {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
    let result = download(&entry.urls, &path, &cancel, |received, total| {
        emit(app, id, "downloading", received, total, None)
    })
    .await;
    end_install(app, id, &result);
    result
}

/// Updates a version: installs the newer one, moves its worlds, setups and
/// the default over, then removes the old one unless `keep_old` is set (it
/// then keeps a copy of its worlds and gets no more updates). Returns the
/// new version's id.
pub async fn update(app: &AppHandle, from: &str, keep_old: bool) -> Result<String> {
    let (from, _) = split_ref(from);
    close_game_first()?;
    let update = updates(app)
        .await?
        .into_iter()
        .find(|update| update.from_id == from)
        .ok_or_else(|| Error::Other("There's no update for that version.".into()))?;
    let old = read_file(app)?
        .find(from)
        .cloned()
        .ok_or_else(|| Error::Other("That version isn't installed.".into()))?;
    let profiles = profiles_dir(app)?;
    let kept = data::parked(&profiles, old.edition, &update.to_id);
    if old.own_data && kept.exists() && data::parked(&profiles, old.edition, &old.id).exists() {
        if std::fs::read_dir(&kept)?.next().is_some() {
            return Err(Error::Other(format!(
                "You kept worlds from an earlier {}. Install it from the list instead; it will have those worlds.",
                versionish(old.edition, &update.to_version)
            )));
        }
        std::fs::remove_dir(&kept)?;
    }

    install(app.clone(), update.to_id.clone()).await?;

    let app = app.clone();
    let to = update.to_id.clone();
    tauri::async_runtime::spawn_blocking(move || move_to(&app, &old, &to, keep_old))
        .await
        .map_err(|error| Error::Other(error.to_string()))??;
    Ok(update.to_id)
}

fn versionish(edition: Edition, version: &str) -> String {
    match edition {
        Edition::Release => format!("Release {version}"),
        Edition::Preview => format!("Preview {version}"),
    }
}

/// Hands a version's worlds, setups and default over to `to`.
fn move_to(app: &AppHandle, old: &InstalledVersion, to: &str, keep_old: bool) -> Result<()> {
    close_game_first()?;
    // Every data set back in its parked folder, so they can be renamed.
    restore_main(app);
    let profiles = profiles_dir(app)?;
    let edition = old.edition;
    if read_file(app)?.active(edition) != MAIN {
        return Err(Error::Other("Close Minecraft first.".into()));
    }

    let mut renames = Vec::new();
    if old.own_data {
        renames.push((old.id.clone(), to.to_string()));
    }
    for setup in read_file(app)?.setups.get(&old.id).into_iter().flatten() {
        renames.push((setup_set(&old.id, &setup.id), setup_set(to, &setup.id)));
    }
    for (from_set, to_set) in &renames {
        let from_dir = data::parked(&profiles, edition, from_set);
        let to_dir = data::parked(&profiles, edition, to_set);
        if from_dir.exists() && !to_dir.exists() {
            std::fs::rename(&from_dir, &to_dir)?;
        }
    }
    if keep_old && old.own_data {
        let from_dir = data::parked(&profiles, edition, &old.id);
        std::fs::create_dir_all(&from_dir)?;
        data::copy_worlds(&data::parked(&profiles, edition, to), &from_dir)?;
    }

    with_file(app, |file| {
        hand_over(file, old, to, keep_old);
        Ok(())
    })?;
    if !keep_old {
        uninstall(app, &old.id, false)?;
    }
    Ok(())
}

/// The record side of an update: setups, worlds choice and default move on.
fn hand_over(file: &mut VersionsFile, old: &InstalledVersion, to: &str, keep_old: bool) {
    let moved = file.setups.remove(&old.id).unwrap_or_default();
    let list = file.setups.entry(to.to_string()).or_default();
    for mut setup in moved {
        // Setups kept from an earlier install of `to` may share a name.
        let name = setup.name.clone();
        let mut number = 2;
        while list
            .iter()
            .any(|other| other.name.eq_ignore_ascii_case(&setup.name))
        {
            setup.name = format!("{name} {number}");
            number += 1;
        }
        list.push(setup);
    }
    if list.is_empty() {
        file.setups.remove(to);
    }
    if let Some(new) = file.find_mut(to) {
        new.own_data = old.own_data;
        new.last_played_at = old.last_played_at;
    }
    if let Some(default) = file.default_id.clone() {
        let (base, setup) = split_ref(&default);
        if base == old.id {
            file.default_id = Some(match setup {
                Some(setup) => format!("{to}{SETUP_SEP}{setup}"),
                None => to.to_string(),
            });
        }
    }
    if keep_old && let Some(stored) = file.find_mut(&old.id) {
        stored.keep_version = true;
    }
}

pub fn set_keep_version(app: &AppHandle, id: &str, keep: bool) -> Result<()> {
    let (id, _) = split_ref(id);
    with_file(app, |file| {
        let version = file
            .find_mut(id)
            .ok_or_else(|| Error::Other("That version isn't installed.".into()))?;
        version.keep_version = keep;
        Ok(())
    })
}

pub fn set_auto_download(app: &AppHandle, on: bool) -> Result<()> {
    with_file(app, |file| {
        file.auto_download = on;
        Ok(())
    })
}

// --- Setups ------------------------------------------------------------------

fn file_safe(name: &str) -> String {
    name.chars()
        .map(|c| {
            if c.is_alphanumeric() || c == ' ' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

fn check_setup_name(
    file: &VersionsFile,
    base: &str,
    name: &str,
    except: Option<&str>,
) -> Result<String> {
    let name = name.trim();
    if name.is_empty() {
        return Err(Error::Other("Give the setup a name.".into()));
    }
    if name.chars().count() > 40 {
        return Err(Error::Other("Keep the name under 40 characters.".into()));
    }
    let taken = name.eq_ignore_ascii_case("main")
        || file.setups.get(base).into_iter().flatten().any(|setup| {
            Some(setup.id.as_str()) != except && setup.name.eq_ignore_ascii_case(name)
        });
    if taken {
        return Err(Error::Other(format!(
            "This version already has a setup called {name}."
        )));
    }
    Ok(name.to_string())
}

/// Adds a setup to a version, empty or with a copy of another one's worlds.
/// Returns its `version:setup` id.
pub fn create_setup(
    app: &AppHandle,
    base: &str,
    name: &str,
    copy_from: Option<&str>,
) -> Result<String> {
    let (base, _) = split_ref(base);
    let edition = edition_of(base).ok_or_else(|| Error::Other("Unknown version.".into()))?;
    let file = read_file(app)?;
    if !base.starts_with(STORE_PREFIX) && file.find(base).is_none() {
        return Err(Error::Other("That version isn't installed.".into()));
    }
    let name = check_setup_name(&file, base, name, None)?;
    if copy_from.is_some() && system::game_running() {
        return Err(Error::Other(
            "Close Minecraft first, so its worlds can be copied.".into(),
        ));
    }
    let id = format!("{:x}", Utc::now().timestamp_millis());
    let root = data::parked(&profiles_dir(app)?, edition, &setup_set(base, &id));
    std::fs::create_dir_all(&root)?;
    if let Some(from) = copy_from {
        let (_, from_root) = data_root(app, from)?;
        if let Err(error) = data::copy_worlds(&from_root, &root) {
            let _ = std::fs::remove_dir_all(&root);
            return Err(error);
        }
    }
    with_file(app, |file| {
        file.setups
            .entry(base.to_string())
            .or_default()
            .push(Setup {
                id: id.clone(),
                name,
                created_at: Utc::now(),
                last_played_at: None,
            });
        Ok(())
    })?;
    Ok(format!("{base}{SETUP_SEP}{id}"))
}

pub fn rename_setup(app: &AppHandle, setup_ref: &str, name: &str) -> Result<()> {
    let (base, Some(setup)) = split_ref(setup_ref) else {
        return Err(Error::Other("Main can't be renamed.".into()));
    };
    with_file(app, |file| {
        let name = check_setup_name(file, base, name, Some(setup))?;
        let stored = file
            .setups
            .get_mut(base)
            .and_then(|list| list.iter_mut().find(|item| item.id == setup))
            .ok_or_else(|| Error::Other("That setup doesn't exist any more.".into()))?;
        stored.name = name;
        Ok(())
    })
}

/// Deletes a setup and its worlds, after zipping them if `backup` is set.
/// Returns where the backup went.
pub fn delete_setup(app: &AppHandle, setup_ref: &str, backup: bool) -> Result<Option<String>> {
    let (base, Some(setup)) = split_ref(setup_ref) else {
        return Err(Error::Other(
            "Main can't be deleted. Uninstall the version instead.".into(),
        ));
    };
    if system::game_running() {
        return Err(Error::Other("Close Minecraft first.".into()));
    }
    restore_main(app);
    let edition = edition_of(base).ok_or_else(|| Error::Other("Unknown version.".into()))?;
    let (_, root) = data_root(app, setup_ref)?;
    let saved = if backup && data::count_worlds(&root) > 0 {
        Some(backup_worlds(app, setup_ref)?)
    } else {
        None
    };
    let parked = data::parked(&profiles_dir(app)?, edition, &setup_set(base, setup));
    if parked.exists() {
        std::fs::remove_dir_all(parked)?;
    }
    with_file(app, |file| {
        if let Some(list) = file.setups.get_mut(base) {
            list.retain(|item| item.id != setup);
        }
        if file.default_id.as_deref() == Some(setup_ref) {
            file.default_id = None;
        }
        Ok(())
    })?;
    Ok(saved)
}

// --- Inside a setup -----------------------------------------------------------

fn close_game_first() -> Result<()> {
    if system::game_running() {
        return Err(Error::Other("Close Minecraft first.".into()));
    }
    Ok(())
}

/// The game makes a worlds folder named after the player's Xbox id. A setup
/// it hasn't opened yet gets one named like those in the other setups.
fn ensure_player(app: &AppHandle, id: &str) -> Result<()> {
    let (edition, root) = data_root(app, id)?;
    if !data::world_dirs(&root).is_empty() {
        return Ok(());
    }
    if let Some((player, _)) = data::players(&root).first() {
        return data::add_player(&root, player);
    }
    let mut roots: Vec<PathBuf> = data::game_root(edition).into_iter().collect();
    if let Ok(sets) = std::fs::read_dir(profiles_dir(app)?.join(edition.as_str())) {
        roots.extend(sets.flatten().map(|entry| entry.path()));
    }
    roots.extend(
        read_file(app)?
            .modded
            .iter()
            .map(|version| crate::modded::data_dir(&version.path)),
    );
    let (player, _) = roots
        .iter()
        .flat_map(|root| data::players(root))
        .max_by_key(|(_, used)| *used)
        .ok_or_else(|| {
            Error::Other(
                "Open this version of Minecraft once first, so it has a worlds folder.".into(),
            )
        })?;
    data::add_player(&root, &player)
}

/// Unpacks a `.mcworld` from this PC into a version or setup.
pub fn import_world(app: &AppHandle, id: &str, file: &Path) -> Result<String> {
    let is_world = file
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("mcworld"));
    if !is_world || !file.is_file() {
        return Err(Error::Other("That isn't a .mcworld file.".into()));
    }
    ensure_player(app, id)?;
    worlds::import(&data_root(app, id)?.1, file)
}

/// Turns a pack on or off in one world of a version or setup.
pub fn set_world_pack(
    app: &AppHandle,
    id: &str,
    folder: &str,
    pack: &Path,
    on: bool,
) -> Result<usize> {
    if system::game_running() {
        return Err(Error::Other(
            "Close Minecraft first; it rewrites a world's packs while it's open.".into(),
        ));
    }
    let root = data_root(app, id)?.1;
    let com_mojang = data::shared_com_mojang(&root);
    if !crate::packs::is_pack_dir(&com_mojang, pack) {
        return Err(Error::NotAPack);
    }
    let world = worlds::find(&root, folder)?;
    crate::packs::set_world_pack(&com_mojang, &world, pack, on)
}

/// Takes a pack out of a world by uuid, e.g. one that isn't installed.
pub fn remove_world_pack(app: &AppHandle, id: &str, folder: &str, uuid: &str) -> Result<()> {
    if system::game_running() {
        return Err(Error::Other(
            "Close Minecraft first; it rewrites a world's packs while it's open.".into(),
        ));
    }
    let world = worlds::find(&data_root(app, id)?.1, folder)?;
    crate::packs::remove_world_ref(&world, uuid)
}

pub fn list_worlds(app: &AppHandle, id: &str) -> Result<Vec<worlds::World>> {
    Ok(worlds::list(&data_root(app, id)?.1))
}

pub fn delete_world(app: &AppHandle, id: &str, folder: &str) -> Result<()> {
    close_game_first()?;
    worlds::delete(&data_root(app, id)?.1, folder)
}

/// Copies one world into another version or setup, with the packs it uses
/// that aren't there yet; returns how many packs came along.
pub fn copy_world(app: &AppHandle, from: &str, folder: &str, to: &str) -> Result<usize> {
    close_game_first()?;
    let (_, from_root) = data_root(app, from)?;
    let (_, to_root) = data_root(app, to)?;
    if from_root == to_root {
        return Err(Error::Other("Those already share their worlds.".into()));
    }
    let world = worlds::copy(&from_root, folder, &to_root)?;
    crate::packs::copy_used_packs(
        &data::shared_com_mojang(&from_root),
        &[world],
        &data::shared_com_mojang(&to_root),
    )
}

pub fn list_templates(app: &AppHandle, id: &str) -> Result<Vec<worlds::Template>> {
    Ok(worlds::templates(&data_root(app, id)?.1))
}

pub fn import_template(app: &AppHandle, id: &str, file: &Path) -> Result<String> {
    let is_template = file
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("mctemplate"));
    if !is_template || !file.is_file() {
        return Err(Error::Other("That isn't a .mctemplate file.".into()));
    }
    worlds::import_template(&data_root(app, id)?.1, file)
}

pub fn world_from_template(app: &AppHandle, id: &str, folder: &str) -> Result<String> {
    ensure_player(app, id)?;
    worlds::world_from_template(&data_root(app, id)?.1, folder)
}

pub fn delete_template(app: &AppHandle, id: &str, folder: &str) -> Result<()> {
    close_game_first()?;
    worlds::delete_template(&data_root(app, id)?.1, folder)
}

pub fn export_world(app: &AppHandle, id: &str, folder: &str) -> Result<String> {
    let out = app.path().document_dir()?.join("BedrockNexus exports");
    Ok(system::plain(&worlds::export(
        &data_root(app, id)?.1,
        folder,
        &out,
    )?))
}

pub fn list_screenshots(app: &AppHandle, id: &str) -> Result<Vec<worlds::Screenshot>> {
    Ok(worlds::screenshots(&data_root(app, id)?.1))
}

pub fn read_screenshot(app: &AppHandle, id: &str, shot: &str) -> Result<String> {
    worlds::screenshot(&data_root(app, id)?.1, shot)
}

pub fn list_logs(app: &AppHandle, id: &str) -> Result<Vec<worlds::LogFile>> {
    let mut logs = worlds::logs(&data_root(app, id)?.1);
    if id.starts_with(MODDED_PREFIX) {
        logs.extend(worlds::mod_logs(&modded::find(app, id)?.path));
    }
    Ok(logs)
}

pub fn read_log(app: &AppHandle, id: &str, name: &str) -> Result<worlds::LogText> {
    if id.starts_with(MODDED_PREFIX) && name.starts_with("mods/") {
        return worlds::read_mod_log(&modded::find(app, id)?.path, name);
    }
    worlds::read_log(&data_root(app, id)?.1, name)
}

/// Paths the app may show in Explorer: version folders and parked worlds.
pub fn managed_roots(app: &AppHandle) -> Vec<PathBuf> {
    [
        versions_dir(app),
        profiles_dir(app),
        app.path()
            .document_dir()
            .map(|dir| dir.join("BedrockNexus exports"))
            .map_err(Error::from),
        app.path()
            .document_dir()
            .map(|dir| dir.join("BedrockNexus backups"))
            .map_err(Error::from),
    ]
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

#[cfg(test)]
mod setup_tests {
    use super::*;

    #[test]
    fn setups_resolve_to_their_own_data_sets() {
        let mut file = VersionsFile::default();
        file.installed.push(InstalledVersion {
            id: "release-1.21.12001.0".into(),
            edition: Edition::Release,
            version: "1.21.120".into(),
            package_version: "1.21.12001.0".into(),
            path: PathBuf::from("x"),
            own_data: false,
            from_store: false,
            keep_version: false,
            size: 0,
            installed_at: Utc::now(),
            last_played_at: None,
        });
        file.setups.insert(
            "release-1.21.12001.0".into(),
            vec![Setup {
                id: "abc".into(),
                name: "Modded".into(),
                created_at: Utc::now(),
                last_played_at: None,
            }],
        );
        assert_eq!(file.data_set("release-1.21.12001.0").unwrap(), MAIN);
        assert_eq!(
            file.data_set("release-1.21.12001.0:abc").unwrap(),
            "release-1.21.12001.0__abc"
        );
        assert!(file.data_set("release-1.21.12001.0:gone").is_err());
        assert_eq!(file.data_set("store-release").unwrap(), MAIN);
        assert_eq!(
            edition_of("release-1.21.12001.0:abc"),
            Some(Edition::Release)
        );
        assert_eq!(edition_of("store-preview:abc"), Some(Edition::Preview));

        assert!(check_setup_name(&file, "release-1.21.12001.0", "modded", None).is_err());
        assert!(check_setup_name(&file, "release-1.21.12001.0", "Main", None).is_err());
        assert!(check_setup_name(&file, "release-1.21.12001.0", "  ", None).is_err());
        assert_eq!(
            check_setup_name(&file, "release-1.21.12001.0", " Modded ", Some("abc")).unwrap(),
            "Modded"
        );
    }
}

#[cfg(test)]
mod update_tests {
    use super::*;

    fn installed(id: &str, package: &str, keep: bool) -> InstalledVersion {
        InstalledVersion {
            id: id.into(),
            edition: Edition::Release,
            version: package.into(),
            package_version: package.into(),
            path: PathBuf::from("x"),
            own_data: true,
            from_store: false,
            keep_version: keep,
            size: 0,
            installed_at: Utc::now(),
            last_played_at: None,
        }
    }

    fn latest(package: &str) -> AvailableVersion {
        AvailableVersion {
            id: format!("release-{package}"),
            edition: Edition::Release,
            version: package.into(),
            package_version: package.into(),
            urls: Vec::new(),
        }
    }

    #[test]
    fn the_newest_followed_version_gets_the_update() {
        let list = vec![
            installed("release-1.26.6001.0", "1.26.6001.0", false),
            installed("release-1.26.6501.0", "1.26.6501.0", false),
            installed("release-1.21.12001.0", "1.21.12001.0", true),
        ];
        let found = behind(&list, None, &latest("1.26.7001.0")).unwrap();
        assert_eq!(found.id, "release-1.26.6501.0");
    }

    #[test]
    fn no_update_when_current_kept_or_store_newer() {
        let kept = vec![installed("release-1.26.6501.0", "1.26.6501.0", true)];
        assert!(behind(&kept, None, &latest("1.26.7001.0")).is_none());

        let list = vec![installed("release-1.26.6501.0", "1.26.6501.0", false)];
        assert!(behind(&list, None, &latest("1.26.6501.0")).is_none());
        let store = PackageVersion::parse("1.26.6501.0");
        assert!(behind(&list, store, &latest("1.26.7001.0")).is_none());

        let installed_already = vec![
            installed("release-1.26.6501.0", "1.26.6501.0", false),
            installed("release-1.26.7001.0", "1.26.7001.0", true),
        ];
        assert!(behind(&installed_already, None, &latest("1.26.7001.0")).is_none());
    }

    #[test]
    fn setups_and_default_move_to_the_new_version() {
        let old = installed("release-1.26.6501.0", "1.26.6501.0", false);
        let mut file = VersionsFile::default();
        file.installed.push(old.clone());
        let mut new = installed("release-1.26.7001.0", "1.26.7001.0", false);
        new.own_data = false;
        file.installed.push(new);
        let setup = |id: &str, name: &str| Setup {
            id: id.into(),
            name: name.into(),
            created_at: Utc::now(),
            last_played_at: None,
        };
        file.setups.insert(
            old.id.clone(),
            vec![setup("a", "Modded"), setup("b", "Creative")],
        );
        file.setups
            .insert("release-1.26.7001.0".into(), vec![setup("c", "Modded")]);
        file.default_id = Some("release-1.26.6501.0:b".into());

        hand_over(&mut file, &old, "release-1.26.7001.0", false);

        assert!(!file.setups.contains_key(&old.id));
        let names: Vec<_> = file.setups["release-1.26.7001.0"]
            .iter()
            .map(|setup| setup.name.as_str())
            .collect();
        assert_eq!(names, ["Modded", "Modded 2", "Creative"]);
        assert_eq!(file.default_id.as_deref(), Some("release-1.26.7001.0:b"));
        assert!(file.find("release-1.26.7001.0").unwrap().own_data);
        assert!(!file.find(&old.id).unwrap().keep_version);

        hand_over(&mut file, &old, "release-1.26.7001.0", true);
        assert!(file.find(&old.id).unwrap().keep_version);
    }
}
