mod account;
mod discord;
mod error;
mod install;
mod minecraft;
mod modded;
mod packs;
mod presence;
mod records;
mod settings;
pub mod telemetry;
pub mod versions;

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, RunEvent, State};
use tauri_plugin_opener::OpenerExt;

use error::{Error, Result};
use install::{InstallRequest, InstallResult};
use records::{InstallSource, Records};

/// Serialises installs and record writes, so two installs never race.
#[derive(Default)]
struct InstallLock(Mutex<()>);

fn data_dir(app: &AppHandle) -> Result<PathBuf> {
    Ok(app.path().app_data_dir()?)
}

#[tauri::command]
fn find_minecraft() -> Vec<minecraft::Location> {
    minecraft::locations()
}

#[tauri::command]
async fn list_installed(
    app: AppHandle,
    version_id: Option<String>,
) -> Result<Vec<packs::InstalledPack>> {
    let data_dir = data_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let Ok(com_mojang) = versions::com_mojang(&app, version_id.as_deref()) else {
            return Ok(Vec::new());
        };
        let records = Records::load(&data_dir);
        Ok(packs::list(&com_mojang, &records))
    })
    .await
    .map_err(|error| Error::Other(error.to_string()))?
}

/// Packs in every place worlds live (each version's own, each setup and
/// the shared main worlds), for one list of updates.
#[tauri::command]
async fn list_installed_everywhere(app: AppHandle) -> Result<Vec<versions::Place>> {
    let data_dir = data_dir(&app)?;
    blocking(move || {
        let records = Records::load(&data_dir);
        versions::places(&app, |com_mojang| packs::list(com_mojang, &records))
    })
    .await
}

/// Points worlds at the versions an install just placed. Failing to is
/// not worth failing the install over.
fn retarget(com_mojang: &Path, placed: &[install::InstalledPackSummary]) -> usize {
    let packs: Vec<_> = placed
        .iter()
        .map(|pack| (pack.uuid.clone(), pack.version_array.clone()))
        .collect();
    packs::retarget_refs(com_mojang, &packs).unwrap_or_else(|error| {
        eprintln!("Couldn't update world pack lists: {error}");
        0
    })
}

#[tauri::command]
async fn install_release(
    app: AppHandle,
    lock: State<'_, InstallLock>,
    request: InstallRequest,
    version_id: Option<String>,
) -> Result<InstallResult> {
    install::check_url(&request.download_url)?;
    let com_mojang = versions::com_mojang(&app, version_id.as_deref())?;
    std::fs::create_dir_all(&com_mojang)?;
    let data_dir = data_dir(&app)?;
    let work = app.path().app_cache_dir()?.join("installs").join(format!(
        "{}-{}",
        request.id.replace(['/', '\\', '.'], "_"),
        std::process::id()
    ));
    if work.exists() {
        std::fs::remove_dir_all(&work)?;
    }
    std::fs::create_dir_all(&work)?;

    let result = async {
        let archive = work.join("download.zip");
        let sha256 = install::download(&app, &request, &archive).await?;
        install::verify(request.sha256.as_deref(), &sha256)?;

        let _ = tauri::Emitter::emit(
            &app,
            "install-progress",
            serde_json::json!({ "id": request.id, "stage": "installing", "received": 0, "total": null }),
        );
        let staging = work.join("staging");
        std::fs::create_dir_all(&staging)?;
        let staged = tauri::async_runtime::spawn_blocking({
            let archive = archive.clone();
            move || install::stage(&archive, &staging)
        })
        .await
        .map_err(|error| Error::Other(error.to_string()))??;

        let _guard = lock.0.lock().map_err(|_| Error::Other("Install lock poisoned".into()))?;
        let placed = install::place(&com_mojang, staged)?;
        let worlds = retarget(&com_mojang, &placed);
        let mut records = Records::load(&data_dir);
        let installed_at = chrono::Utc::now();
        for pack in &placed {
            records.set(
                &pack.uuid,
                &pack.version,
                InstallSource {
                    section: request.section.clone(),
                    id: request.id.clone(),
                    version: request.version.clone(),
                    installed_at,
                },
            );
        }
        records.save(&data_dir)?;
        Ok::<_, Error>(InstallResult { packs: placed, worlds })
    }
    .await;

    let _ = std::fs::remove_dir_all(&work);
    let _ = tauri::Emitter::emit(
        &app,
        "install-progress",
        serde_json::json!({ "id": request.id, "stage": "done", "received": 0, "total": null }),
    );
    result
}

