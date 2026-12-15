//! Modded versions in the version manager: making one, starting it, its
//! mods, repairs and updates. The files themselves are `crate::modded`'s work.
//!
//! A modded version is made from a LeviLamina release, which only runs on one
//! exact build of the game. Its worlds live inside its own folder, so unlike
//! the other versions nothing is ever swapped in or out, and game updates
//! never touch it. LeviLamina, the game build and the mods update together.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use super::catalog::{self, Edition, PackageVersion};
use super::{
    InstalledVersion, MODDED_PREFIX, VersionInfo, VersionsState, backup_worlds, begin_install,
    clear_registered, close_game_first, data, data_root, download, download_path, emit,
    end_install, import, job, job_paths, read_file, record_kept_copy, require_owned, run_job,
    system, versions_dir, with_file,
};
use crate::error::{Error, Result};
use crate::install::{self, InstallRequest};
use crate::modded::{self, foreign, levi, mods};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModdedVersion {
    pub id: String,
    pub name: String,
    /// The game version players know: 1.26.60.
    pub version: String,
    pub package_version: String,
    /// LeviLamina's version.
    pub loader_version: String,
    pub path: PathBuf,
    /// What it adds to the disk; files linked to a vanilla version are free.
    pub size: u64,
    pub installed_at: DateTime<Utc>,
    pub last_played_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModdedInfo {
    pub name: String,
    pub loader_version: String,
    pub mods: usize,
    /// Something (an antivirus, a file check) took the mod loader out.
    pub needs_repair: bool,
}

pub(super) fn row(version: &ModdedVersion) -> VersionInfo {
    let root = modded::data_dir(&version.path);
    VersionInfo {
        id: version.id.clone(),
        base_id: version.id.clone(),
        setup_id: None,
        setup_name: None,
        edition: Edition::Release,
        version: version.version.clone(),
        package_version: version.package_version.clone(),
        source: "app",
        from_store: false,
        own_data: true,
        keep_version: true,
        registered: false,
        is_default: false,
        worlds: data::count_worlds(&root),
        packs: super::count_packs(&root),
        size: version.size,
        installed_at: Some(version.installed_at),
        last_played_at: version.last_played_at,
        modded: Some(ModdedInfo {
            name: version.name.clone(),
            loader_version: version.loader_version.clone(),
            mods: mods::list(&version.path).len(),
            needs_repair: !modded::is_patched(&version.path),
        }),
    }
}

pub(super) fn find(app: &AppHandle, id: &str) -> Result<ModdedVersion> {
    read_file(app)?.modded(id).cloned()
}

pub async fn loaders(app: &AppHandle, refresh: bool) -> Result<Vec<levi::LoaderRelease>> {
    levi::releases(&app.state::<VersionsState>().loaders, refresh).await
}

/// The folder loader that ships with the app (resources/loader).
fn loader_dll(app: &AppHandle) -> Result<PathBuf> {
    Ok(app
        .path()
        .resource_dir()?
        .join("loader")
        .join(modded::FOLDER_LOADER))
}

/// What a modded version is called until someone names it: the game's version,
/// then the mod loader and its version.
pub(super) fn auto_name(version: &str, loader_version: &str) -> String {
    format!("{version} LeviLamina {loader_version}")
}

fn is_version(text: &str) -> bool {
    !text.is_empty() && text.chars().all(|c| c.is_ascii_digit() || c == '.')
}

/// Whether nobody typed this name: ours, the one before 0.3.2 ("Modded
/// 1.26.60"), or the one LeviLauncher gives ("My 1.26.60.05 Instance"). Each
/// may end in " (2)".
fn is_auto_name(name: &str) -> bool {
    let name = match name
        .strip_suffix(')')
        .and_then(|rest| rest.rsplit_once(" ("))
    {
        Some((rest, number)) if number.parse::<u32>().is_ok() => rest,
        _ => name,
    };
    name.split_once(" LeviLamina ")
        .is_some_and(|(game, loader)| is_version(game) && is_version(loader))
        || name.strip_prefix("Modded ").is_some_and(is_version)
        || name
            .strip_prefix("My ")
            .and_then(|rest| rest.strip_suffix(" Instance"))
            .is_some_and(is_version)
}

/// The automatic name, numbered when another version has it.
fn free_auto_name(list: &[ModdedVersion], except: &str, game: &str, loader: &str) -> String {
    let base = auto_name(game, loader);
    let taken = |name: &str| {
        list.iter()
            .any(|version| version.id != except && version.name.eq_ignore_ascii_case(name))
    };
    let mut name = base.clone();
    let mut number = 2;
    while taken(&name) {
        name = format!("{base} ({number})");
        number += 1;
    }
    name
}

/// Keeps automatic names up to date with what the versions hold.
pub(super) fn refresh_names(list: &mut [ModdedVersion]) {
    for index in 0..list.len() {
        let version = &list[index];
        let base = auto_name(&version.version, &version.loader_version);
        let current = version.name == base || version.name.starts_with(&format!("{base} ("));
        if current || !is_auto_name(&version.name) {
            continue;
        }
        let name = free_auto_name(list, &version.id, &version.version, &version.loader_version);
        list[index].name = name;
    }
}

fn check_name(app: &AppHandle, name: &str, except: Option<&str>) -> Result<String> {
    let name = name.trim();
    if name.is_empty() {
        return Err(Error::Other("Give it a name.".into()));
    }
    if name.chars().count() > 40 {
        return Err(Error::Other("Keep the name under 40 characters.".into()));
    }
    if read_file(app)?.modded.iter().any(|version| {
        Some(version.id.as_str()) != except && version.name.eq_ignore_ascii_case(name)
    }) {
        return Err(Error::Other(format!(
            "You already have a modded version called {name}."
        )));
    }
    Ok(name.to_string())
}

fn say(app: &AppHandle, id: &str, text: &str) {
    emit(app, id, "installing", 0, None, Some(text.to_string()));
}

// --- Building the folder ------------------------------------------------------

fn installed_build(list: &[InstalledVersion], build: &str) -> Option<PathBuf> {
    list.iter()
        .find(|version| {
            version.edition == Edition::Release
                && version.package_version == build
                && version.path.join(modded::EXE).is_file()
        })
        .map(|version| version.path.clone())
}

/// A folder on this PC with exactly this build in it: a vanilla version, a
/// copy of the Store's install, or another modded version.
async fn source_folder(
    app: &AppHandle,
    id: &str,
    build: PackageVersion,
) -> Result<Option<PathBuf>> {
    let wanted = build.to_string();
    let file = read_file(app)?;
    if let Some(path) = installed_build(&file.installed, &wanted) {
        return Ok(Some(path));
    }
    let store_same = system::registered(Edition::Release)?
        .iter()
        .any(|package| package.from_store && package.version == build);
    if store_same {
        clear_registered(app, id, Edition::Release).await?;
        if let Some(path) = installed_build(&read_file(app)?.installed, &wanted) {
            return Ok(Some(path));
        }
    }
    Ok(file
        .modded
        .iter()
        .find(|version| version.package_version == wanted && modded::has_game(&version.path))
        .map(|version| version.path.clone()))
}

fn check_cancelled(cancel: &AtomicBool) -> Result<()> {
    if cancel.load(Ordering::Relaxed) {
        return Err(Error::Other("Cancelled.".into()));
    }
    Ok(())
}

/// Puts the game at `target`, unchanged: linked to a version already here or
/// to another launcher's copy, or downloaded from Microsoft. Returns how much
/// of it is linked. `game_from` is a folder to look in first.
async fn place_game(
    app: &AppHandle,
    id: &str,
    build: PackageVersion,
    game_from: Option<&Path>,
    target: &Path,
    cancel: &AtomicBool,
) -> Result<u64> {
    if let Some(source) = source_folder(app, id, build).await? {
        say(app, id, "Copying the game's files");
        let target = target.to_path_buf();
        return tauri::async_runtime::spawn_blocking(move || modded::link_game(&source, &target))
            .await
            .map_err(|error| Error::Other(error.to_string()))?;
    }

    require_owned(app, Edition::Release)?;
    let mut folders: Vec<PathBuf> = game_from.map(Path::to_path_buf).into_iter().collect();
    folders.extend(import::game_folders());
    say(app, id, "Looking for the game on this PC");
    let to = target.to_path_buf();
    let linked = tauri::async_runtime::spawn_blocking(move || {
        let game = foreign::find(&folders, build)?;
        modded::link_foreign(&game, &to)
            .inspect_err(|_| {
                let _ = std::fs::remove_dir_all(&to);
            })
            .ok()
    })
    .await
    .map_err(|error| Error::Other(error.to_string()))?;
    if let Some(linked) = linked {
        return Ok(linked);
    }
    check_cancelled(cancel)?;

    let entry = catalog::exact(&app.state::<VersionsState>().catalog, build).await?;
    let msixvc = download_path(app, &entry.id)?;
    if !msixvc.is_file() {
        emit(app, id, "downloading", 0, None, None);
        download(&entry.urls, &msixvc, cancel, |received, total| {
            emit(app, id, "downloading", received, total, None)
        })
        .await?;
    }
    say(app, id, "Waiting for permission");
    let (progress, result) = job_paths(app, id)?;
    let result = run_job(
        app,
        id,
        job::Job {
            edition: Edition::Release,
            msixvc: Some(msixvc.clone()),
            destination: Some(target.to_path_buf()),
            versions_dir: versions_dir(app)?,
            progress,
            result,
        },
    )
    .await?;
    let _ = std::fs::remove_file(&msixvc);
    with_file(app, |file| {
        if let Some(kept) = &result.kept_store_copy {
            record_kept_copy(file, Edition::Release, kept);
        }
        Ok(())
    })?;
    Ok(0)
}

/// Puts both loaders into a game folder, starting from Microsoft's own exe.
async fn add_loaders(
    app: &AppHandle,
    id: &str,
    root: &Path,
    build: PackageVersion,
    loader_version: &str,
) -> Result<()> {
    let dll = loader_dll(app)?;
    if !dll.is_file() {
        return Err(modded::missing_loader());
    }
    modded::reset_exe(root)?;
    let work = app.path().app_cache_dir()?.join("modded").join(id);
    let result = levi::install(root, loader_version, &work, |step| say(app, id, &step)).await;
    let _ = std::fs::remove_dir_all(&work);
    result?;
    modded::add_folder_loader(root, build, &dll)?;
    if !modded::is_patched(root) {
        return Err(Error::Other(
            "The mod loader was removed right after it was added. Your antivirus may have blocked it."
                .into(),
        ));
    }
    Ok(())
}

async fn build_folder(
    app: &AppHandle,
    id: &str,
    release: &levi::LoaderRelease,
    game_from: Option<&Path>,
    target: &Path,
    cancel: &AtomicBool,
) -> Result<u64> {
    let build = PackageVersion::parse(&release.package_version)
        .ok_or_else(|| Error::Other("Unknown game build.".into()))?;
    // Nothing to download when the app can't finish the job anyway.
    if !loader_dll(app)?.is_file() {
        return Err(modded::missing_loader());
    }
    let linked = place_game(app, id, build, game_from, target, cancel).await?;
    check_cancelled(cancel)?;
    add_loaders(app, id, target, build, &release.version).await?;
    check_cancelled(cancel)?;
    Ok(job::dir_size(target)?.saturating_sub(linked))
}

/// Makes a modded version, with a copy of another version's worlds if asked.
/// Returns its id.
pub async fn create(
    app: &AppHandle,
    name: &str,
    loader_version: &str,
    copy_from: Option<&str>,
    game_from: Option<&Path>,
) -> Result<String> {
    let name = check_name(app, name, None)?;
    if copy_from.is_some() {
        close_game_first()?;
    }
    let id = format!("{MODDED_PREFIX}{:x}", Utc::now().timestamp_millis());
    let target = versions_dir(app)?.join(&id);
    let cancel = begin_install(app, &id)?;
    let result = async {
        say(app, &id, "Getting ready");
        let release = levi::release(loader_version).await?;
        let size = build_folder(app, &id, &release, game_from, &target, &cancel).await?;
        if let Some(from) = copy_from {
            say(app, &id, "Copying worlds");
            copy_data(&data_root(app, from)?.1, &modded::data_dir(&target))?;
        }
        with_file(app, |file| {
            file.modded.push(ModdedVersion {
                id: id.clone(),
                name,
                version: release.game_version,
                package_version: release.package_version,
                loader_version: release.version,
                path: target.clone(),
                size,
                installed_at: Utc::now(),
                last_played_at: None,
            });
            Ok(())
        })?;
        Ok(id.clone())
    }
    .await;
    if result.is_err() {
        let _ = std::fs::remove_dir_all(&target);
    }
    end_install(app, &id, &result);
    result
}

/// Copies worlds and the packs they use between two data folders.
pub(super) fn copy_data(from: &Path, to: &Path) -> Result<super::CopyResult> {
    let worlds = data::copy_worlds(from, to)?;
    let all: Vec<PathBuf> = data::world_dirs(from)
        .iter()
        .filter_map(|dir| std::fs::read_dir(dir).ok())
        .flat_map(|entries| entries.flatten().map(|entry| entry.path()))
        .filter(|path| path.is_dir())
        .collect();
    let packs = crate::packs::copy_used_packs(
        &data::shared_com_mojang(from),
        &all,
        &data::shared_com_mojang(to),
    )?;
    Ok(super::CopyResult { worlds, packs })
}

// --- Playing ------------------------------------------------------------------

/// Gets a modded version ready to start; returns its folder.
pub(super) async fn prepare(app: &AppHandle, id: &str, safe_mode: bool) -> Result<PathBuf> {
    let version = find(app, id)?;
    if !modded::is_patched(&version.path) {
        return Err(Error::Other(
            "Its mod loader is missing. Choose Repair on its page, then play.".into(),
        ));
    }
    clear_registered(app, id, Edition::Release).await?;
    if safe_mode {
        mods::enter_safe_mode(&version.path)?;
    } else {
        mods::leave_safe_mode(&version.path)?;
    }
    with_file(app, |file| {
        file.modded_mut(id)?.last_played_at = Some(Utc::now());
        Ok(())
    })?;
    Ok(version.path)
}

// --- Looking after it ---------------------------------------------------------

/// An empty name goes back to the automatic one.
pub fn rename(app: &AppHandle, id: &str, name: &str) -> Result<()> {
    let name = if name.trim().is_empty() {
        let version = find(app, id)?;
        free_auto_name(
            &read_file(app)?.modded,
            id,
            &version.version,
            &version.loader_version,
        )
    } else {
        check_name(app, name, Some(id))?
    };
    with_file(app, |file| {
        file.modded_mut(id)?.name = name;
        Ok(())
    })
}

/// Deletes a modded version and everything in it, after zipping its worlds if
/// `backup` is set. Returns where the backup went.
pub fn delete(app: &AppHandle, id: &str, backup: bool) -> Result<Option<String>> {
    close_game_first()?;
    let version = find(app, id)?;
    let saved = if backup && data::count_worlds(&modded::data_dir(&version.path)) > 0 {
        Some(backup_worlds(app, id)?)
    } else {
        None
    };
    remove_folder(app, &version.path)?;
    with_file(app, |file| {
        file.modded.retain(|version| version.id != id);
        if file.default_id.as_deref() == Some(id) {
            file.default_id = None;
        }
        Ok(())
    })?;
    Ok(saved)
}

fn remove_folder(app: &AppHandle, path: &Path) -> Result<()> {
    if path.starts_with(versions_dir(app)?) && path.exists() {
        std::fs::remove_dir_all(path)?;
    }
    Ok(())
}

/// Puts both loaders back in. Worlds, mods and their settings stay.
pub async fn repair(app: &AppHandle, id: &str) -> Result<()> {
    close_game_first()?;
    let version = find(app, id)?;
    let build = PackageVersion::parse(&version.package_version)
        .ok_or_else(|| Error::Other("Unknown game build.".into()))?;
    begin_install(app, id)?;
    let result = async {
        say(app, id, "Repairing");
        mods::leave_safe_mode(&version.path)?;
        add_loaders(app, id, &version.path, build, &version.loader_version).await
    }
    .await;
    end_install(app, id, &result);
    result
}

/// Moves a modded version to another LeviLamina release, with the mod
/// versions made for it. Nothing changes unless everything downloads.
pub async fn update(
    app: &AppHandle,
    id: &str,
    loader_version: &str,
    new_mods: Vec<InstallRequest>,
) -> Result<()> {
    close_game_first()?;
    let version = find(app, id)?;
    let work = app
        .path()
        .app_cache_dir()?
        .join("modded")
        .join(format!("{id}-mods"));
    let target = versions_dir(app)?.join(format!("{id}-{:x}", Utc::now().timestamp_millis()));
    let cancel = begin_install(app, id)?;
    let result = async {
        say(app, id, "Downloading mods");
        let _ = std::fs::remove_dir_all(&work);
        std::fs::create_dir_all(&work)?;
        let mut archives = Vec::new();
        for (index, request) in new_mods.iter().enumerate() {
            check_cancelled(&cancel)?;
            let archive = work.join(format!("{index}.zip"));
            archives.push((fetch_mod(app, request, &archive).await?, archive));
            install::finished(app, &request.id);
        }
        let release = levi::release(loader_version).await?;
        mods::leave_safe_mode(&version.path)?;
        let (path, size) = if release.package_version == version.package_version {
            let build = PackageVersion::parse(&release.package_version)
                .ok_or_else(|| Error::Other("Unknown game build.".into()))?;
            add_loaders(app, id, &version.path, build, &release.version).await?;
            (version.path.clone(), version.size)
        } else {
            let size = build_folder(app, id, &release, None, &target, &cancel).await?;
            close_game_first()?;
            say(app, id, "Moving your worlds and mods");
            modded::move_contents(&version.path, &target)?;
            (target.clone(), size)
        };
        // Recorded before anything else can fail: the worlds are there now.
        with_file(app, |file| {
            let stored = file.modded_mut(id)?;
            stored.path = path.clone();
            stored.version = release.game_version;
            stored.package_version = release.package_version;
            stored.loader_version = release.version;
            stored.size = size;
            Ok(())
        })?;
        for (source, archive) in archives {
            mods::install(&path, &archive, Some(source))?;
        }
        if path != version.path
            && let Err(error) = remove_folder(app, &version.path)
        {
            eprintln!("Couldn't remove the old modded folder: {error}");
        }
        Ok(())
    }
    .await;
    let _ = std::fs::remove_dir_all(&work);
    // A half-built folder goes, but never one the worlds have moved into.
    if result.is_err()
        && find(app, id).is_ok_and(|version| version.path != target)
        && data::world_dirs(&modded::data_dir(&target)).is_empty()
    {
        let _ = std::fs::remove_dir_all(&target);
    }
    end_install(app, id, &result);
    result
}

// --- Mods ---------------------------------------------------------------------

pub fn list_mods(app: &AppHandle, id: &str) -> Result<Vec<mods::Mod>> {
    Ok(mods::list(&find(app, id)?.path))
}

/// Downloads a mod from BedrockNexus and checks it.
async fn fetch_mod(
    app: &AppHandle,
    request: &InstallRequest,
    archive: &Path,
) -> Result<mods::ModSource> {
    // Mods are programs, so one without a checksum isn't installed at all.
    if request.section != "mods" || request.sha256.is_none() {
        return Err(Error::ChecksumMismatch);
    }
    let sha256 = install::download(app, request, archive).await?;
    install::verify(request.sha256.as_deref(), &sha256)?;
    Ok(mods::ModSource {
        id: request.id.clone(),
        version: request.version.clone(),
        installed_at: Utc::now(),
    })
}

pub async fn install_mod(app: &AppHandle, id: &str, request: InstallRequest) -> Result<String> {
    close_game_first()?;
    let version = find(app, id)?;
    let work = app.path().app_cache_dir()?.join("installs");
    std::fs::create_dir_all(&work)?;
    let archive = work.join(format!("mod-{:x}.zip", Utc::now().timestamp_millis()));
    let result = async {
        let source = fetch_mod(app, &request, &archive).await?;
        mods::install(&version.path, &archive, Some(source))
    }
    .await;
    let _ = std::fs::remove_file(&archive);
    install::finished(app, &request.id);
    result
}

pub fn install_mod_file(app: &AppHandle, id: &str, path: &Path) -> Result<String> {
    close_game_first()?;
    install::check_local(path)?;
    mods::install(&find(app, id)?.path, path, None)
}

pub fn set_mod_enabled(app: &AppHandle, id: &str, folder: &str, on: bool) -> Result<()> {
    close_game_first()?;
    mods::set_enabled(&find(app, id)?.path, folder, on)
}

pub fn remove_mod(app: &AppHandle, id: &str, folder: &str) -> Result<()> {
    close_game_first()?;
    mods::remove(&find(app, id)?.path, folder)
}

pub fn read_mod_config(app: &AppHandle, id: &str, folder: &str, file: &str) -> Result<String> {
    mods::read_config(&find(app, id)?.path, folder, file)
}

pub fn write_mod_config(
    app: &AppHandle,
    id: &str,
    folder: &str,
    file: &str,
    text: &str,
) -> Result<()> {
    close_game_first()?;
    mods::write_config(&find(app, id)?.path, folder, file, text)
}

pub fn mod_folder(app: &AppHandle, id: &str, folder: &str) -> Result<PathBuf> {
    mods::folder(&find(app, id)?.path, folder)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn version(id: &str, name: &str, game: &str, loader: &str) -> ModdedVersion {
        ModdedVersion {
            id: id.into(),
            name: name.into(),
            version: game.into(),
            package_version: String::new(),
            loader_version: loader.into(),
            path: PathBuf::new(),
            size: 0,
            installed_at: Utc::now(),
            last_played_at: None,
        }
    }

    #[test]
    fn automatic_names_follow_the_version() {
        let mut list = [
            version("1", "Modded 1.26.60", "1.26.60", "26.60.14"),
            version("2", "My 1.26.60.05 Instance", "1.26.60", "26.60.14"),
            version("3", "1.26.60 LeviLamina 26.60.14", "1.26.70", "26.70.1"),
            version("4", "Modded 1.26.50 (2)", "1.26.50", "26.50.2"),
            version("5", "1.26.70 LeviLamina 26.70.1 (3)", "1.26.70", "26.70.1"),
            // Typed by someone: left alone.
            version("6", "My Friends Instance", "1.26.60", "26.60.14"),
            version("7", "Modded survival", "1.26.60", "26.60.14"),
        ];
        refresh_names(&mut list);
        let names: Vec<&str> = list.iter().map(|item| item.name.as_str()).collect();
        assert_eq!(
            names,
            [
                // The third still had this name at that point.
                "1.26.60 LeviLamina 26.60.14 (2)",
                "1.26.60 LeviLamina 26.60.14 (3)",
                "1.26.70 LeviLamina 26.70.1",
                "1.26.50 LeviLamina 26.50.2",
                "1.26.70 LeviLamina 26.70.1 (3)",
                "My Friends Instance",
                "Modded survival",
            ]
        );
        assert_eq!(
            free_auto_name(&list, "3", "1.26.70", "26.70.1"),
            "1.26.70 LeviLamina 26.70.1"
        );
    }
}
