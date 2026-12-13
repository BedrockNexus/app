//! Worlds and packs per version. The game always reads one folder in
//! %APPDATA% per edition; a version with its own worlds gets that folder
//! swapped in while it runs, by renaming, so nothing is ever copied over or
//! deleted. Everything else uses "main", the folder the game made itself.
//!
//! Swaps are written down before they start, so a crash half way is finished
//! the next time the app opens.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};
use crate::versions::catalog::Edition;

pub const MAIN: &str = "main";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Swap {
    pub edition: Edition,
    pub from: String,
    pub to: String,
}

/// The folder the game reads for an edition.
pub fn game_root(edition: Edition) -> Option<PathBuf> {
    std::env::var_os("APPDATA").map(|roaming| PathBuf::from(roaming).join(edition.data_folder()))
}

pub fn parked(profiles: &Path, edition: Edition, set: &str) -> PathBuf {
    profiles.join(edition.as_str()).join(sanitize(set))
}

fn sanitize(set: &str) -> String {
    set.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect()
}

/// Where a data set is now: the game's folder if it's the active one.
pub fn location(profiles: &Path, edition: Edition, set: &str, active: &str) -> Result<PathBuf> {
    if set == active {
        game_root(edition).ok_or(Error::MinecraftNotFound)
    } else {
        Ok(parked(profiles, edition, set))
    }
}

/// Moves the active set out of the game's folder and `to` into it.
pub fn swap(profiles: &Path, swap: &Swap) -> Result<()> {
    let root = game_root(swap.edition).ok_or(Error::MinecraftNotFound)?;
    let from = parked(profiles, swap.edition, &swap.from);
    let to = parked(profiles, swap.edition, &swap.to);
    std::fs::create_dir_all(profiles.join(swap.edition.as_str()))?;
    if root.exists() {
        if from.exists() {
            return Err(Error::Other(format!(
                "Worlds are already parked at {}. Move that folder away, then try again.",
                from.display()
            )));
        }
        std::fs::rename(&root, &from).map_err(|error| {
            Error::Other(format!(
                "Couldn't switch worlds ({error}). Close Minecraft and anything using its folder, then try again."
            ))
        })?;
    }
    if to.exists()
        && let Err(error) = std::fs::rename(&to, &root)
    {
        // Put the old set back so the game still finds its worlds.
        let _ = std::fs::rename(&from, &root);
        return Err(Error::Other(format!("Couldn't switch worlds ({error}).")));
    }
    Ok(())
}

/// Finishes a swap that was interrupted; returns the set now active.
pub fn recover(profiles: &Path, swap: &Swap) -> String {
    let Some(root) = game_root(swap.edition) else {
        return swap.from.clone();
    };
    let from = parked(profiles, swap.edition, &swap.from);
    let to = parked(profiles, swap.edition, &swap.to);
    match (root.exists(), from.exists()) {
        // Not started.
        (true, false) => swap.from.clone(),
        // Half way: the old set is parked; bring the new one in.
        (false, true) => {
            if to.exists() && std::fs::rename(&to, &root).is_err() {
                return swap.to.clone();
            }
            swap.to.clone()
        }
        // Done.
        _ => swap.to.clone(),
    }
}

/// The folder packs go in, inside a data set.
pub fn shared_com_mojang(set_root: &Path) -> PathBuf {
    set_root
        .join("Users")
        .join("Shared")
        .join("games")
        .join("com.mojang")
}

/// Each player's worlds folder in a data set.
pub fn world_dirs(set_root: &Path) -> Vec<PathBuf> {
    let Ok(users) = std::fs::read_dir(set_root.join("Users")) else {
        return Vec::new();
    };
    users
        .filter_map(|entry| entry.ok())
        .filter(|entry| entry.file_name() != "Shared" && entry.path().is_dir())
        .map(|entry| {
            entry
                .path()
                .join("games")
                .join("com.mojang")
                .join("minecraftWorlds")
        })
        .filter(|path| path.is_dir())
        .collect()
}

/// The player folders in a data set (named by Xbox id), last used first.
pub fn players(set_root: &Path) -> Vec<(String, std::time::SystemTime)> {
    let mut found: Vec<_> = std::fs::read_dir(set_root.join("Users"))
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entry| entry.file_name() != "Shared")
        .filter_map(|entry| {
            let com_mojang = entry.path().join("games").join("com.mojang");
            let used = std::fs::metadata(com_mojang.join("minecraftWorlds"))
                .or_else(|_| std::fs::metadata(&com_mojang))
                .and_then(|meta| meta.modified())
                .ok()?;
            Some((entry.file_name().to_string_lossy().to_string(), used))
        })
        .collect();
    found.sort_by_key(|(_, used)| std::cmp::Reverse(*used));
    found
}

/// Gives a data set the game hasn't opened yet a worlds folder for `player`.
pub fn add_player(set_root: &Path, player: &str) -> Result<()> {
    std::fs::create_dir_all(
        set_root
            .join("Users")
            .join(player)
            .join("games")
            .join("com.mojang")
            .join("minecraftWorlds"),
    )?;
    Ok(())
}