/// Installs a pack file picked on this PC (.mcpack, .mcaddon or .zip).
#[tauri::command]
async fn install_file(
    app: AppHandle,
    lock: State<'_, InstallLock>,
    path: PathBuf,
    version_id: Option<String>,
) -> Result<InstallResult> {
    install::check_local(&path)?;
    let com_mojang = versions::com_mojang(&app, version_id.as_deref())?;
    std::fs::create_dir_all(&com_mojang)?;
    let data_dir = data_dir(&app)?;
    let work = app.path().app_cache_dir()?.join("installs").join(format!(
        "file-{}-{}",
        std::process::id(),
        chrono::Utc::now().timestamp_millis()
    ));
    std::fs::create_dir_all(&work)?;
    let staged = tauri::async_runtime::spawn_blocking({
        let work = work.clone();
        move || install::stage(&path, &work)
    })
    .await
    .map_err(|error| Error::Other(error.to_string()));
    let result = (|| {
        let staged = staged??;
        let _guard = lock
            .0
            .lock()
            .map_err(|_| Error::Other("Install lock poisoned".into()))?;
        let placed = install::place(&com_mojang, staged)?;
        let worlds = retarget(&com_mojang, &placed);
        // A file from this PC replaces whatever BedrockNexus installed before.
        let mut records = Records::load(&data_dir);
        for pack in &placed {
            records.set_from_file(&pack.uuid, &pack.version);
        }
        records.save(&data_dir)?;
        Ok::<_, Error>(InstallResult {
            packs: placed,
            worlds,
        })
    })();
    let _ = std::fs::remove_dir_all(&work);
    result
}

#[tauri::command]
async fn world_import(app: AppHandle, id: String, path: PathBuf) -> Result<String> {
    blocking(move || versions::import_world(&app, &id, &path)).await
}

#[tauri::command]
async fn world_set_pack(
    app: AppHandle,
    lock: State<'_, InstallLock>,
    id: String,
    folder: String,
    path: PathBuf,
    on: bool,
) -> Result<usize> {
    let _guard = lock
        .0
        .lock()
        .map_err(|_| Error::Other("Install lock poisoned".into()))?;
    versions::set_world_pack(&app, &id, &folder, &path, on)
}

#[tauri::command]
fn uninstall_pack(
    app: AppHandle,
    lock: State<'_, InstallLock>,
    path: PathBuf,
    version_id: Option<String>,
) -> Result<()> {
    let com_mojang = versions::com_mojang(&app, version_id.as_deref())?;
    if !packs::is_pack_dir(&com_mojang, &path) {
        return Err(Error::NotAPack);
    }
    let _guard = lock
        .0
        .lock()
        .map_err(|_| Error::Other("Install lock poisoned".into()))?;
    let linked = packs::linked_to(&path).is_some();
    let manifest = packs::read_manifest(&path);
    packs::remove_dir(&path)?;
    if let Some(manifest) = manifest.filter(|_| !linked) {
        let data_dir = data_dir(&app)?;
        let mut records = Records::load(&data_dir);
        records.remove(&manifest.uuid(), &manifest.version());
        records.save(&data_dir)?;
    }
    Ok(())
}

/// Links a creator's project into a version, so the game reads their files.
#[tauri::command]
async fn pack_link_folder(
    app: AppHandle,
    path: PathBuf,
    version_id: Option<String>,
) -> Result<Vec<String>> {
    blocking(move || {
        let lock = app.state::<InstallLock>();
        let _guard = lock
            .0
            .lock()
            .map_err(|_| Error::Other("Install lock poisoned".into()))?;
        packs::link_folder(&versions::com_mojang(&app, version_id.as_deref())?, &path)
    })
    .await
}

