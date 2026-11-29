mod account;
mod error;
mod install;
mod minecraft;
mod packs;
mod presence;
mod records;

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
async fn list_installed(app: AppHandle) -> Result<Vec<packs::InstalledPack>> {
    let data_dir = data_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let Ok(com_mojang) = minecraft::primary() else {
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
) -> Result<InstallResult> {
    install::check_url(&request.download_url)?;
    let com_mojang = minecraft::primary()?;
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
fn uninstall_pack(app: AppHandle, lock: State<'_, InstallLock>, path: PathBuf) -> Result<()> {
    let com_mojang = minecraft::primary()?;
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

/// Opens a com.mojang folder, or shows a pack folder in Explorer.
#[tauri::command]
fn reveal_path(app: AppHandle, path: PathBuf) -> Result<()> {
    let known = minecraft::locations();
    let canonical = path.canonicalize()?;
    let is_root = known.iter().any(|location| {
        location
            .com_mojang
            .canonicalize()
            .is_ok_and(|root| root == canonical)
    });
    let inside = known.iter().any(|location| {
        location
            .com_mojang
            .canonicalize()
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(InstallLock::default())
        .manage(account::AccountState::default())
        .manage(presence::PresenceState::default())
        .setup(|app| {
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
