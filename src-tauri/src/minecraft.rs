//! Finds Minecraft Bedrock's `com.mojang` folder, where packs live.

use serde::Serialize;
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Location {
    /// `gdk` is the current Windows build, `uwp` the older Microsoft Store one.
    pub edition: &'static str,
    pub com_mojang: PathBuf,
}

/// The pack folders the app reads and installs into, by kind.
pub const PACK_DIRS: &[(&str, crate::packs::PackKind)] = &[
    ("behavior_packs", crate::packs::PackKind::Behavior),
    ("resource_packs", crate::packs::PackKind::Resource),
    ("skin_packs", crate::packs::PackKind::Skin),
    (
        "development_behavior_packs",
        crate::packs::PackKind::Behavior,
    ),
    (
        "development_resource_packs",
        crate::packs::PackKind::Resource,
    ),
];

/// Every com.mojang folder on this PC, preferred first.
pub fn locations() -> Vec<Location> {
    let mut found = Vec::new();

    // The current Windows (GDK) build keeps packs shared by all users here.
    if let Some(roaming) = std::env::var_os("APPDATA") {
        let path = PathBuf::from(roaming)
            .join("Minecraft Bedrock")
            .join("Users")
            .join("Shared")
            .join("games")
            .join("com.mojang");
        if path.is_dir() {
            found.push(Location {
                edition: "gdk",
                com_mojang: path,
            });
        }
    }

    // The older Microsoft Store (UWP) build.
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        let path = PathBuf::from(local)
            .join("Packages")
            .join("Microsoft.MinecraftUWP_8wekyb3d8bbwe")
            .join("LocalState")
            .join("games")
            .join("com.mojang");
        if path.is_dir() {
            found.push(Location {
                edition: "uwp",
                com_mojang: path,
            });
        }
    }

    found
}

/// The com.mojang folder packs are installed into.
pub fn primary() -> crate::error::Result<PathBuf> {
    locations()
        .into_iter()
        .next()
        .map(|location| location.com_mojang)
        .ok_or(crate::error::Error::MinecraftNotFound)
}