/// Saves a version or setup as a file to share.
#[tauri::command]
async fn share_export(
    app: AppHandle,
    id: String,
    options: versions::share::ShareOptions,
    path: PathBuf,
) -> Result<()> {
    blocking(move || versions::share::export(&app, &id, &options, &path)).await
}

#[tauri::command]
fn share_file_name(name: String) -> String {
    versions::share::file_name(&name)
}

#[tauri::command]
async fn share_read(path: PathBuf) -> Result<versions::share::SharedSetup> {
    blocking(move || versions::share::read(&path)).await
}

/// Unpacks what's inside a shared file into a version or setup.
#[tauri::command]
async fn share_add(
    app: AppHandle,
    id: String,
    path: PathBuf,
    worlds: bool,
) -> Result<versions::share::Added> {
    blocking(move || {
        let lock = app.state::<InstallLock>();
        let _guard = lock
            .0
            .lock()
            .map_err(|_| Error::Other("Install lock poisoned".into()))?;
        versions::share::add(&app, &id, &path, worlds)
    })
    .await
}

/// Other launchers' worlds, packs and mods on this PC.
#[tauri::command]
async fn import_sources() -> Result<Vec<versions::import::Source>> {
    blocking(|| Ok(versions::import::sources())).await
}

#[tauri::command]
async fn import_scan(path: PathBuf) -> Result<versions::import::Source> {
    blocking(move || versions::import::scan(&path)).await
}

#[tauri::command]
async fn import_run(
    app: AppHandle,
    id: String,
    wanted: versions::import::Wanted,
) -> Result<versions::import::Imported> {
    blocking(move || {
        let lock = app.state::<InstallLock>();
        let _guard = lock
            .0
            .lock()
            .map_err(|_| Error::Other("Install lock poisoned".into()))?;
        versions::import::run(&app, &id, &wanted)
    })
    .await
}

/// Turns a resource pack on or off for every world in a version.
#[tauri::command]
fn set_pack_global(
    app: AppHandle,
    lock: State<'_, InstallLock>,
    path: PathBuf,
    on: bool,
    version_id: Option<String>,
) -> Result<()> {
    if versions::system::game_running() {
        return Err(Error::Other(
            "Close Minecraft first; it rewrites this list while it runs.".into(),
        ));
    }
    let com_mojang = versions::com_mojang(&app, version_id.as_deref())?;
    if !packs::is_pack_dir(&com_mojang, &path) {
        return Err(Error::NotAPack);
    }
    let _guard = lock
        .0
        .lock()
        .map_err(|_| Error::Other("Install lock poisoned".into()))?;
    packs::set_global(&com_mojang, &path, on)
}

/// Global resource packs in a version, highest priority first.
#[tauri::command]
fn packs_global_order(app: AppHandle, version_id: Option<String>) -> Result<Vec<String>> {
    let com_mojang = versions::com_mojang(&app, version_id.as_deref())?;
    Ok(packs::global_order(&com_mojang))
}

/// Sets a version's global resource packs and their order in one go.
#[tauri::command]
fn packs_set_global_order(
    app: AppHandle,
    lock: State<'_, InstallLock>,
    uuids: Vec<String>,
    version_id: Option<String>,
) -> Result<()> {
    if versions::system::game_running() {
        return Err(Error::Other(
            "Close Minecraft first; it rewrites this list while it runs.".into(),
        ));
    }
    let com_mojang = versions::com_mojang(&app, version_id.as_deref())?;
    let _guard = lock
        .0
        .lock()
        .map_err(|_| Error::Other("Install lock poisoned".into()))?;
    packs::set_global_packs(&com_mojang, &uuids)
}

#[tauri::command]
async fn world_remove_pack(app: AppHandle, id: String, folder: String, uuid: String) -> Result<()> {
    blocking(move || versions::remove_world_pack(&app, &id, &folder, &uuid)).await
}

