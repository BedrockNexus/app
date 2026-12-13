//! Reads pack manifests and lists the packs installed in com.mojang.

use base64::Engine;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

use crate::records::{InstallSource, Records};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PackKind {
    Behavior,
    Resource,
    Skin,
}

impl PackKind {
    /// The com.mojang folder this kind of pack is installed into.
    pub fn install_dir(self) -> &'static str {
        match self {
            PackKind::Behavior => "behavior_packs",
            PackKind::Resource => "resource_packs",
            PackKind::Skin => "skin_packs",
        }
    }
}

/// The parts of manifest.json the app needs. Bedrock accepts comments and
/// trailing commas, so manifests are parsed as JSON5.
#[derive(Debug, Deserialize)]
pub struct Manifest {
    pub header: Header,
    #[serde(default)]
    pub modules: Vec<Module>,
    #[serde(default)]
    pub dependencies: Vec<Dependency>,
}

/// Another pack this one needs. Script modules (`module_name`) have no uuid.
#[derive(Debug, Deserialize)]
pub struct Dependency {
    #[serde(default)]
    pub uuid: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct Header {
    pub uuid: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub version: serde_json::Value,
}

#[derive(Debug, Deserialize)]
pub struct Module {
    #[serde(rename = "type", default)]
    pub kind: String,
}

impl Manifest {
    pub fn parse(text: &str) -> Option<Manifest> {
        let text = text.trim_start_matches('\u{feff}');
        json5::from_str(text).ok()
    }

    /// Script and data modules make a behavior pack; resources a resource pack.
    pub fn kind(&self) -> Option<PackKind> {
        let has = |names: &[&str]| {
            self.modules
                .iter()
                .any(|module| names.contains(&module.kind.as_str()))
        };
        if has(&["data", "script", "javascript", "client_data"]) {
            Some(PackKind::Behavior)
        } else if has(&["resources"]) {
            Some(PackKind::Resource)
        } else if has(&["skin_pack"]) {
            Some(PackKind::Skin)
        } else {
            None
        }
    }

    pub fn version(&self) -> String {
        match &self.header.version {
            serde_json::Value::Array(parts) => parts
                .iter()
                .map(|part| part.to_string())
                .collect::<Vec<_>>()
                .join("."),
            serde_json::Value::String(text) => text.clone(),
            _ => String::new(),
        }
    }

    pub fn uuid(&self) -> String {
        self.header.uuid.trim().to_lowercase()
    }