pub fn count_worlds(set_root: &Path) -> usize {
    world_dirs(set_root)
        .iter()
        .filter_map(|dir| std::fs::read_dir(dir).ok())
        .map(|entries| {
            entries
                .filter_map(|e| e.ok())
                .filter(|e| e.path().is_dir())
                .count()
        })
        .sum()
}

/// Copies worlds between data sets; worlds already there are left alone.
pub fn copy_worlds(from_root: &Path, to_root: &Path) -> Result<usize> {
    let mut copied = 0;
    for dir in world_dirs(from_root) {
        let Ok(relative) = dir.strip_prefix(from_root) else {
            continue;
        };
        let target = to_root.join(relative);
        std::fs::create_dir_all(&target)?;
        for world in std::fs::read_dir(&dir)?.filter_map(|e| e.ok()) {
            let destination = target.join(world.file_name());
            if world.path().is_dir() && !destination.exists() {
                copy_tree(&world.path(), &destination)?;
                copied += 1;
            }
        }
    }
    Ok(copied)
}

fn copy_tree(from: &Path, to: &Path) -> Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)?.filter_map(|e| e.ok()) {
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_tree(&entry.path(), &target)?;
        } else {
            std::fs::copy(entry.path(), &target)?;
        }
    }
    Ok(())
}

/// Zips every world in a data set into `zip_path`.
pub fn backup_worlds(set_root: &Path, zip_path: &Path) -> Result<usize> {
    use zip::write::SimpleFileOptions;
    let dirs = world_dirs(set_root);
    if dirs.is_empty() {
        return Err(Error::Other(
            "This version has no worlds to back up yet.".into(),
        ));
    }
    if let Some(parent) = zip_path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let file = std::fs::File::create(zip_path)?;
    let mut zip = zip::ZipWriter::new(file);
    let options = SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .large_file(true);
    let mut worlds = 0;
    for dir in &dirs {
        for world in std::fs::read_dir(dir)?.filter_map(|e| e.ok()) {
            if world.path().is_dir() {
                add_to_zip(&mut zip, &world.path(), dir, options)?;
                worlds += 1;
            }
        }
    }
    zip.finish()?;
    Ok(worlds)
}

fn add_to_zip(
    zip: &mut zip::ZipWriter<std::fs::File>,
    path: &Path,
    base: &Path,
    options: zip::write::SimpleFileOptions,
) -> Result<()> {
    for entry in std::fs::read_dir(path)?.filter_map(|e| e.ok()) {
        let entry_path = entry.path();
        let name = entry_path
            .strip_prefix(base)
            .map_err(|_| Error::Other("Unexpected world path".into()))?
            .to_string_lossy()
            .replace('\\', "/");
        if entry.file_type()?.is_dir() {
            zip.add_directory(format!("{name}/"), options)?;
            add_to_zip(zip, &entry_path, base, options)?;
        } else {
            zip.start_file(name, options)?;
            let mut source = std::fs::File::open(&entry_path)?;
            std::io::copy(&mut source, zip)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_and_copies_worlds_without_overwriting() {
        let temp = tempfile::tempdir().unwrap();
        let a = temp.path().join("a");
        let b = temp.path().join("b");
        let worlds = a.join("Users/123/games/com.mojang/minecraftWorlds");
        std::fs::create_dir_all(worlds.join("w1/db")).unwrap();
        std::fs::write(worlds.join("w1/levelname.txt"), "One").unwrap();
        std::fs::create_dir_all(worlds.join("w2")).unwrap();
        std::fs::create_dir_all(a.join("Users/Shared/games/com.mojang/minecraftWorlds/x")).unwrap();
        assert_eq!(count_worlds(&a), 2);

        let existing = b.join("Users/123/games/com.mojang/minecraftWorlds/w1");
        std::fs::create_dir_all(&existing).unwrap();
        std::fs::write(existing.join("levelname.txt"), "Mine").unwrap();
        assert_eq!(copy_worlds(&a, &b).unwrap(), 1);
        assert_eq!(
            std::fs::read_to_string(existing.join("levelname.txt")).unwrap(),
            "Mine"
        );
        assert_eq!(count_worlds(&b), 2);

        let zip_path = temp.path().join("backup.zip");
        assert_eq!(backup_worlds(&a, &zip_path).unwrap(), 2);
        let archive = zip::ZipArchive::new(std::fs::File::open(zip_path).unwrap()).unwrap();
        assert!(
            archive
                .file_names()
                .any(|name| name.is_ok_and(|name| name == "w1/levelname.txt"))
        );
    }

    #[test]
    fn keeps_set_names_inside_the_profiles_folder() {
        let path = parked(Path::new("p"), Edition::Release, "../../evil");
        assert_eq!(path, Path::new("p").join("release").join(".._.._evil"));
    }
}