/// Opens a com.mojang folder, or shows a pack folder in Explorer.
#[tauri::command]
fn reveal_path(app: AppHandle, path: PathBuf) -> Result<()> {
    let mut roots: Vec<PathBuf> = minecraft::locations()
        .into_iter()
        .map(|location| location.com_mojang)
        .collect();
    roots.extend(versions::managed_roots(&app));
    for edition in versions::catalog::Edition::ALL {
        roots.extend(versions::data::game_root(edition));
    }
    let canonical = path.canonicalize()?;
    let is_root = roots
        .iter()
        .any(|root| root.canonicalize().is_ok_and(|root| root == canonical));
    let inside = roots.iter().any(|root| {
        root.canonicalize()
            .is_ok_and(|root| canonical.starts_with(&root))
    });
    if !inside {
        return Err(Error::NotAPack);
    }
    let opener = app.opener();
    if is_root {
        opener
            .open_path(path_string(&path), None::<&str>)
            .map_err(|error| Error::Other(error.to_string()))
    } else {
        opener
            .reveal_item_in_dir(&path)
            .map_err(|error| Error::Other(error.to_string()))
    }
}

fn path_string(path: &Path) -> String {
    path.to_string_lossy().to_string()
}

#[tauri::command]
fn account_has_session() -> bool {
    account::has_session()
}

#[tauri::command]
async fn sign_in_start(app: AppHandle) -> Result<account::SignInStart> {
    account::sign_in_start(app).await
}

#[tauri::command]
fn sign_in_cancel(app: AppHandle) {
    account::sign_in_cancel(&app)
}

#[tauri::command]
async fn sign_out(app: AppHandle) -> Result<()> {
    presence::disconnect(&app).await;
    account::sign_out(&app).await
}

#[tauri::command]
async fn me_request(
    app: AppHandle,
    method: String,
    path: String,
    body: Option<serde_json::Value>,
) -> Result<account::MeResponse> {
    account::me_request(&app, &method, &path, body).await
}

/// Joins a server in the game and lets friends see it (presence.rs).
#[tauri::command]
fn join_server(app: AppHandle, server_id: String, host: String, port: u16) -> Result<()> {
    presence::join_server(&app, &server_id, &host, port)
}

/// Sends the status again now, after sign-in or a sharing change.
#[tauri::command]
fn presence_refresh(app: AppHandle) {
    presence::refresh(&app);
}

#[tauri::command]
fn versions_overview(app: AppHandle) -> Result<versions::Overview> {
    versions::overview(&app)
}

#[tauri::command]
async fn versions_available(
    app: AppHandle,
    refresh: Option<bool>,
) -> Result<Vec<versions::catalog::AvailableVersion>> {
    versions::available(&app, refresh.unwrap_or(false)).await
}

#[tauri::command]
fn versions_installing(app: AppHandle) -> Vec<String> {
    versions::installing(&app)
}

#[tauri::command]
async fn version_install(app: AppHandle, id: String) -> Result<versions::InstalledVersion> {
    versions::install(app, id).await
}

#[tauri::command]
fn version_install_cancel(app: AppHandle, id: String) {
    versions::cancel_install(&app, &id);
}

#[tauri::command]
async fn version_launch(app: AppHandle, id: String, safe_mode: Option<bool>) -> Result<()> {
    versions::launch(&app, &id, None, safe_mode.unwrap_or(false)).await?;
    presence::refresh(&app);
    Ok(())
}

/// Opens a version and joins a server in it (for "Switch & join").
#[tauri::command]
async fn version_join(
    app: AppHandle,
    id: String,
    server_id: String,
    host: String,
    port: u16,
) -> Result<()> {
    let link = presence::checked_link(&server_id, &host, port)?;
    versions::launch(&app, &id, Some(link), false).await?;
    presence::remember_join(&app, &server_id);
    Ok(())
}

