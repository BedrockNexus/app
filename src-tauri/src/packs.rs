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
            packs.push(InstalledPack {
                version: manifest.version(),
                name: display_text(&manifest.header.name, &folder_name),
                description: display_text(&manifest.header.description, ""),
                kind: manifest.kind().unwrap_or(*default_kind),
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
    fn falls_back_for_localised_names() {
        assert_eq!(display_text("pack.name", "Folder"), "Folder");
    }
}
