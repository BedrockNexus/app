mod account;
mod error;
mod install;
mod minecraft;
mod packs;
mod presence;
mod records;
mod servers;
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
        let mut records = Records::load(&data_dir);
        let installed_at = chrono::Utc::now();
        for pack in &placed {
            records.set(
                pack.uuid.clone(),
                InstallSource {
                    section: request.section.clone(),
                    id: request.id.clone(),
                    version: request.version.clone(),
                    installed_at,
                },
            );
        }
        records.save(&data_dir)?;
        Ok::<_, Error>(InstallResult { packs: placed })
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
    let uuid = packs::read_manifest(&path).map(|manifest| manifest.uuid());
    std::fs::remove_dir_all(&path)?;
    if let Some(uuid) = uuid {
        let data_dir = data_dir(&app)?;
        let mut records = Records::load(&data_dir);
        records.remove(&uuid);
        records.save(&data_dir)?;
    }
    Ok(())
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

/// Opens a com.mojang folder, or shows a pack folder in Explorer.
#[tauri::command]
fn reveal_path(app: AppHandle, path: PathBuf) -> Result<()> {
    let mut roots: Vec<PathBuf> = minecraft::locations()
        .into_iter()
        .map(|location| location.com_mojang)
        .collect();
    roots.extend(versions::managed_roots(&app));
    roots.extend(servers::managed_roots(&app));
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
async fn version_launch(app: AppHandle, id: String) -> Result<()> {
    versions::launch(&app, &id, None).await?;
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
    versions::launch(&app, &id, Some(link)).await?;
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
fn version_set_default(app: AppHandle, id: String) -> Result<()> {
    versions::set_default(&app, &id)
}

#[tauri::command]
fn version_set_own_data(app: AppHandle, id: String, own: bool) -> Result<()> {
    versions::set_own_data(&app, &id, own)
}

#[tauri::command]
async fn version_copy_worlds(app: AppHandle, from: String, to: String) -> Result<usize> {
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
async fn setup_world_copy(app: AppHandle, id: String, folder: String, to: String) -> Result<()> {
    blocking(move || versions::copy_world(&app, &id, &folder, &to)).await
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

/// Opens a version and joins a server running on this PC.
#[tauri::command]
async fn version_join_local(app: AppHandle, id: String, port: u16) -> Result<()> {
    if port < 1024 {
        return Err(Error::Other("That port isn't valid.".into()));
    }
    versions::launch(&app, &id, Some(presence::connect_link("127.0.0.1", port))).await?;
    presence::refresh(&app);
    Ok(())
}

/// This PC's address on the local network, for friends on the same Wi-Fi.
/// Connecting a UDP socket sends nothing; it only picks the route.
#[tauri::command]
fn local_ip() -> Option<String> {
    let socket = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("8.8.8.8:80").ok()?;
    socket.local_addr().ok().map(|address| address.ip().to_string())
}

#[tauri::command]
fn servers_list(app: AppHandle) -> Result<Vec<servers::ServerInfo>> {
    servers::list(&app)
}

#[tauri::command]
fn server_get(app: AppHandle, id: String) -> Result<servers::ServerInfo> {
    servers::get(&app, &id)
}

#[tauri::command]
async fn server_latest(app: AppHandle) -> Result<servers::bds::Latest> {
    servers::latest(&app).await
}

/// The server build that matches a game version, if Mojang still has it.
#[tauri::command]
async fn server_find_version(
    edition: versions::catalog::Edition,
    version: String,
) -> Result<Option<String>> {
    servers::bds::find(edition, &version).await
}

#[tauri::command]
async fn server_create(
    app: AppHandle,
    create_id: String,
    request: servers::CreateRequest,
) -> Result<servers::ServerInfo> {
    servers::create(app, create_id, request).await
}

#[tauri::command]
async fn server_start(app: AppHandle, id: String) -> Result<()> {
    servers::start(app, &id).await
}

#[tauri::command]
async fn server_stop(app: AppHandle, id: String) -> Result<()> {
    servers::stop(&app, &id).await
}

#[tauri::command]
async fn server_command(app: AppHandle, id: String, line: String) -> Result<()> {
    servers::command(&app, &id, &line).await
}

#[tauri::command]
fn server_console(app: AppHandle, id: String) -> Vec<servers::LogLine> {
    servers::console(&app, &id)
}

#[tauri::command]
fn server_settings(app: AppHandle, id: String) -> Result<Vec<(String, String)>> {
    servers::settings(&app, &id)
}

#[tauri::command]
fn server_set_settings(app: AppHandle, id: String, changes: Vec<(String, String)>) -> Result<()> {
    servers::set_settings(&app, &id, changes)
}

#[tauri::command]
fn server_open_folder(app: AppHandle, id: String) -> Result<()> {
    servers::open_folder(&app, &id)
}

#[tauri::command]
async fn server_delete(app: AppHandle, id: String) -> Result<()> {
    blocking(move || servers::delete(&app, &id)).await
}

#[tauri::command]
fn server_backups(app: AppHandle, id: String) -> Result<Vec<servers::Backup>> {
    servers::backups(&app, &id)
}

#[tauri::command]
async fn server_backup(app: AppHandle, id: String) -> Result<String> {
    blocking(move || servers::backup(&app, &id)).await
}

#[tauri::command]
async fn server_restore(app: AppHandle, id: String, name: String) -> Result<()> {
    blocking(move || servers::restore(&app, &id, &name)).await
}

#[tauri::command]
fn server_delete_backup(app: AppHandle, id: String, name: String) -> Result<()> {
    servers::delete_backup(&app, &id, &name)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(InstallLock::default())
        .manage(account::AccountState::default())
        .manage(presence::PresenceState::default())
        .manage(versions::VersionsState::default())
        .manage(servers::ServersState::default())
        .setup(|app| {
            let handle = app.handle().clone();
            tauri::async_runtime::spawn_blocking(move || versions::restore_main(&handle));
            tauri::async_runtime::spawn(presence::run(app.handle().clone()));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            find_minecraft,
            list_installed,
            install_release,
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
            versions_overview,
            versions_available,
            versions_installing,
            version_install,
            version_install_cancel,
            version_launch,
            version_join,
            version_uninstall,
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
            setup_world_export,
            setup_screenshots,
            setup_screenshot,
            setup_logs,
            setup_log_read,
            version_join_local,
            local_ip,
            servers_list,
            server_get,
            server_latest,
            server_find_version,
            server_create,
            server_start,
            server_stop,
            server_command,
            server_console,
            server_settings,
            server_set_settings,
            server_open_folder,
            server_delete,
            server_backups,
            server_backup,
            server_restore,
            server_delete_backup,
        ])
        .build(tauri::generate_context!())
        .expect("error while building BedrockNexus")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                // Friends see the person go offline now, not minutes later.
                tauri::async_runtime::block_on(async {
                    // Servers save their worlds before the app goes.
                    servers::stop_all(app).await;
                    let _ = tokio::time::timeout(
                        std::time::Duration::from_secs(3),
                        presence::disconnect(app),
                    )
                    .await;
                });
            }
        });
}
