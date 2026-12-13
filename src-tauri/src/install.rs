//! Downloads a release from BedrockNexus, checks it, and unpacks its packs
//! into com.mojang.

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

use crate::error::{Error, Result};
use crate::packs::{Manifest, PackKind};

/// Only BedrockNexus download routes are accepted. They redirect to the file.
pub const API_ORIGIN: &str = match option_env!("BEDROCKNEXUS_API_URL") {
    Some(url) => url,
    None => "https://api.bedrocknexus.com",
};

const MAX_DOWNLOAD_BYTES: u64 = 1024 * 1024 * 1024;
const MAX_UNPACKED_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const MAX_ENTRIES: usize = 50_000;
/// An .mcaddon holds .mcpack files; nothing nests deeper than that.
const MAX_NESTING: u8 = 2;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallRequest {
    pub section: String,
    pub id: String,
    pub version: String,
    pub download_url: String,
    pub sha256: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress<'a> {
    id: &'a str,
    stage: &'a str,
    received: u64,
    total: Option<u64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledPackSummary {
    pub uuid: String,
    /// The manifest version, as `1.2.3`.
    pub version: String,
    pub name: String,
    pub kind: PackKind,
    pub path: PathBuf,
    #[serde(skip)]
    pub version_array: Vec<serde_json::Value>,
}

#[derive(Debug, Serialize)]
pub struct InstallResult {
    pub packs: Vec<InstalledPackSummary>,
    /// Worlds whose pack lists now point at the version installed.
    pub worlds: usize,
}

fn emit(app: &AppHandle, id: &str, stage: &str, received: u64, total: Option<u64>) {
    let _ = app.emit(
        "install-progress",
        Progress {
            id,
            stage,
            received,
            total,
        },
    );
}

/// Takes a finished or failed install off the screen.
pub fn finished(app: &AppHandle, id: &str) {
    emit(app, id, "done", 0, None);
}

/// A pack file picked on this PC: a real file, of a pack type, not huge.
pub fn check_local(path: &Path) -> Result<()> {
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_default();
    let lower = name.to_ascii_lowercase();
    if ![".mcpack", ".mcaddon", ".zip"]
        .iter()
        .any(|ext| lower.ends_with(ext))
    {
        return Err(Error::Other(format!(
            "{name} isn't a pack. Add .mcpack, .mcaddon or .zip files."
        )));
    }
    let meta = std::fs::metadata(path)?;
    if !meta.is_file() {
        return Err(Error::Other(format!("{name} isn't a file.")));
    }
    if meta.len() > MAX_DOWNLOAD_BYTES {
        return Err(Error::TooLarge);
    }
    Ok(())
}

pub fn check_url(url: &str) -> Result<()> {
    let prefix = format!("{API_ORIGIN}/v1/");
    if url.starts_with(&prefix) && !url.contains("..") {
        Ok(())
    } else {
        Err(Error::UntrustedUrl)
    }
}

/// Streams the file to `dest`, returning its SHA-256 in lowercase hex.
pub async fn download(app: &AppHandle, request: &InstallRequest, dest: &Path) -> Result<String> {
    check_url(&request.download_url)?;
    let client = reqwest::Client::builder()
        .user_agent(concat!("BedrockNexus-App/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(15))
        .build()?;
    let response = client
        .get(&request.download_url)
        .send()
        .await?
        .error_for_status()?;

    let total = response.content_length();
    if total.is_some_and(|size| size > MAX_DOWNLOAD_BYTES) {
        return Err(Error::TooLarge);
    }

    let mut file = tokio::fs::File::create(dest).await?;
    let mut hasher = Sha256::new();
    let mut received: u64 = 0;
    let mut last_emit = Instant::now();
    let mut stream = response.bytes_stream();
    emit(app, &request.id, "downloading", 0, total);

    while let Some(chunk) = stream.next().await {
        let chunk = chunk?;
        received += chunk.len() as u64;
        if received > MAX_DOWNLOAD_BYTES {
            return Err(Error::TooLarge);
        }
        hasher.update(&chunk);
        tokio::io::AsyncWriteExt::write_all(&mut file, &chunk).await?;
        if last_emit.elapsed() > Duration::from_millis(100) {
            emit(app, &request.id, "downloading", received, total);
            last_emit = Instant::now();
        }
    }
    tokio::io::AsyncWriteExt::flush(&mut file).await?;
    emit(app, &request.id, "verifying", received, total);
    Ok(hex::encode(&hasher.finalize()[..]))
}

pub fn verify(expected: Option<&str>, actual: &str) -> Result<()> {
    match expected {
        Some(expected) if !expected.trim().eq_ignore_ascii_case(actual) => {
            Err(Error::ChecksumMismatch)
        }
        _ => Ok(()),
    }
}

/// A pack unpacked into the staging folder, ready to move into com.mojang.
#[derive(Debug)]
pub struct StagedPack {
    pub manifest: Manifest,
    pub kind: PackKind,
    pub dir: PathBuf,
}

struct Budget {
    bytes: u64,
    entries: usize,
}

fn is_archive(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    [".mcpack", ".mcaddon", ".zip", ".mctemplate"]
        .iter()
        .any(|ext| lower.ends_with(ext))
}

/// The folder holding `manifest.json`, as a `/`-separated prefix ("" for the root).
fn manifest_prefix(path: &Path) -> Option<String> {
    if !path
        .file_name()?
        .to_str()?
        .eq_ignore_ascii_case("manifest.json")
    {
        return None;
    }
    let parent = path.parent()?;
    let prefix = parent
        .components()
        .map(|part| part.as_os_str().to_string_lossy().to_string())
        .collect::<Vec<_>>()
        .join("/");
    Some(prefix)
}

fn relative_to<'a>(path: &'a str, prefix: &str) -> Option<&'a str> {
    if prefix.is_empty() {
        Some(path)
    } else {
        path.strip_prefix(prefix)?.strip_prefix('/')
    }
}

/// Unpacks every pack in the archive at `archive_path` into `staging`.
pub fn stage(archive_path: &Path, staging: &Path) -> Result<Vec<StagedPack>> {
    let mut budget = Budget {
        bytes: 0,
        entries: 0,
    };
    let mut packs = Vec::new();
    stage_archive(archive_path, staging, 0, &mut budget, &mut packs)?;
    if packs.is_empty() {
        return Err(Error::NoPacks);
    }
    Ok(packs)
}

fn stage_archive(
    archive_path: &Path,
    staging: &Path,
    depth: u8,
    budget: &mut Budget,
    packs: &mut Vec<StagedPack>,
) -> Result<()> {
    let mut archive = zip::ZipArchive::new(File::open(archive_path)?)?;
    budget.entries += archive.len();
    if budget.entries > MAX_ENTRIES {
        return Err(Error::TooLarge);
    }

    // Safe paths only: enclosed_name() drops absolute paths and `..`.
    let mut names: Vec<Option<String>> = Vec::with_capacity(archive.len());
    for index in 0..archive.len() {
        let entry = archive.by_index(index)?;
        let name = entry
            .enclosed_name()
            .filter(|_| !entry.is_symlink())
            .map(|path| {
                path.components()
                    .map(|part| part.as_os_str().to_string_lossy().to_string())
                    .collect::<Vec<_>>()
                    .join("/")
            });
        names.push(name);
    }

    // Pack roots are folders with a manifest.json, outermost first.
    let mut roots: Vec<(String, Manifest, PackKind)> = Vec::new();
    let mut manifest_entries: Vec<(usize, String)> = names
        .iter()
        .enumerate()
        .filter_map(|(index, name)| {
            let prefix = manifest_prefix(Path::new(name.as_ref()?))?;
            Some((index, prefix))
        })
        .collect();
    manifest_entries
        .sort_by_key(|(_, prefix)| prefix.matches('/').count() + !prefix.is_empty() as usize);
    for (index, prefix) in manifest_entries {
        let inside_other = roots
            .iter()
            .any(|(root, _, _)| relative_to(&prefix, root).is_some() && *root != prefix);
        if inside_other {
            continue;
        }
        let mut text = String::new();
        archive
            .by_index(index)?
            .take(1024 * 1024)
            .read_to_string(&mut text)
            .map_err(|error| Error::InvalidArchive(error.to_string()))?;
        let Some(manifest) = Manifest::parse(&text) else {
            continue;
        };
        let Some(kind) = manifest.kind() else {
            continue;
        };
        roots.push((prefix, manifest, kind));
    }

    for (root, manifest, kind) in roots {
        let dir = staging.join(format!("{}-{}", packs.len(), manifest.uuid()));
        std::fs::create_dir_all(&dir)?;
        for (index, name) in names.iter().enumerate() {
            let Some(name) = name else { continue };
            let Some(relative) = relative_to(name, &root) else {
                continue;
            };
            if relative.is_empty() {
                continue;
            }
            let mut entry = archive.by_index(index)?;
            let target = dir.join(relative);
            if entry.is_dir() {
                std::fs::create_dir_all(&target)?;
                continue;
            }
            if let Some(parent) = target.parent() {
                std::fs::create_dir_all(parent)?;
            }
            let remaining = MAX_UNPACKED_BYTES.saturating_sub(budget.bytes);
            let mut out = File::create(&target)?;
            let written = std::io::copy(&mut (&mut entry).take(remaining + 1), &mut out)?;
            out.flush()?;
            budget.bytes += written;
            if budget.bytes > MAX_UNPACKED_BYTES {
                return Err(Error::TooLarge);
            }
        }
        packs.push(StagedPack {
            manifest,
            kind,
            dir,
        });
    }

    // An .mcaddon is a zip of .mcpack files.
    if depth + 1 < MAX_NESTING {
        for (index, name) in names.iter().enumerate() {
            let Some(name) = name else { continue };
            if !is_archive(name) {
                continue;
            }
            let nested = staging.join(format!("nested-{depth}-{index}.zip"));
            {
                let mut entry = archive.by_index(index)?;
                let remaining = MAX_UNPACKED_BYTES.saturating_sub(budget.bytes);
                let mut out = File::create(&nested)?;
                budget.bytes += std::io::copy(&mut (&mut entry).take(remaining + 1), &mut out)?;
                if budget.bytes > MAX_UNPACKED_BYTES {
                    return Err(Error::TooLarge);
                }
            }
            let result = stage_archive(&nested, staging, depth + 1, budget, packs);
            let _ = std::fs::remove_file(&nested);
            result?;
        }
    }

    Ok(())
}

/// A readable, unique folder name: "Cool Pack_a1b2c3d4".
pub fn folder_name(manifest: &Manifest) -> String {
    let mut name = String::new();
    let mut chars = manifest.header.name.chars();
    while let Some(c) = chars.next() {
        if c == '§' {
            chars.next();
        } else if c.is_alphanumeric() || c == ' ' || c == '-' || c == '_' {
            name.push(c);
        }
    }
    let mut name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    if name.is_empty() || name == "pack.name" {
        name = "pack".to_string();
    }
    let name: String = name.chars().take(48).collect();
    let uuid = manifest.uuid();
    format!("{}_{}", name.trim(), &uuid[..uuid.len().min(8)])
}

fn move_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    if std::fs::rename(from, to).is_ok() {
        return Ok(());
    }
    // Different drive: copy, then remove the staged copy.
    copy_dir(from, to)?;
    std::fs::remove_dir_all(from)
}

