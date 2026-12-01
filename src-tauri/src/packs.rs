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
                source: records.source_for(&uuid).cloned(),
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
    let version: Vec<serde_json::Value> = match &manifest.header.version {
        serde_json::Value::Array(parts) => parts.clone(),
        _ => vec![1.into(), 0.into(), 0.into()],
    };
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

/// True when `path` is a direct child of one of com.mojang's pack folders.
pub fn is_pack_dir(com_mojang: &Path, path: &Path) -> bool {
    let Ok(path) = path.canonicalize() else {
        return false;
    };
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