#[tauri::command]
async fn version_uninstall(app: AppHandle, id: String, delete_worlds: bool) -> Result<()> {
    tauri::async_runtime::spawn_blocking(move || versions::uninstall(&app, &id, delete_worlds))
        .await
        .map_err(|error| Error::Other(error.to_string()))?
}

#[tauri::command]
async fn versions_updates(app: AppHandle) -> Result<Vec<versions::VersionUpdate>> {
    versions::updates(&app).await
}

#[tauri::command]
async fn version_update_download(app: AppHandle, id: String) -> Result<()> {
    versions::download_update(&app, &id).await
}

#[tauri::command]
async fn version_update(app: AppHandle, id: String, keep_old: bool) -> Result<String> {
    versions::update(&app, &id, keep_old).await
}

#[tauri::command]
fn version_set_keep(app: AppHandle, id: String, keep: bool) -> Result<()> {
    versions::set_keep_version(&app, &id, keep)
}

#[tauri::command]
fn versions_set_auto_download(app: AppHandle, on: bool) -> Result<()> {
    versions::set_auto_download(&app, on)
}

#[tauri::command]
fn version_set_default(app: AppHandle, id: String) -> Result<()> {
    versions::set_default(&app, &id)
}

#[tauri::command]
fn version_set_own_data(app: AppHandle, id: String, own: bool) -> Result<()> {
    versions::set_own_data(&app, &id, own)
}

#[tauri::command]
async fn version_copy_worlds(
    app: AppHandle,
    from: String,
    to: String,
) -> Result<versions::CopyResult> {
    tauri::async_runtime::spawn_blocking(move || versions::copy_worlds(&app, &from, &to))
        .await
        .map_err(|error| Error::Other(error.to_string()))?
}

#[tauri::command]
async fn version_backup_worlds(app: AppHandle, id: String) -> Result<String> {
    tauri::async_runtime::spawn_blocking(move || versions::backup_worlds(&app, &id))
        .await
        .map_err(|error| Error::Other(error.to_string()))?
}

#[tauri::command]
fn version_open_data(app: AppHandle, id: String) -> Result<()> {
    versions::open_data(&app, &id)
}

#[tauri::command]
fn versions_open_folder(app: AppHandle) -> Result<()> {
    versions::open_versions_folder(&app)
}

/// Runs file work off the main thread.
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| Error::Other(error.to_string()))?
}

#[tauri::command]
async fn setup_create(
    app: AppHandle,
    version_id: String,
    name: String,
    copy_from: Option<String>,
) -> Result<String> {
    blocking(move || versions::create_setup(&app, &version_id, &name, copy_from.as_deref())).await
}

#[tauri::command]
fn setup_rename(app: AppHandle, id: String, name: String) -> Result<()> {
    versions::rename_setup(&app, &id, &name)
}

#[tauri::command]
async fn setup_delete(app: AppHandle, id: String, backup: bool) -> Result<Option<String>> {
    blocking(move || versions::delete_setup(&app, &id, backup)).await
}

#[tauri::command]
async fn setup_worlds(app: AppHandle, id: String) -> Result<Vec<versions::worlds::World>> {
    blocking(move || versions::list_worlds(&app, &id)).await
}

#[tauri::command]
async fn setup_world_delete(app: AppHandle, id: String, folder: String) -> Result<()> {
    blocking(move || versions::delete_world(&app, &id, &folder)).await
}

#[tauri::command]
async fn setup_world_copy(app: AppHandle, id: String, folder: String, to: String) -> Result<usize> {
    blocking(move || versions::copy_world(&app, &id, &folder, &to)).await
}

#[tauri::command]
async fn setup_templates(app: AppHandle, id: String) -> Result<Vec<versions::worlds::Template>> {
    blocking(move || versions::list_templates(&app, &id)).await
}

#[tauri::command]
async fn template_import(app: AppHandle, id: String, path: PathBuf) -> Result<String> {
    blocking(move || versions::import_template(&app, &id, &path)).await
}

#[tauri::command]
async fn template_new_world(app: AppHandle, id: String, folder: String) -> Result<String> {
    blocking(move || versions::world_from_template(&app, &id, &folder)).await
}