pub(crate) fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir(&entry.path(), &target)?;
        } else {
            std::fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

/// Moves staged packs into com.mojang, replacing older copies of the same pack.
pub fn place(com_mojang: &Path, staged: Vec<StagedPack>) -> Result<Vec<InstalledPackSummary>> {
    let mut placed = Vec::new();
    for pack in staged {
        let uuid = pack.manifest.uuid();
        let parent = com_mojang.join(pack.kind.install_dir());
        std::fs::create_dir_all(&parent)?;

        // Remove any folder that already holds this pack (an update).
        if let Ok(entries) = std::fs::read_dir(&parent) {
            for entry in entries.flatten() {
                let dir = entry.path();
                if dir.is_dir()
                    && crate::packs::read_manifest(&dir)
                        .is_some_and(|existing| existing.uuid() == uuid)
                {
                    std::fs::remove_dir_all(&dir)?;
                }
            }
        }

        let target = parent.join(folder_name(&pack.manifest));
        if target.exists() {
            std::fs::remove_dir_all(&target)?;
        }
        move_dir(&pack.dir, &target)?;
        placed.push(InstalledPackSummary {
            name: pack.manifest.header.name.clone(),
            kind: pack.kind,
            path: target,
            version: pack.manifest.version(),
            version_array: pack.manifest.version_array(),
            uuid,
        });
    }
    Ok(placed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use zip::write::SimpleFileOptions;

    fn manifest(name: &str, uuid: &str, module: &str) -> String {
        format!(
            r#"{{ "format_version": 2, "header": {{ "name": "{name}", "uuid": "{uuid}", "version": [1, 0, 0] }},
               "modules": [{{ "type": "{module}", "uuid": "00000000-0000-4000-8000-00000000000f", "version": [1, 0, 0] }}] }}"#
        )
    }

    fn zip_bytes(files: &[(&str, &[u8])]) -> Vec<u8> {
        let mut buffer = std::io::Cursor::new(Vec::new());
        {
            let mut writer = zip::ZipWriter::new(&mut buffer);
            for (name, data) in files {
                writer
                    .start_file(*name, SimpleFileOptions::default())
                    .unwrap();
                writer.write_all(data).unwrap();
            }
            writer.finish().unwrap();
        }
        buffer.into_inner()
    }

    #[test]
    fn rejects_urls_outside_the_api() {
        assert!(check_url("https://evil.example/v1/addons/x/releases/1/download").is_err());
        assert!(check_url(&format!("{API_ORIGIN}/v1/addons/x/releases/1/download")).is_ok());
        assert!(check_url(&format!("{API_ORIGIN}/v1/../admin")).is_err());
    }

    #[test]
    fn checksum_mismatch_is_an_error() {
        assert!(verify(Some("ABC"), "abc").is_ok());
        assert!(verify(Some("abd"), "abc").is_err());
        assert!(verify(None, "abc").is_ok());
    }

    #[test]
    fn stages_an_mcaddon_with_nested_mcpacks() {
        let temp = tempfile::tempdir().unwrap();
        let bp = manifest("Behavior", "11111111-0000-4000-8000-000000000001", "data");
        let rp = manifest(
            "Resources",
            "22222222-0000-4000-8000-000000000002",
            "resources",
        );
        let bp_pack = zip_bytes(&[("manifest.json", bp.as_bytes()), ("entities/a.json", b"{}")]);
        let rp_pack = zip_bytes(&[
            ("RP/manifest.json", rp.as_bytes()),
            ("RP/textures/a.png", b"png"),
        ]);
        let addon = zip_bytes(&[("bp.mcpack", &bp_pack), ("rp.mcpack", &rp_pack)]);
        let archive = temp.path().join("addon.mcaddon");
        std::fs::write(&archive, addon).unwrap();
        let staging = temp.path().join("staging");
        std::fs::create_dir_all(&staging).unwrap();

        let staged = stage(&archive, &staging).unwrap();
        assert_eq!(staged.len(), 2);
        let behavior = staged
            .iter()
            .find(|p| p.kind == PackKind::Behavior)
            .unwrap();
        assert!(behavior.dir.join("entities/a.json").exists());
        let resource = staged
            .iter()
            .find(|p| p.kind == PackKind::Resource)
            .unwrap();
        assert!(resource.dir.join("textures/a.png").exists());
        assert!(resource.dir.join("manifest.json").exists());

        let com_mojang = temp.path().join("com.mojang");
        let placed = place(&com_mojang, staged).unwrap();
        assert_eq!(placed.len(), 2);
        assert!(
            com_mojang
                .join("behavior_packs/Behavior_11111111/manifest.json")
                .exists()
        );
        assert!(
            com_mojang
                .join("resource_packs/Resources_22222222/textures/a.png")
                .exists()
        );
    }

    #[test]
    fn skips_entries_that_escape_the_folder() {
        let temp = tempfile::tempdir().unwrap();
        let rp = manifest("Pack", "33333333-0000-4000-8000-000000000003", "resources");
        let pack = zip_bytes(&[("manifest.json", rp.as_bytes()), ("../evil.txt", b"x")]);
        let archive = temp.path().join("pack.mcpack");
        std::fs::write(&archive, pack).unwrap();
        let staging = temp.path().join("staging");
        std::fs::create_dir_all(&staging).unwrap();

        let staged = stage(&archive, &staging).unwrap();
        assert_eq!(staged.len(), 1);
        assert!(!temp.path().join("evil.txt").exists());
    }

    #[test]
    fn a_zip_without_packs_is_rejected() {
        let temp = tempfile::tempdir().unwrap();
        let archive = temp.path().join("empty.zip");
        std::fs::write(&archive, zip_bytes(&[("readme.txt", b"hi")])).unwrap();
        let staging = temp.path().join("staging");
        std::fs::create_dir_all(&staging).unwrap();
        assert!(matches!(stage(&archive, &staging), Err(Error::NoPacks)));
    }
}
