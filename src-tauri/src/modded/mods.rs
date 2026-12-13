//! The mods in a modded version: `mods/<name>/manifest.json` plus a DLL.
//! A mod that's off moves to `mods-off`, where LeviLamina doesn't look, with
//! its settings and data. Safe mode moves them all there for one launch.

use std::collections::BTreeMap;
use std::fs::File;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use super::levi::inside;
use crate::error::{Error, Result};

const ON: &str = "mods";
const OFF: &str = "mods-off";
/// LeviLamina itself is a folder in `mods` too, but not a mod to manage.
pub const LOADER: &str = "LeviLamina";
const RECORD: &str = "bedrocknexus-mods.json";
/// Folders a mod keeps its own files in, carried over by an update.
const KEPT: [&str; 3] = ["config", "data", "logs"];
const MAX_UNPACKED: u64 = 1024 * 1024 * 1024;
const MAX_ENTRIES: usize = 20_000;
const MAX_CONFIG: u64 = 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModSource {
    pub id: String,
    pub version: String,
    pub installed_at: DateTime<Utc>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Record {
    /// Mods installed from BedrockNexus, by folder.
    sources: BTreeMap<String, ModSource>,
    /// Mods safe mode turned off, to turn back on afterwards.
    safe_mode: Vec<String>,
}

impl Record {
    fn load(root: &Path) -> Record {
        std::fs::read(root.join(RECORD))
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    fn save(&self, root: &Path) -> Result<()> {
        let temp = root.join(format!("{RECORD}.tmp"));
        std::fs::write(
            &temp,
            serde_json::to_vec_pretty(self).map_err(|e| Error::Other(e.to_string()))?,
        )?;
        std::fs::rename(temp, root.join(RECORD))?;
        Ok(())
    }
}

#[derive(Debug, Clone, Deserialize)]
struct Need {
    name: String,
}

#[derive(Debug, Clone, Deserialize)]
struct Manifest {
    name: String,
    #[serde(default)]
    entry: String,
    #[serde(default, rename = "type")]
    kind: String,
    #[serde(default)]
    version: String,
    platform: Option<String>,
    author: Option<String>,
    description: Option<String>,
    #[serde(default)]
    dependencies: Vec<Need>,
}

fn parse_manifest(text: &str) -> Option<Manifest> {
    json5::from_str(text.trim_start_matches('\u{feff}')).ok()
}

fn read_manifest(folder: &Path) -> Option<Manifest> {
    parse_manifest(&std::fs::read_to_string(folder.join("manifest.json")).ok()?)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Mod {
    pub folder: String,
    pub name: String,
    pub version: String,
    pub author: Option<String>,
    pub description: Option<String>,
    pub enabled: bool,
    /// Mods it needs that aren't here, or are off.
    pub missing: Vec<String>,
    /// Set when it was installed from BedrockNexus.
    pub source: Option<ModSource>,
    /// Settings files, relative to the mod's folder.
    pub configs: Vec<String>,
}

fn folders(root: &Path, side: &str) -> Vec<(String, PathBuf)> {
    let mut found: Vec<_> = std::fs::read_dir(root.join(side))
        .into_iter()
        .flatten()
        .filter_map(|entry| entry.ok())
        .filter(|entry| entry.path().is_dir())
        .map(|entry| {
            (
                entry.file_name().to_string_lossy().into_owned(),
                entry.path(),
            )
        })
        .filter(|(name, _)| !name.eq_ignore_ascii_case(LOADER))
        .collect();
    found.sort_by_key(|(name, _)| name.to_lowercase());
    found
}

pub fn list(root: &Path) -> Vec<Mod> {
    let record = Record::load(root);
    let mut mods = Vec::new();
    let mut needs = Vec::new();
    for (side, enabled) in [(ON, true), (OFF, false)] {
        for (folder, path) in folders(root, side) {
            let Some(manifest) = read_manifest(&path) else {
                continue;
            };
            needs.push(manifest.dependencies);
            mods.push(Mod {
                source: record.sources.get(&folder).cloned(),
                configs: configs(&path),
                folder,
                name: manifest.name,
                version: manifest.version,
                author: manifest.author,
                description: manifest.description,
                enabled,
                missing: Vec::new(),
            });
        }
    }
    let on: Vec<String> = mods
        .iter()
        .filter(|item| item.enabled)
        .map(|item| item.name.to_lowercase())
        .collect();
    for (item, needs) in mods.iter_mut().zip(needs) {
        item.missing = needs
            .into_iter()
            .map(|need| need.name)
            .filter(|name| !name.eq_ignore_ascii_case(LOADER) && !on.contains(&name.to_lowercase()))
            .collect();
    }
    mods.sort_by_key(|item| item.name.to_lowercase());
    mods
}

/// A mod's folder and whether it's on. `folder` must be a plain name.
fn find(root: &Path, folder: &str) -> Result<(PathBuf, bool)> {
    let gone = || Error::Other("That mod isn't installed any more.".into());
    if folder.is_empty() || folder.contains(['/', '\\', ':']) || folder.starts_with('.') {
        return Err(gone());
    }
    for (side, on) in [(ON, true), (OFF, false)] {
        let path = root.join(side).join(folder);
        if path.is_dir() {
            return Ok((path, on));
        }
    }
    Err(gone())
}

fn managed(folder: &str) -> Result<()> {
    if folder.eq_ignore_ascii_case(LOADER) {
        return Err(Error::Other(
            "LeviLamina loads the other mods, so it stays on.".into(),
        ));
    }
    Ok(())
}

pub fn set_enabled(root: &Path, folder: &str, on: bool) -> Result<()> {
    managed(folder)?;
    let (path, is_on) = find(root, folder)?;
    if is_on != on {
        let side = root.join(if on { ON } else { OFF });
        std::fs::create_dir_all(&side)?;
        std::fs::rename(path, side.join(folder))?;
    }
    Ok(())
}

pub fn remove(root: &Path, folder: &str) -> Result<()> {
    managed(folder)?;
    std::fs::remove_dir_all(find(root, folder)?.0)?;
    let mut record = Record::load(root);
    record.sources.remove(folder);
    record.safe_mode.retain(|name| name != folder);
    record.save(root)
}

// --- Safe mode ----------------------------------------------------------------

/// Turns every mod off for the next launch, remembering which were on.
pub fn enter_safe_mode(root: &Path) -> Result<()> {
    let mut record = Record::load(root);
    for (folder, _) in folders(root, ON) {
        if !record.safe_mode.contains(&folder) {
            record.safe_mode.push(folder);
        }
    }
    // Written down first, so a crash half way can still be undone.
    record.save(root)?;
    for folder in &record.safe_mode {
        if find(root, folder).is_ok() {
            set_enabled(root, folder, false)?;
        }
    }
    Ok(())
}

/// Turns the mods safe mode switched off back on.
pub fn leave_safe_mode(root: &Path) -> Result<()> {
    let mut record = Record::load(root);
    if record.safe_mode.is_empty() {
        return Ok(());
    }
    for folder in &record.safe_mode {
        if find(root, folder).is_ok() {
            set_enabled(root, folder, true)?;
        }
    }
    record.safe_mode.clear();
    record.save(root)
}

// --- Installing ---------------------------------------------------------------

/// A folder name Windows accepts, or None for a name that isn't usable as one.
fn folder_name(name: &str) -> Option<String> {
    let name = name.trim();
    let ok = !name.is_empty()
        && name.chars().count() <= 80
        && !name.starts_with('.')
        && !name.ends_with('.')
        && !name.eq_ignore_ascii_case(LOADER)
        && name
            .chars()
            .all(|c| !c.is_control() && !r#"<>:"/\|?*"#.contains(c));
    ok.then(|| name.to_string())
}

fn not_a_mod() -> Error {
    Error::Other("This file isn't a LeviLamina mod.".into())
}

/// A mod's manifest, and the folder in the ZIP it's in ("" at the top).
fn manifest_in(zip: &mut zip::ZipArchive<File>) -> Result<(Manifest, String)> {
    if zip.len() > MAX_ENTRIES {
        return Err(Error::TooLarge);
    }

    // The manifest is at the top, or in one folder.
    let mut top: Option<(usize, String)> = None;
    for index in 0..zip.len() {
        let entry = zip.by_index(index)?;
        let name = entry.name()?.replace('\\', "/");
        let prefix = if name == "manifest.json" {
            String::new()
        } else {
            match name.strip_suffix("/manifest.json") {
                Some(folder) if !folder.contains('/') => format!("{folder}/"),
                _ => continue,
            }
        };
        if top
            .as_ref()
            .is_none_or(|(_, found)| prefix.len() < found.len())
        {
            top = Some((index, prefix));
        }
    }
    let (index, prefix) = top.ok_or_else(not_a_mod)?;
    let mut text = String::new();
    zip.by_index(index)?
        .take(MAX_CONFIG)
        .read_to_string(&mut text)
        .map_err(|_| not_a_mod())?;
    let manifest = parse_manifest(&text).ok_or_else(not_a_mod)?;
    if !matches!(manifest.kind.as_str(), "native" | "preload-native") {
        return Err(not_a_mod());
    }
    Ok((manifest, prefix))
}

/// Whether a file is a mod; packs have a `manifest.json` too.
pub fn is_mod(archive: &Path) -> bool {
    File::open(archive)
        .ok()
        .and_then(|file| zip::ZipArchive::new(file).ok())
        .is_some_and(|mut zip| manifest_in(&mut zip).is_ok())
}

/// Installs a mod's ZIP, or updates it and keeps its settings and data.
/// Returns its folder.
pub fn install(root: &Path, archive: &Path, source: Option<ModSource>) -> Result<String> {
    let mut zip = zip::ZipArchive::new(File::open(archive)?)?;
    let (manifest, prefix) = manifest_in(&mut zip)?;
    if manifest.platform.as_deref() == Some("server") {
        return Err(Error::Other(format!(
            "{} is the server build of this mod. Get the game (client) build.",
            manifest.name
        )));
    }
    let folder = folder_name(&manifest.name).ok_or_else(not_a_mod)?;

    let staging = root.join(format!(".{folder}.installing"));
    let old = root.join(format!(".{folder}.old"));
    for path in [&staging, &old] {
        if path.exists() {
            std::fs::remove_dir_all(path)?;
        }
    }
    let result = (|| {
        std::fs::create_dir_all(&staging)?;
        let mut unpacked = 0u64;
        for index in 0..zip.len() {
            let mut entry = zip.by_index(index)?;
            let name = entry.name()?.replace('\\', "/");
            let Some(relative) = name.strip_prefix(&prefix) else {
                continue;
            };
            if relative.is_empty() || entry.is_dir() || entry.is_symlink() {
                continue;
            }
            let target = inside(&staging, relative)?;
            if let Some(parent) = target.parent() {
                std::fs::create_dir_all(parent)?;
            }
            let mut out = File::create(&target)?;
            let left = MAX_UNPACKED - unpacked;
            unpacked += std::io::copy(&mut (&mut entry).take(left + 1), &mut out)?;
            if unpacked > MAX_UNPACKED {
                return Err(Error::TooLarge);
            }
            out.flush()?;
        }
        if !inside(&staging, &manifest.entry).is_ok_and(|entry| entry.is_file()) {
            return Err(not_a_mod());
        }

        // An update stays off if the mod was off, and keeps its own files.
        let (target, existing) = match find(root, &folder) {
            Ok((path, _)) => (path, true),
            Err(_) => (root.join(ON).join(&folder), false),
        };
        std::fs::create_dir_all(root.join(ON))?;
        if existing {
            std::fs::rename(&target, &old)?;
        }
        if let Err(error) = std::fs::rename(&staging, &target) {
            if existing {
                let _ = std::fs::rename(&old, &target);
            }
            return Err(error.into());
        }
        for kept in KEPT {
            if old.join(kept).is_dir() {
                keep_files(&old.join(kept), &target.join(kept))?;
            }
        }
        Ok(())
    })();
    let _ = std::fs::remove_dir_all(&staging);
    result?;
    let _ = std::fs::remove_dir_all(&old);

    let mut record = Record::load(root);
    match source {
        Some(source) => record.sources.insert(folder.clone(), source),
        None => record.sources.remove(&folder),
    };
    record.save(root)?;
    Ok(folder)
}

/// Copies a mod that's already a folder (from another launcher, or a shared
/// setup) in. `None` when the mod is here already or isn't one that runs.
pub fn add_folder(root: &Path, from: &Path, enabled: bool) -> Result<Option<String>> {
    let Some(manifest) = read_manifest(from) else {
        return Ok(None);
    };
    let runs = matches!(manifest.kind.as_str(), "native" | "preload-native")
        && manifest.platform.as_deref() != Some("server")
        && inside(from, &manifest.entry).is_ok_and(|entry| entry.is_file());
    let Some(folder) = folder_name(&manifest.name).filter(|_| runs) else {
        return Ok(None);
    };
    if find(root, &folder).is_ok() {
        return Ok(None);
    }
    let target = root.join(if enabled { ON } else { OFF }).join(&folder);
    crate::install::copy_dir(from, &target)?;
    Ok(Some(folder))
}

/// The mods in a modded game folder of any launcher, without LeviLamina:
/// name and folder.
pub fn in_folder(root: &Path) -> Vec<(String, PathBuf)> {
    folders(root, ON)
        .into_iter()
        .filter_map(|(_, path)| Some((read_manifest(&path)?, path)))
        .filter(|(manifest, _)| matches!(manifest.kind.as_str(), "native" | "preload-native"))
        .map(|(manifest, path)| (manifest.name, path))
        .collect()
}

/// Files a mod wrote for its player; they aren't shared with others.
pub fn is_personal(name: &str) -> bool {
    KEPT.iter().any(|kept| kept.eq_ignore_ascii_case(name))
}

/// Copies a player's files over the ones an update brought.
fn keep_files(from: &Path, to: &Path) -> Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            keep_files(&entry.path(), &target)?;
        } else {
            std::fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

/// Moves mods, their settings and what we know about them to another folder.
pub fn move_all(from: &Path, to: &Path) -> Result<()> {
    leave_safe_mode(from)?;
    for side in [ON, OFF] {
        for (folder, path) in folders(from, side) {
            std::fs::create_dir_all(to.join(side))?;
            std::fs::rename(path, to.join(side).join(folder))?;
        }
    }
    let config = Path::new(ON).join(LOADER).join("config");
    if from.join(&config).is_dir() {
        keep_files(&from.join(&config), &to.join(&config))?;
    }
    Record::load(from).save(to)
}

// --- Settings -----------------------------------------------------------------

fn is_config(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| {
            ["json", "toml", "yml", "yaml", "ini", "properties"]
                .iter()
                .any(|known| ext.eq_ignore_ascii_case(known))
        })
}

/// Settings files: everything in `config`, plus a `config.*` beside the DLL.
fn configs(folder: &Path) -> Vec<String> {
    fn walk(dir: &Path, prefix: &str, depth: u8, found: &mut Vec<String>) {
        for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let path = entry.path();
            let name = format!("{prefix}{}", entry.file_name().to_string_lossy());
            if path.is_dir() && depth < 3 {
                walk(&path, &format!("{name}/"), depth + 1, found);
            } else if path.is_file() && is_config(&path) && found.len() < 50 {
                found.push(name);
            }
        }
    }
    let mut found = Vec::new();
    walk(&folder.join("config"), "config/", 0, &mut found);
    for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        let path = entry.path();
        let stem = path.file_stem().and_then(|stem| stem.to_str());
        if path.is_file()
            && is_config(&path)
            && stem.is_some_and(|stem| stem.eq_ignore_ascii_case("config"))
        {
            found.push(entry.file_name().to_string_lossy().into_owned());
        }
    }
    found.sort();
    found
}

fn config_path(root: &Path, folder: &str, file: &str) -> Result<PathBuf> {
    let (path, _) = find(root, folder)?;
    if !configs(&path).iter().any(|known| known == file) {
        return Err(Error::Other("That settings file isn't there.".into()));
    }
    inside(&path, file)
}

pub fn read_config(root: &Path, folder: &str, file: &str) -> Result<String> {
    let path = config_path(root, folder, file)?;
    if std::fs::metadata(&path)?.len() > MAX_CONFIG {
        return Err(Error::TooLarge);
    }
    Ok(std::fs::read_to_string(path)?)
}

pub fn write_config(root: &Path, folder: &str, file: &str, text: &str) -> Result<()> {
    let path = config_path(root, folder, file)?;
    if text.len() as u64 > MAX_CONFIG {
        return Err(Error::TooLarge);
    }
    if file.to_ascii_lowercase().ends_with(".json")
        && let Err(error) = json5::from_str::<serde_json::Value>(text)
    {
        return Err(Error::Other(format!("That isn't valid JSON: {error}")));
    }
    let temp = path.with_extension("bnxtmp");
    std::fs::write(&temp, text)?;
    std::fs::rename(temp, path)?;
    Ok(())
}

/// The mod's folder, to open in Explorer.
pub fn folder(root: &Path, folder: &str) -> Result<PathBuf> {
    Ok(find(root, folder)?.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn zip(dir: &Path, name: &str, files: &[(&str, &str)]) -> PathBuf {
        let path = dir.join(name);
        let mut zip = zip::ZipWriter::new(File::create(&path).unwrap());
        for (file, text) in files {
            zip.start_file(*file, zip::write::SimpleFileOptions::default())
                .unwrap();
            zip.write_all(text.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
        path
    }

    fn manifest(name: &str, version: &str, more: &str) -> String {
        format!(
            r#"{{"name":"{name}","entry":"{name}.dll","type":"native","version":"{version}"{more}}}"#
        )
    }

    #[test]
    fn installs_updates_and_keeps_settings() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("game");
        std::fs::create_dir_all(root.join("mods/LeviLamina")).unwrap();
        let first = zip(
            dir.path(),
            "a.zip",
            &[
                ("Map/manifest.json", &manifest("Map", "1.0.0", "")),
                ("Map/Map.dll", "one"),
                ("Map/config/config.json", "{\"zoom\":1}"),
            ],
        );
        let source = ModSource {
            id: "p_map".into(),
            version: "1.0.0".into(),
            installed_at: Utc::now(),
        };
        assert_eq!(install(&root, &first, Some(source)).unwrap(), "Map");
        write_config(&root, "Map", "config/config.json", "{\"zoom\":9}").unwrap();
        assert!(write_config(&root, "Map", "config/config.json", "{nope").is_err());
        assert!(read_config(&root, "Map", "../../x.json").is_err());

        // Off, then updated: still off, settings kept, the new DLL in place.
        set_enabled(&root, "Map", false).unwrap();
        let second = zip(
            dir.path(),
            "b.zip",
            &[
                ("manifest.json", &manifest("Map", "2.0.0", "")),
                ("Map.dll", "two"),
                ("config/config.json", "{\"zoom\":1}"),
            ],
        );
        install(&root, &second, None).unwrap();
        let mods = list(&root);
        assert_eq!(mods.len(), 1);
        assert!(!mods[0].enabled);
        assert_eq!(mods[0].version, "2.0.0");
        assert_eq!(mods[0].source, None, "a file isn't a BedrockNexus install");
        assert_eq!(
            read_config(&root, "Map", "config/config.json").unwrap(),
            "{\"zoom\":9}"
        );
        assert_eq!(
            std::fs::read_to_string(root.join("mods-off/Map/Map.dll")).unwrap(),
            "two"
        );
        remove(&root, "Map").unwrap();
        assert!(list(&root).is_empty());
    }

    #[test]
    fn refuses_files_that_are_not_game_mods() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("game");
        std::fs::create_dir_all(&root).unwrap();
        let server = manifest("Srv", "1", r#","platform":"server""#);
        let sneaky = manifest("../Out", "1", "");
        let loader = manifest("LeviLamina", "1", "");
        let plain = manifest("Map", "1", "");
        for files in [
            vec![("manifest.json", server.as_str()), ("Srv.dll", "x")],
            vec![("manifest.json", sneaky.as_str()), ("Out.dll", "x")],
            vec![("manifest.json", loader.as_str()), ("LeviLamina.dll", "x")],
            // No DLL, an escaping path, no manifest.
            vec![("manifest.json", plain.as_str())],
            vec![
                ("manifest.json", plain.as_str()),
                ("Map.dll", "x"),
                ("../../evil.dll", "x"),
            ],
            vec![("readme.txt", "x")],
        ] {
            let archive = zip(dir.path(), "bad.zip", &files);
            assert!(install(&root, &archive, None).is_err(), "{files:?}");
        }
        assert!(list(&root).is_empty());
        assert!(!dir.path().join("evil.dll").exists());
    }

    #[test]
    fn safe_mode_turns_back_on_only_what_it_turned_off() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("game");
        let needs = r#","dependencies":[{"name":"Map"},{"name":"LeviLamina"}]"#;
        for (name, more) in [("Map", ""), ("Dim", needs), ("Extra", "")] {
            let archive = zip(
                dir.path(),
                "m.zip",
                &[
                    ("manifest.json", &manifest(name, "1", more)),
                    (&format!("{name}.dll"), "x"),
                ],
            );
            install(&root, &archive, None).unwrap_or_else(|_| {
                std::fs::create_dir_all(&root).unwrap();
                install(&root, &archive, None).unwrap()
            });
        }
        set_enabled(&root, "Extra", false).unwrap();
        let on = |root: &Path| {
            list(root)
                .into_iter()
                .filter(|item| item.enabled)
                .map(|item| item.name)
                .collect::<Vec<_>>()
        };
        enter_safe_mode(&root).unwrap();
        // Twice in a row (a second safe launch) doesn't forget the first.
        enter_safe_mode(&root).unwrap();
        assert!(on(&root).is_empty());
        assert_eq!(list(&root)[0].missing, ["Map"]);
        leave_safe_mode(&root).unwrap();
        assert_eq!(on(&root), ["Dim", "Map"]);
        assert!(list(&root)[0].missing.is_empty());
        assert!(set_enabled(&root, "LeviLamina", false).is_err());
    }
}