#[tauri::command]
async fn template_delete(app: AppHandle, id: String, folder: String) -> Result<()> {
    blocking(move || versions::delete_template(&app, &id, &folder)).await
}

#[tauri::command]
async fn setup_world_export(app: AppHandle, id: String, folder: String) -> Result<String> {
    blocking(move || versions::export_world(&app, &id, &folder)).await
}

#[tauri::command]
async fn setup_screenshots(
    app: AppHandle,
    id: String,
) -> Result<Vec<versions::worlds::Screenshot>> {
    blocking(move || versions::list_screenshots(&app, &id)).await
}

#[tauri::command]
async fn setup_screenshot(app: AppHandle, id: String, shot: String) -> Result<String> {
    blocking(move || versions::read_screenshot(&app, &id, &shot)).await
}

#[tauri::command]
async fn setup_logs(app: AppHandle, id: String) -> Result<Vec<versions::worlds::LogFile>> {
    blocking(move || versions::list_logs(&app, &id)).await
}

#[tauri::command]
async fn setup_log_read(
    app: AppHandle,
    id: String,
    name: String,
) -> Result<versions::worlds::LogText> {
    blocking(move || versions::read_log(&app, &id, &name)).await
}

// --- Modded versions ----------------------------------------------------------

#[tauri::command]
async fn modded_loaders(
    app: AppHandle,
    refresh: Option<bool>,
) -> Result<Vec<modded::levi::LoaderRelease>> {
    versions::modded::loaders(&app, refresh.unwrap_or(false)).await
}

#[tauri::command]
async fn modded_create(
    app: AppHandle,
    name: String,
    loader_version: String,
    copy_from: Option<String>,
    game_from: Option<PathBuf>,
) -> Result<String> {
    versions::modded::create(
        &app,
        &name,
        &loader_version,
        copy_from.as_deref(),
        game_from.as_deref(),
    )
    .await
}

#[tauri::command]
fn modded_rename(app: AppHandle, id: String, name: String) -> Result<()> {
    versions::modded::rename(&app, &id, &name)
}

#[tauri::command]
async fn modded_delete(app: AppHandle, id: String, backup: bool) -> Result<Option<String>> {
    blocking(move || versions::modded::delete(&app, &id, backup)).await
}

#[tauri::command]
async fn modded_repair(app: AppHandle, id: String) -> Result<()> {
    versions::modded::repair(&app, &id).await
}

#[tauri::command]
async fn modded_update(
    app: AppHandle,
    id: String,
    loader_version: String,
    mods: Vec<InstallRequest>,
) -> Result<()> {
    versions::modded::update(&app, &id, &loader_version, mods).await
}

#[tauri::command]
async fn mods_list(app: AppHandle, id: String) -> Result<Vec<modded::mods::Mod>> {
    blocking(move || versions::modded::list_mods(&app, &id)).await
}

#[tauri::command]
async fn mod_install(app: AppHandle, id: String, request: InstallRequest) -> Result<String> {
    versions::modded::install_mod(&app, &id, request).await
}

#[tauri::command]
async fn mod_install_file(app: AppHandle, id: String, path: PathBuf) -> Result<String> {
    blocking(move || versions::modded::install_mod_file(&app, &id, &path)).await
}

/// Whether a .zip from this PC is a mod, not a pack.
#[tauri::command]
async fn mod_is_file(path: PathBuf) -> Result<bool> {
    blocking(move || Ok(modded::mods::is_mod(&path))).await
}

#[tauri::command]
fn mod_set_enabled(app: AppHandle, id: String, folder: String, on: bool) -> Result<()> {
    versions::modded::set_mod_enabled(&app, &id, &folder, on)
}

#[tauri::command]
async fn mod_remove(app: AppHandle, id: String, folder: String) -> Result<()> {
    blocking(move || versions::modded::remove_mod(&app, &id, &folder)).await
}