    /// The version as the game writes it in pack lists: `[1, 2, 3]`.
    pub fn version_array(&self) -> Vec<serde_json::Value> {
        match &self.header.version {
            serde_json::Value::Array(parts) => parts.clone(),
            serde_json::Value::String(text) => text
                .split('.')
                .map(|part| part.trim().parse::<u64>().unwrap_or(0).into())
                .collect(),
            _ => vec![1.into(), 0.into(), 0.into()],
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledPack {
    pub uuid: String,
    pub version: String,
    pub name: String,
    pub description: String,
    pub kind: PackKind,
    pub path: PathBuf,
    pub icon: Option<String>,
    pub source: Option<InstallSource>,
    /// Resource packs only: on for every world (the game's global packs).
    pub global: Option<bool>,
    /// Behavior and resource packs: how many worlds turn it on.
    pub worlds: Option<usize>,
    /// The creator's own folder, when the pack is a link to one.
    pub linked: Option<String>,
}

/// Packs often name themselves with Minecraft colour codes (§a) and
/// localisation keys (pack.name); show something readable instead.
fn display_text(text: &str, fallback: &str) -> String {
    let mut clean = String::with_capacity(text.len());
    let mut chars = text.chars();
    while let Some(c) = chars.next() {
        if c == '§' {
            chars.next();
        } else {
            clean.push(c);
        }
    }
    let clean = clean.trim();
    if clean.is_empty() || clean == "pack.name" || clean == "pack.description" {
        fallback.to_string()
    } else {
        clean.to_string()
    }
}

const MAX_ICON_BYTES: u64 = 512 * 1024;

fn read_icon(dir: &Path) -> Option<String> {
    let path = dir.join("pack_icon.png");
    let metadata = std::fs::metadata(&path).ok()?;
    if metadata.len() > MAX_ICON_BYTES {
        return None;
    }
    let bytes = std::fs::read(path).ok()?;
    Some(format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

pub fn read_manifest(dir: &Path) -> Option<Manifest> {
    let text = std::fs::read_to_string(dir.join("manifest.json")).ok()?;
    Manifest::parse(&text)
}

/// Every pack folder in the given com.mojang folders, newest name first.
pub fn list(com_mojang: &Path, records: &Records) -> Vec<InstalledPack> {
    let mut packs = Vec::new();
    let users = user_dirs(com_mojang);
    let global = global_ids(&users);
    let in_worlds = world_pack_counts(&users);
    for (folder, default_kind) in crate::minecraft::PACK_DIRS {
        let Ok(entries) = std::fs::read_dir(com_mojang.join(folder)) else {
            continue;
        };
        for entry in entries.flatten() {
            let dir = entry.path();
            if !dir.is_dir() {
                continue;
            }
            let Some(manifest) = read_manifest(&dir) else {
                continue;
            };
            let folder_name = entry.file_name().to_string_lossy().to_string();
            let uuid = manifest.uuid();
            let kind = manifest.kind().unwrap_or(*default_kind);
            packs.push(InstalledPack {
                global: (kind == PackKind::Resource && !users.is_empty())
                    .then(|| global.contains(&uuid)),
                worlds: (kind != PackKind::Skin && !users.is_empty())
                    .then(|| in_worlds.get(&uuid).copied().unwrap_or(0)),
                version: manifest.version(),
                name: display_text(&manifest.header.name, &folder_name),
                description: display_text(&manifest.header.description, ""),
                kind,
                icon: read_icon(&dir),
                // A creator's folder is never replaced by a release.
                source: match linked_to(&dir) {
                    Some(_) => None,
                    None => records.source_for(&uuid, &manifest.version()).cloned(),
                },
                linked: linked_to(&dir).map(|path| crate::versions::system::plain(&path)),
                path: dir,
                uuid,
            });
        }
    }
    packs.sort_by_key(|pack| pack.name.to_lowercase());
    packs
}

/// Each player's com.mojang, beside the shared one packs install into
/// (GDK: `<root>/Users/<id>/games/com.mojang`). Empty for other layouts.
fn user_dirs(com_mojang: &Path) -> Vec<PathBuf> {
    let Some(users) = com_mojang
        .ancestors()
        .nth(3)
        .filter(|users| users.file_name().is_some_and(|name| name == "Users"))
    else {
        return Vec::new();
    };
    let Ok(entries) = std::fs::read_dir(users) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter(|entry| entry.file_name() != "Shared")
        .map(|entry| entry.path().join("games").join("com.mojang"))
        .filter(|path| path.is_dir())
        .collect()
}

fn global_file(user: &Path) -> PathBuf {
    user.join("minecraftpe").join("global_resource_packs.json")
}

#[derive(Debug, Serialize, Deserialize)]
struct PackRef {
    pack_id: String,
    #[serde(flatten)]
    rest: serde_json::Map<String, serde_json::Value>,
}

fn read_refs(path: &Path) -> Vec<PackRef> {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|text| json5::from_str(text.trim_start_matches('\u{feff}')).ok())
        .unwrap_or_default()
}

fn global_ids(users: &[PathBuf]) -> std::collections::HashSet<String> {
    users
        .iter()
        .flat_map(|user| read_refs(&global_file(user)))
        .map(|pack| pack.pack_id.trim().to_lowercase())
        .collect()
}

/// How many worlds list each pack in their world_*_packs.json.
fn world_pack_counts(users: &[PathBuf]) -> std::collections::HashMap<String, usize> {
    let mut counts = std::collections::HashMap::new();
    for user in users {
        let Ok(worlds) = std::fs::read_dir(user.join("minecraftWorlds")) else {
            continue;
        };
        for world in worlds.flatten() {
            let mut seen = std::collections::HashSet::new();
            for file in ["world_behavior_packs.json", "world_resource_packs.json"] {
                for pack in read_refs(&world.path().join(file)) {
                    seen.insert(pack.pack_id.trim().to_lowercase());
                }
            }
            for id in seen {
                *counts.entry(id).or_insert(0) += 1;
            }
        }
    }
    counts
}

/// Turns a resource pack on or off for every world, for every player.
pub fn set_global(com_mojang: &Path, pack_dir: &Path, on: bool) -> crate::error::Result<()> {
    let manifest = read_manifest(pack_dir).ok_or(crate::error::Error::NotAPack)?;
    let uuid = manifest.uuid();
    let version = manifest.version_array();
    let users = user_dirs(com_mojang);
    if users.is_empty() {
        return Err(crate::error::Error::Other(
            "Open this version of Minecraft once first, then try again.".into(),
        ));
    }
    for user in users {
        let path = global_file(&user);
        let mut refs = read_refs(&path);
        refs.retain(|pack| pack.pack_id.trim().to_lowercase() != uuid);
        if on {
            let mut rest = serde_json::Map::new();
            rest.insert("version".into(), serde_json::Value::Array(version.clone()));
            // The game lists global packs highest priority first.
            refs.insert(
                0,
                PackRef {
                    pack_id: uuid.clone(),
                    rest,
                },
            );
        }
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let text = serde_json::to_string_pretty(&refs)
            .map_err(|error| crate::error::Error::Other(error.to_string()))?;
        std::fs::write(&path, text)?;
    }
    Ok(())
}

fn world_file(world: &Path, kind: PackKind) -> Option<PathBuf> {
    match kind {
        PackKind::Behavior => Some(world.join("world_behavior_packs.json")),
        PackKind::Resource => Some(world.join("world_resource_packs.json")),
        PackKind::Skin => None,
    }
}

/// The packs a world turns on, as lowercase uuids.
pub fn world_pack_ids(world: &Path) -> Vec<String> {
    [PackKind::Behavior, PackKind::Resource]
        .into_iter()
        .filter_map(|kind| world_file(world, kind))
        .flat_map(|file| read_refs(&file))
        .map(|pack| pack.pack_id.trim().to_lowercase())
        .collect()
}

/// Installed packs by uuid, for finding a pack's dependencies.
fn installed_by_uuid(com_mojang: &Path) -> std::collections::HashMap<String, (PathBuf, PackKind)> {
    let mut found = std::collections::HashMap::new();
    for (folder, default_kind) in crate::minecraft::PACK_DIRS {
        let Ok(entries) = std::fs::read_dir(com_mojang.join(folder)) else {
            continue;
        };
        for entry in entries.flatten() {
            let dir = entry.path();
            if let Some(manifest) = read_manifest(&dir) {
                let kind = manifest.kind().unwrap_or(*default_kind);
                found.entry(manifest.uuid()).or_insert((dir, kind));
            }
        }
    }
    found
}

fn write_refs(path: &Path, refs: &[PackRef]) -> crate::error::Result<()> {
    let text = serde_json::to_string_pretty(refs)
        .map_err(|error| crate::error::Error::Other(error.to_string()))?;
    let temp = path.with_extension("json.tmp");
    std::fs::write(&temp, text)?;
    std::fs::rename(temp, path)?;
    Ok(())
}

/// After an update, points the world and global pack lists at the version
/// now installed, so worlds keep the pack instead of asking for the old one.
/// Worlds with their own copy of a pack inside them are left alone.
/// Returns how many worlds changed.
pub fn retarget_refs(
    com_mojang: &Path,
    packs: &[(String, Vec<serde_json::Value>)],
) -> crate::error::Result<usize> {
    let retarget = |path: &Path, skip: &[String]| -> crate::error::Result<bool> {
        if !path.is_file() {
            return Ok(false);
        }
        let mut refs = read_refs(path);
        let mut changed = false;
        for entry in &mut refs {
            let id = entry.pack_id.trim().to_lowercase();
            if skip.contains(&id) {
                continue;
            }
            let Some((_, version)) = packs.iter().find(|(uuid, _)| *uuid == id) else {
                continue;
            };
            let new = serde_json::Value::Array(version.clone());
            if entry.rest.get("version") != Some(&new) {
                entry.rest.insert("version".into(), new);
                changed = true;
            }
        }
        if changed {
            write_refs(path, &refs)?;
        }
        Ok(changed)
    };
    let mut worlds = 0;
    for user in user_dirs(com_mojang) {
        retarget(&global_file(&user), &[])?;
        let Ok(entries) = std::fs::read_dir(user.join("minecraftWorlds")) else {
            continue;
        };
        for world in entries.flatten().map(|entry| entry.path()) {
            let inside = embedded_pack_ids(&world);
            let mut changed = false;
            for file in ["world_behavior_packs.json", "world_resource_packs.json"] {
                changed |= retarget(&world.join(file), &inside)?;
            }
            worlds += usize::from(changed);
        }
    }
    Ok(worlds)
}

/// Turns a pack on or off in one world. Turning a behavior pack on also
/// turns on the installed packs it depends on (usually its resource pack).
/// Returns how many packs the world gained.
pub fn set_world_pack(
    com_mojang: &Path,
    world: &Path,
    pack_dir: &Path,
    on: bool,
) -> crate::error::Result<usize> {
    let manifest = read_manifest(pack_dir).ok_or(crate::error::Error::NotAPack)?;
    let kind = manifest.kind().unwrap_or(PackKind::Resource);
    if world_file(world, kind).is_none() {
        return Err(crate::error::Error::Other(
            "Skin packs aren't added to worlds.".into(),
        ));
    }
    let mut wanted = vec![(manifest.uuid(), manifest.version_array(), kind)];
    if on {
        let installed = installed_by_uuid(com_mojang);
        for dependency in &manifest.dependencies {
            let Some(uuid) = dependency
                .uuid
                .as_deref()
                .map(|id| id.trim().to_lowercase())
            else {
                continue;
            };
            if let Some((dir, kind)) = installed.get(&uuid)
                && let Some(found) = read_manifest(dir)
                && world_file(world, *kind).is_some()
            {
                wanted.push((uuid, found.version_array(), *kind));
            }
        }
    }

    let mut added = 0;
    for file_kind in [PackKind::Behavior, PackKind::Resource] {
        let entries: Vec<_> = wanted
            .iter()
            .filter(|(_, _, kind)| *kind == file_kind)
            .collect();
        // Only the pack itself is removed; its dependencies may serve others.
        let entries: Vec<_> = if on {
            entries
        } else {
            entries.into_iter().take(1).collect()
        };
        if entries.is_empty() {
            continue;
        }
        let path = world_file(world, file_kind).expect("behavior and resource have files");
        let mut refs = read_refs(&path);
        for (uuid, version, _) in entries {
            let had = refs
                .iter()
                .any(|pack| pack.pack_id.trim().to_lowercase() == *uuid);
            if on {
                if had {
                    continue;
                }
                let mut rest = serde_json::Map::new();
                rest.insert("version".into(), serde_json::Value::Array(version.clone()));
                // The first entry wins when packs overlap.
                refs.insert(
                    0,
                    PackRef {
                        pack_id: uuid.clone(),
                        rest,
                    },
                );
                added += 1;
            } else {
                refs.retain(|pack| pack.pack_id.trim().to_lowercase() != *uuid);
            }
        }
        write_refs(&path, &refs)?;
    }
    Ok(added)
}

/// Global resource packs, highest priority first (the first player's list,
/// then any others only another player has).
pub fn global_order(com_mojang: &Path) -> Vec<String> {
    let mut order: Vec<String> = Vec::new();
    for user in user_dirs(com_mojang) {
        for pack in read_refs(&global_file(&user)) {
            let id = pack.pack_id.trim().to_lowercase();
            if !order.contains(&id) {
                order.push(id);
            }
        }
    }
    order
}

/// Makes `uuids` the global resource packs, in that order, for every player.
/// Entries the game wrote keep their extra fields; new ones get the
/// installed pack's version. Uuids that aren't installed or listed are skipped.
pub fn set_global_packs(com_mojang: &Path, uuids: &[String]) -> crate::error::Result<()> {
    let users = user_dirs(com_mojang);
    if users.is_empty() {
        return Err(crate::error::Error::Other(
            "Open this version of Minecraft once first, then try again.".into(),
        ));
    }
    let installed = installed_by_uuid(com_mojang);
    for user in users {
        let path = global_file(&user);
        let mut existing = read_refs(&path);
        let mut refs = Vec::new();
        for uuid in uuids {
            let uuid = uuid.trim().to_lowercase();
            if refs
                .iter()
                .any(|pack: &PackRef| pack.pack_id.trim().to_lowercase() == uuid)
            {
                continue;
            }
            if let Some(index) = existing
                .iter()
                .position(|pack| pack.pack_id.trim().to_lowercase() == uuid)
            {
                refs.push(existing.remove(index));
            } else if let Some(manifest) =
                installed.get(&uuid).and_then(|(dir, _)| read_manifest(dir))
            {
                let mut rest = serde_json::Map::new();
                rest.insert(
                    "version".into(),
                    serde_json::Value::Array(manifest.version_array()),
                );
                refs.push(PackRef {
                    pack_id: uuid,
                    rest,
                });
            }
        }
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        write_refs(&path, &refs)?;
    }
    Ok(())
}

/// Takes a pack out of a world's lists by uuid, even when it isn't installed.
pub fn remove_world_ref(world: &Path, uuid: &str) -> crate::error::Result<()> {
    let uuid = uuid.trim().to_lowercase();
    for kind in [PackKind::Behavior, PackKind::Resource] {
        let Some(path) = world_file(world, kind) else {
            continue;
        };
        if !path.is_file() {
            continue;
        }
        let mut refs = read_refs(&path);
        let before = refs.len();
        refs.retain(|pack| pack.pack_id.trim().to_lowercase() != uuid);
        if refs.len() != before {
            write_refs(&path, &refs)?;
        }
    }
    Ok(())
}

/// Copies the installed packs these worlds use into another packs folder,
/// so copied worlds keep working there. Packs the target already has (at
/// any version) and packs stored inside a world are skipped. Returns how
/// many packs were copied.
pub fn copy_used_packs(from: &Path, worlds: &[PathBuf], to: &Path) -> crate::error::Result<usize> {
    let mut wanted: Vec<String> = Vec::new();
    for world in worlds {
        let inside = embedded_pack_ids(world);
        for id in world_pack_ids(world) {
            if !inside.contains(&id) && !wanted.contains(&id) {
                wanted.push(id);
            }
        }
    }
    copy_packs(from, to, &wanted)
}

/// Copies every pack in one packs folder that another doesn't have yet.
pub fn copy_all_packs(from: &Path, to: &Path) -> crate::error::Result<usize> {
    let all: Vec<String> = installed_by_uuid(from).into_keys().collect();
    copy_packs(from, to, &all)
}

fn copy_packs(from: &Path, to: &Path, wanted: &[String]) -> crate::error::Result<usize> {
    if wanted.is_empty() {
        return Ok(0);
    }
    let have = installed_by_uuid(to);
    let source = installed_by_uuid(from);
    let mut copied = 0;
    for id in wanted {
        if have.contains_key(id) {
            continue;
        }
        let Some((dir, _)) = source.get(id) else {
            continue;
        };
        let (Some(folder), Some(name)) = (dir.parent().and_then(Path::file_name), dir.file_name())
        else {
            continue;
        };
        let parent = to.join(folder);
        std::fs::create_dir_all(&parent)?;
        let mut target = parent.join(name);
        let mut n = 2;
        while target.exists() {
            target = parent.join(format!("{}-{n}", name.to_string_lossy()));
            n += 1;
        }
        crate::install::copy_dir(dir, &target)?;
        copied += 1;
    }
    Ok(copied)
}

/// Packs stored inside a world folder (`behavior_packs`, `resource_packs`),
/// as lowercase uuids. The game reads these from the world itself.
pub fn embedded_pack_ids(world: &Path) -> Vec<String> {
    ["behavior_packs", "resource_packs"]
        .iter()
        .filter_map(|dir| std::fs::read_dir(world.join(dir)).ok())
        .flat_map(|entries| entries.flatten())
        .filter_map(|entry| read_manifest(&entry.path()))
        .map(|manifest| manifest.uuid())
        .collect()
}

/// Where a linked pack really is; `None` for a pack that's a plain folder.
pub fn linked_to(dir: &Path) -> Option<PathBuf> {
    std::fs::symlink_metadata(dir)
        .ok()?
        .file_type()
        .is_symlink()
        .then(|| std::fs::read_link(dir).ok())?
}

/// Removes a pack. A linked one only loses its link, never its files.
pub fn remove_dir(dir: &Path) -> std::io::Result<()> {
    if linked_to(dir).is_some() {
        std::fs::remove_dir(dir)
    } else {
        std::fs::remove_dir_all(dir)
    }
}

/// The packs in a creator's project: the folder itself, or folders in it.
fn packs_in(folder: &Path) -> Vec<(PathBuf, Manifest, PackKind)> {
    fn walk(dir: &Path, depth: u8, found: &mut Vec<(PathBuf, Manifest, PackKind)>) {
        if let Some(manifest) = read_manifest(dir) {
            if let Some(kind) = manifest.kind() {
                found.push((dir.to_path_buf(), manifest, kind));
            }
            return;
        }
        if depth == 0 {
            return;
        }
        for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            let skip =
                name.starts_with('.') || ["node_modules", "build", "dist"].contains(&name.as_str());
            if !skip && entry.file_type().is_ok_and(|kind| kind.is_dir()) {
                walk(&entry.path(), depth - 1, found);
            }
        }
    }
    let mut found = Vec::new();
    walk(folder, 2, &mut found);
    found
}

/// Links a creator's pack folders into the game's development folders, so
/// the game reads the files they're editing. Returns the packs' names.
pub fn link_folder(com_mojang: &Path, folder: &Path) -> crate::error::Result<Vec<String>> {
    let fail = |text: &str| Err(crate::error::Error::Other(text.into()));
    let Ok(folder) = folder.canonicalize() else {
        return fail("That folder isn't there any more.");
    };
    if com_mojang
        .canonicalize()
        .is_ok_and(|root| folder.starts_with(root))
    {
        return fail("That folder is already one of Minecraft's. Pick the one you edit.");
    }
    let found: Vec<_> = packs_in(&folder)
        .into_iter()
        .filter(|(_, _, kind)| *kind != PackKind::Skin)
        .collect();
    if found.is_empty() {
        return fail(
            "No behavior or resource pack was found there. A pack's folder has a manifest.json in it.",
        );
    }
    let mut names = Vec::new();
    for (dir, manifest, kind) in found {
        let parent = com_mojang.join(match kind {
            PackKind::Behavior => "development_behavior_packs",
            _ => "development_resource_packs",
        });
        std::fs::create_dir_all(&parent)?;
        let already = std::fs::read_dir(&parent)?.flatten().any(|entry| {
            linked_to(&entry.path()).is_some()
                && entry.path().canonicalize().is_ok_and(|real| real == dir)
        });
        let fallback = dir
            .file_name()
            .map(|name| name.to_string_lossy().to_string())
            .unwrap_or_default();
        names.push(display_text(&manifest.header.name, &fallback));
        if already {
            continue;
        }
        let name = crate::install::folder_name(&manifest);
        let mut link = parent.join(&name);
        let mut n = 2;
        while std::fs::symlink_metadata(&link).is_ok() {
            link = parent.join(format!("{name}-{n}"));
            n += 1;
        }
        junction::create(crate::versions::system::plain(&dir), &link).map_err(|error| {
            crate::error::Error::Other(format!(
                "Couldn't link {} ({error}). It has to be on a drive in this PC.",
                crate::versions::system::plain(&dir)
            ))
        })?;
    }
    Ok(names)
}

/// True when `path` is a direct child of one of com.mojang's pack folders.
pub fn is_pack_dir(com_mojang: &Path, path: &Path) -> bool {
    // Only the parent is resolved: a linked pack itself points elsewhere.
    let (Some(parent), Some(name)) = (path.parent(), path.file_name()) else {
        return false;
    };
    let Ok(path) = parent.canonicalize().map(|parent| parent.join(name)) else {
        return false;
    };
    if !path.is_dir() {
        return false;
    }
    crate::minecraft::PACK_DIRS.iter().any(|(folder, _)| {
        com_mojang
            .join(folder)
            .canonicalize()
            .is_ok_and(|parent| path.parent() == Some(parent.as_path()))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write_pack(dir: &Path, uuid: &str, module: &str, depends_on: Option<&str>) {
        std::fs::create_dir_all(dir).unwrap();
        let dependencies = depends_on
            .map(|id| format!(r#", "dependencies": [{{ "uuid": "{id}", "version": [1, 0, 0] }}, {{ "module_name": "@minecraft/server", "version": "1.0.0" }}]"#))
            .unwrap_or_default();
        std::fs::write(
            dir.join("manifest.json"),
            format!(r#"{{ "format_version": 2, "header": {{ "name": "P", "uuid": "{uuid}", "version": [1, 2, 0] }}, "modules": [{{ "type": "{module}" }}]{dependencies} }}"#),
        )
        .unwrap();
    }

    #[test]
    fn adds_a_behavior_pack_with_its_resource_pack_to_a_world() {
        let temp = tempfile::tempdir().unwrap();
        let com_mojang = temp.path().join("com.mojang");
        let bp = com_mojang.join("behavior_packs").join("bp");
        write_pack(
            &bp,
            "AAAA0000-0000-4000-8000-000000000001",
            "data",
            Some("bbbb0000-0000-4000-8000-000000000002"),
        );
        write_pack(
            &com_mojang.join("resource_packs").join("rp"),
            "bbbb0000-0000-4000-8000-000000000002",
            "resources",
            None,
        );
        let world = temp.path().join("world");
        std::fs::create_dir_all(&world).unwrap();

        assert_eq!(set_world_pack(&com_mojang, &world, &bp, true).unwrap(), 2);
        assert_eq!(set_world_pack(&com_mojang, &world, &bp, true).unwrap(), 0);
        let mut ids = world_pack_ids(&world);
        ids.sort();
        assert_eq!(
            ids,
            [
                "aaaa0000-0000-4000-8000-000000000001",
                "bbbb0000-0000-4000-8000-000000000002"
            ]
        );
        let text = std::fs::read_to_string(world.join("world_behavior_packs.json")).unwrap();
        assert!(text.contains("\"version\"") && text.contains('2'));

        set_world_pack(&com_mojang, &world, &bp, false).unwrap();
        assert_eq!(
            world_pack_ids(&world),
            ["bbbb0000-0000-4000-8000-000000000002"]
        );

        remove_world_ref(&world, "BBBB0000-0000-4000-8000-000000000002").unwrap();
        assert!(world_pack_ids(&world).is_empty());
    }

    #[test]
    fn links_a_creators_packs_and_never_deletes_their_files() {
        let temp = tempfile::tempdir().unwrap();
        let com = temp.path().join("data/Users/Shared/games/com.mojang");
        let project = temp.path().join("project");
        let uuid = "aaaaaaaa-0000-4000-8000-000000000001";
        write_pack(&project.join("packs/BP"), uuid, "data", None);
        write_pack(
            &project.join("packs/RP"),
            "aaaaaaaa-0000-4000-8000-000000000002",
            "resources",
            None,
        );
        write_pack(&project.join("node_modules/x"), uuid, "data", None);
        assert_eq!(link_folder(&com, &project).unwrap().len(), 2);
        // Linking twice changes nothing.
        link_folder(&com, &project).unwrap();
        let packs = list(&com, &Records::default());
        assert_eq!(packs.len(), 2);
        assert!(packs.iter().all(|pack| pack.linked.is_some()));
        assert!(link_folder(&com, &com.join("development_behavior_packs")).is_err());

        let link = packs
            .iter()
            .find(|pack| pack.kind == PackKind::Behavior)
            .unwrap()
            .path
            .clone();
        assert!(is_pack_dir(&com, &link));
        remove_dir(&link).unwrap();
        assert!(!link.exists());
        assert!(project.join("packs/BP/manifest.json").is_file());
        // Deleting the whole setup leaves the creator's files too.
        std::fs::remove_dir_all(temp.path().join("data")).unwrap();
        assert!(project.join("packs/RP/manifest.json").is_file());
    }

    #[test]
    fn retargets_world_lists_after_an_update_but_not_embedded_copies() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("Minecraft Bedrock");
        let com_mojang = root.join("Users/Shared/games/com.mojang");
        let user = root.join("Users/123/games/com.mojang");
        let id = "aaaa0000-0000-4000-8000-000000000001";
        let uses = user.join("minecraftWorlds/uses");
        let own = user.join("minecraftWorlds/own");
        for world in [&uses, &own] {
            std::fs::create_dir_all(world).unwrap();
            std::fs::write(
                world.join("world_behavior_packs.json"),
                format!(r#"[{{"pack_id":"{id}","version":[1,0,0]}},{{"pack_id":"other","version":[2,0,0]}}]"#),
            )
            .unwrap();
        }
        write_pack(&own.join("behavior_packs/a"), id, "data", None);
        std::fs::create_dir_all(user.join("minecraftpe")).unwrap();
        std::fs::write(
            user.join("minecraftpe/global_resource_packs.json"),
            format!(r#"[{{"pack_id":"{id}","subpack":"x","version":[1,0,0]}}]"#),
        )
        .unwrap();
        std::fs::create_dir_all(&com_mojang).unwrap();

        let new = vec![1.into(), 1.into(), 0.into()];
        assert_eq!(
            retarget_refs(&com_mojang, &[(id.into(), new.clone())]).unwrap(),
            1
        );
        let version = |path: &Path, index: usize| {
            read_refs(path)[index].rest.get("version").cloned().unwrap()
        };
        let new = serde_json::Value::Array(new);
        assert_eq!(version(&uses.join("world_behavior_packs.json"), 0), new);
        assert_eq!(
            version(&uses.join("world_behavior_packs.json"), 1),
            serde_json::json!([2, 0, 0])
        );
        assert_eq!(
            version(&own.join("world_behavior_packs.json"), 0),
            serde_json::json!([1, 0, 0])
        );
        let global = user.join("minecraftpe/global_resource_packs.json");
        assert_eq!(version(&global, 0), new);
        assert_eq!(read_refs(&global)[0].rest.get("subpack").unwrap(), "x");
    }

    #[test]
    fn sets_global_packs_in_order_keeping_the_games_fields() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("Minecraft Bedrock");
        let com_mojang = root
            .join("Users")
            .join("Shared")
            .join("games")
            .join("com.mojang");
        let user = root
            .join("Users")
            .join("123")
            .join("games")
            .join("com.mojang");
        write_pack(
            &com_mojang.join("resource_packs").join("a"),
            "aaaa0000-0000-4000-8000-000000000001",
            "resources",
            None,
        );
        write_pack(
            &com_mojang.join("resource_packs").join("b"),
            "bbbb0000-0000-4000-8000-000000000002",
            "resources",
            None,
        );
        std::fs::create_dir_all(user.join("minecraftpe")).unwrap();
        std::fs::write(
            user.join("minecraftpe").join("global_resource_packs.json"),
            r#"[{"pack_id":"aaaa0000-0000-4000-8000-000000000001","subpack":"x","version":[1,0,0]}]"#,
        )
        .unwrap();

        assert_eq!(
            global_order(&com_mojang),
            ["aaaa0000-0000-4000-8000-000000000001"]
        );
        set_global_packs(
            &com_mojang,
            &[
                "bbbb0000-0000-4000-8000-000000000002".into(),
                "aaaa0000-0000-4000-8000-000000000001".into(),
                "not-installed".into(),
            ],
        )
        .unwrap();
        assert_eq!(
            global_order(&com_mojang),
            [
                "bbbb0000-0000-4000-8000-000000000002",
                "aaaa0000-0000-4000-8000-000000000001"
            ]
        );
        let text =
            std::fs::read_to_string(user.join("minecraftpe").join("global_resource_packs.json"))
                .unwrap();
        assert!(text.contains("\"subpack\": \"x\""));

        set_global_packs(&com_mojang, &[]).unwrap();
        assert!(global_order(&com_mojang).is_empty());
    }

    #[test]
    fn parses_manifests_with_comments_and_trailing_commas() {
        let manifest = Manifest::parse(
            r#"{
                // Bedrock allows this
                "format_version": 2,
                "header": {
                    "name": "§aCool Pack",
                    "uuid": "A1B2C3D4-0000-4000-8000-000000000001",
                    "version": [1, 2, 3],
                },
                "modules": [{ "type": "data", "uuid": "x", "version": [1, 0, 0] }],
            }"#,
        )
        .expect("manifest parses");
        assert_eq!(manifest.uuid(), "a1b2c3d4-0000-4000-8000-000000000001");
        assert_eq!(manifest.version(), "1.2.3");
        assert_eq!(manifest.kind(), Some(PackKind::Behavior));
        assert_eq!(display_text(&manifest.header.name, "x"), "Cool Pack");
    }

    #[test]
    fn toggles_global_packs_and_counts_worlds() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let shared = root.join("Users/Shared/games/com.mojang");
        let pack = shared.join("resource_packs/soft");
        std::fs::create_dir_all(&pack).unwrap();
        std::fs::write(
            pack.join("manifest.json"),
            r#"{"header":{"name":"Soft","uuid":"AAAA","version":[1,9,0]},"modules":[{"type":"resources"}]}"#,
        )
        .unwrap();
        let user = root.join("Users/123/games/com.mojang");
        let world = user.join("minecraftWorlds/w1");
        std::fs::create_dir_all(&world).unwrap();
        std::fs::write(
            world.join("world_resource_packs.json"),
            r#"[{"pack_id":"aaaa","version":[1,9,0]}]"#,
        )
        .unwrap();
        std::fs::create_dir_all(user.join("minecraftpe")).unwrap();
        std::fs::write(
            user.join("minecraftpe/global_resource_packs.json"),
            r#"[{"pack_id":"bbbb","subpack":"x","version":[1,0,0]}]"#,
        )
        .unwrap();

        let records = Records::default();
        let listed = list(&shared, &records);
        assert_eq!(listed[0].global, Some(false));
        assert_eq!(listed[0].worlds, Some(1));

        set_global(&shared, &pack, true).unwrap();
        assert_eq!(list(&shared, &records)[0].global, Some(true));
        let text =
            std::fs::read_to_string(user.join("minecraftpe/global_resource_packs.json")).unwrap();
        assert!(
            text.contains(r#""subpack": "x""#),
            "keeps other packs: {text}"
        );

        set_global(&shared, &pack, false).unwrap();
        assert_eq!(list(&shared, &records)[0].global, Some(false));
    }

    #[test]
    fn falls_back_for_localised_names() {
        assert_eq!(display_text("pack.name", "Folder"), "Folder");
    }
}