#[tauri::command]
fn mod_config_read(app: AppHandle, id: String, folder: String, file: String) -> Result<String> {
    versions::modded::read_mod_config(&app, &id, &folder, &file)
}

#[tauri::command]
fn mod_config_write(
    app: AppHandle,
    id: String,
    folder: String,
    file: String,
    text: String,
) -> Result<()> {
    versions::modded::write_mod_config(&app, &id, &folder, &file, &text)
}

#[tauri::command]
fn mod_open_folder(app: AppHandle, id: String, folder: String) -> Result<()> {
    let path = versions::modded::mod_folder(&app, &id, &folder)?;
    app.opener()
        .open_path(versions::system::plain(&path), None::<&str>)
        .map_err(|error| Error::Other(error.to_string()))
}

/// Opens the window when something in the tray needs an answer.
#[tauri::command]
fn app_show(app: AppHandle) {
    settings::show_window(&app);
}

#[tauri::command]
fn app_settings(app: AppHandle) -> settings::AppSettings {
    settings::get(&app)
}

#[tauri::command]
fn app_settings_set(app: AppHandle, change: settings::Change) -> Result<settings::AppSettings> {
    settings::set(&app, change)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // First, so a second copy hands over its link and stops right away.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            settings::show_window(app);
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .args([settings::HIDDEN])
                .build(),
        )
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(InstallLock::default())
        .manage(account::AccountState::default())
        .manage(presence::PresenceState::default())
        .manage(versions::VersionsState::default())
        .manage(settings::SettingsState::default())
        .manage(discord::DiscordState::default())
        .on_window_event(settings::on_window_event)
        .setup(|app| {
            let handle = app.handle().clone();
            tauri::async_runtime::spawn_blocking(move || versions::restore_main(&handle));
            tauri::async_runtime::spawn(presence::run(app.handle().clone()));
            // Only the installer registers links, so do it for `tauri dev` too.
            #[cfg(debug_assertions)]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                let _ = app.deep_link().register_all();
            }
            settings::setup(app.handle())?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            find_minecraft,
            list_installed,
            install_release,
            list_installed_everywhere,
            install_file,
            world_import,
            world_set_pack,
            world_remove_pack,
            packs_global_order,
            packs_set_global_order,
            uninstall_pack,
            reveal_path,
            account_has_session,
            sign_in_start,
            sign_in_cancel,
            sign_out,
            me_request,
            join_server,
            presence_refresh,
            set_pack_global,
            pack_link_folder,
            share_export,
            share_file_name,
            share_read,
            share_add,
            import_sources,
            import_scan,
            import_run,
            versions_overview,
            versions_available,
            versions_installing,
            version_install,
            version_install_cancel,
            version_launch,
            version_join,
            version_uninstall,
            versions_updates,
            version_update_download,
            version_update,
            version_set_keep,
            versions_set_auto_download,
            version_set_default,
            version_set_own_data,
            version_copy_worlds,
            version_backup_worlds,
            version_open_data,
            versions_open_folder,
            setup_create,
            setup_rename,
            setup_delete,
            setup_worlds,
            setup_world_delete,
            setup_world_copy,
            setup_templates,
            template_import,
            template_new_world,
            template_delete,
            setup_world_export,
            setup_screenshots,
            setup_screenshot,
            setup_logs,
            setup_log_read,
            modded_loaders,
            modded_create,
            modded_rename,
            modded_delete,
            modded_repair,
            modded_update,
            mods_list,
            mod_install,
            mod_install_file,
            mod_is_file,
            mod_set_enabled,
            mod_remove,
            mod_config_read,
            mod_config_write,
            mod_open_folder,
            app_show,
            app_settings,
            app_settings_set,
        ])
        .build(tauri::generate_context!())
        .expect("error while building BedrockNexus")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                // Friends see the person go offline now, not minutes later.
                tauri::async_runtime::block_on(async {
                    let _ = tokio::time::timeout(
                        std::time::Duration::from_secs(3),
                        presence::disconnect(app),
                    )
                    .await;
                });
            }
        });
}
