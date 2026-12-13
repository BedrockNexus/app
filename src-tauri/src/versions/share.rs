//! A setup as one file to send to someone (`.bnsetup`, a ZIP). What came from
//! BedrockNexus is only named in it and downloads again on the other side;
//! packs and mods from anywhere else go in whole, and worlds if asked.

use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use zip::write::SimpleFileOptions;

use super::catalog::Edition;
use super::{
    MODDED_PREFIX, close_game_first, data, data_root, ensure_player, file_safe, modded, worlds,
};
use crate::error::{Error, Result};
use crate::install::{self, StagedPack};
use crate::modded::{levi::inside, mods};
use crate::packs::{self, PackKind};
use crate::records::Records;

pub const EXTENSION: &str = "bnsetup";
const MANIFEST: &str = "setup.json";
const FORMAT: u32 = 1;
const MAX_MANIFEST: u64 = 4 * 1024 * 1024;
const MAX_ENTRIES: usize = 400_000;
const MAX_UNPACKED: u64 = 16 * 1024 * 1024 * 1024;

/// A listing on BedrockNexus, at one release.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Reference {
    /// `addons`, `resource-packs` or `mods`.
    pub section: String,
    pub id: String,
    pub version: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SharedPack {
    pub name: String,
    pub uuid: String,
    pub version: String,
    pub kind: PackKind,
    /// Downloads from BedrockNexus; without it the pack is in the file.
    pub source: Option<Reference>,
    /// Its folder in the file.
    pub folder: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SharedMod {
    pub name: String,
    pub version: String,
    pub enabled: bool,
    pub source: Option<Reference>,
    pub folder: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SharedWorld {
    pub name: String,
    pub folder: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedSetup {
    pub format: u32,
    pub name: String,
    pub edition: Edition,
    /// The game version players know: 1.26.60.
    pub version: String,
    /// LeviLamina's version, for a modded version.
    pub loader: Option<String>,
    #[serde(default)]
    pub packs: Vec<SharedPack>,
    #[serde(default)]
    pub mods: Vec<SharedMod>,
    /// Resource packs on for every world, highest first.
    #[serde(default)]
    pub global_packs: Vec<String>,
    #[serde(default)]
    pub worlds: Vec<SharedWorld>,
}

/// Where an installed pack can be downloaded, as the app worked it out.
#[derive(Debug, Deserialize)]
pub struct KnownPack {
    pub uuid: String,
    pub source: Reference,
}

#[derive(Debug, Deserialize)]
pub struct ShareOptions {
    pub name: String,
    /// World folders to put in.
    pub worlds: Vec<String>,
    pub known: Vec<KnownPack>,
}

fn add_tree(
    zip: &mut zip::ZipWriter<File>,
    dir: &Path,
    name: &str,
    options: SimpleFileOptions,
    skip: &dyn Fn(&str) -> bool,
) -> Result<()> {
    for entry in std::fs::read_dir(dir)?.flatten() {
        let file = entry.file_name().to_string_lossy().to_string();
        if skip(&file) {
            continue;
        }
        let path = entry.path();
        let target = format!("{name}/{file}");
        let kind = entry.file_type()?;
        if kind.is_dir() {
            zip.add_directory(format!("{target}/"), options)?;
            add_tree(zip, &path, &target, options, &|_| false)?;
        } else if kind.is_file() {
            zip.start_file(target, options)?;
            std::io::copy(&mut File::open(&path)?, zip)?;
        }
    }
    Ok(())
}

/// The manifest, and the folders that go in the file: name there, and path.
struct Contents {
    setup: SharedSetup,
    packs: Vec<(String, PathBuf)>,
    mods: Vec<(String, PathBuf)>,
    worlds: Vec<(String, PathBuf)>,
}

fn write(contents: &Contents, out: &Path) -> Result<()> {
    let part = out.with_extension("bnsetup.part");
    let result = (|| -> Result<()> {
        let mut zip = zip::ZipWriter::new(File::create(&part)?);
        let options = SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated)
            .large_file(true);
        zip.start_file(MANIFEST, options)?;
        zip.write_all(
            &serde_json::to_vec_pretty(&contents.setup)
                .map_err(|error| Error::Other(error.to_string()))?,
        )?;
        // A linked pack is a creator's project folder.
        let unneeded = |name: &str| name.starts_with('.') || name == "node_modules";
        for (folder, dir) in &contents.packs {
            add_tree(&mut zip, dir, folder, options, &unneeded)?;
        }
        for (folder, dir) in &contents.mods {
            add_tree(&mut zip, dir, folder, options, &mods::is_personal)?;
        }
        for (folder, dir) in &contents.worlds {
            add_tree(&mut zip, dir, folder, options, &|_| false)?;
        }
        zip.finish()?;
        std::fs::rename(&part, out)?;
        Ok(())
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&part);
    }
    result
}

/// Saves a version or setup as a file at `out`.
pub fn export(app: &AppHandle, id: &str, options: &ShareOptions, out: &Path) -> Result<()> {
    if !out
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case(EXTENSION))
    {
        return Err(Error::Other(format!("Save it as a .{EXTENSION} file.")));
    }
    if !options.worlds.is_empty() {
        close_game_first()?;
    }
    let overview = super::overview(app)?;
    let version = overview
        .versions
        .iter()
        .find(|version| version.id == id)
        .ok_or_else(|| Error::Other("That version isn't installed.".into()))?;
    let (edition, root) = data_root(app, id)?;
    let com_mojang = data::shared_com_mojang(&root);
    let known: HashMap<String, &Reference> = options
        .known
        .iter()
        .map(|pack| (pack.uuid.to_lowercase(), &pack.source))
        .collect();
    let mut contents = Contents {
        setup: SharedSetup {
            format: FORMAT,
            name: options.name.trim().to_string(),
            edition,
            version: version.version.clone(),
            loader: version
                .modded
                .as_ref()
                .map(|info| info.loader_version.clone()),
            packs: Vec::new(),
            mods: Vec::new(),
            global_packs: packs::global_order(&com_mojang),
            worlds: Vec::new(),
        },
        packs: Vec::new(),
        mods: Vec::new(),
        worlds: Vec::new(),
    };
    for pack in packs::list(&com_mojang, &Records::default()) {
        // A creator's own copy goes in whole, even if it's published too.
        let source = known
            .get(&pack.uuid)
            .filter(|_| pack.linked.is_none())
            .map(|source| (*source).clone());
        let folder = source
            .is_none()
            .then(|| format!("packs/{}", contents.packs.len()));
        if let Some(folder) = &folder {
            contents.packs.push((folder.clone(), pack.path));
        }
        contents.setup.packs.push(SharedPack {
            name: pack.name,
            uuid: pack.uuid,
            version: pack.version,
            kind: pack.kind,
            source,
            folder,
        });
    }
    if id.starts_with(MODDED_PREFIX) {
        let game = modded::find(app, id)?.path;
        for item in mods::list(&game) {
            let source = item.source.as_ref().map(|source| Reference {
                section: "mods".into(),
                id: source.id.clone(),
                version: source.version.clone(),
            });
            let folder = source
                .is_none()
                .then(|| format!("mods/{}", contents.mods.len()));
            if let Some(folder) = &folder {
                contents
                    .mods
                    .push((folder.clone(), mods::folder(&game, &item.folder)?));
            }
            contents.setup.mods.push(SharedMod {
                name: item.name,
                version: item.version,
                enabled: item.enabled,
                source,
                folder,
            });
        }
    }
    for world in &options.worlds {
        let path = worlds::find(&root, world)?;
        let folder = format!("worlds/{}", contents.worlds.len());
        contents.setup.worlds.push(SharedWorld {
            name: worlds::describe(&path).name,
            folder: folder.clone(),
        });
        contents.worlds.push((folder, path));
    }
    write(&contents, out)
}

/// A file name for a setup: "Survival with friends.bnsetup".
pub fn file_name(name: &str) -> String {
    format!("{}.{EXTENSION}", file_safe(name.trim()))
}

fn not_a_setup() -> Error {
    Error::Other("This file isn't a setup shared from BedrockNexus.".into())
}

fn open(path: &Path) -> Result<(zip::ZipArchive<File>, SharedSetup)> {
    let mut archive = zip::ZipArchive::new(File::open(path)?).map_err(|_| not_a_setup())?;
    if archive.len() > MAX_ENTRIES {
        return Err(Error::TooLarge);
    }
    let mut text = String::new();
    archive
        .by_name(MANIFEST)
        .map_err(|_| not_a_setup())?
        .take(MAX_MANIFEST)
        .read_to_string(&mut text)
        .map_err(|_| not_a_setup())?;
    let value: serde_json::Value = serde_json::from_str(&text).map_err(|_| not_a_setup())?;
    if value["format"].as_u64() > Some(FORMAT.into()) {
        return Err(Error::Other(
            "This setup was shared from a newer BedrockNexus. Update the app, then open it again."
                .into(),
        ));
    }
    let setup = serde_json::from_value(value).map_err(|_| not_a_setup())?;
    Ok((archive, setup))
}

/// What a shared file holds, before anything is unpacked.
pub fn read(path: &Path) -> Result<SharedSetup> {
    Ok(open(path)?.1)
}

/// Unpacks one folder of the file into `target`. `left` is how much may
/// still be written, over the whole file.
fn unpack(
    archive: &mut zip::ZipArchive<File>,
    folder: &str,
    target: &Path,
    left: &mut u64,
) -> Result<()> {
    let prefix = format!("{folder}/");
    for index in 0..archive.len() {
        let mut entry = archive.by_index(index)?;
        let name = entry.name()?.replace('\\', "/");
        let Some(relative) = name.strip_prefix(&prefix).filter(|rest| !rest.is_empty()) else {
            continue;
        };
        if entry.is_symlink() {
            continue;
        }
        let path = inside(target, relative.trim_end_matches('/'))?;
        if entry.is_dir() {
            std::fs::create_dir_all(&path)?;
            continue;
        }
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let mut out = File::create(&path)?;
        let written = std::io::copy(&mut (&mut entry).take(*left + 1), &mut out)?;
        *left = left.checked_sub(written).ok_or(Error::TooLarge)?;
    }
    Ok(())
}

#[derive(Debug, Default, Serialize)]
pub struct Added {
    pub packs: usize,
    pub mods: usize,
    pub worlds: usize,
    /// Names of what couldn't be added.
    pub failed: Vec<String>,
}

/// Unpacks the packs, mods and worlds that are in the file into a version or
/// setup. The app installs the ones from BedrockNexus itself.
pub fn add(app: &AppHandle, id: &str, path: &Path, with_worlds: bool) -> Result<Added> {
    close_game_first()?;
    let (mut archive, setup) = open(path)?;
    let (_, root) = data_root(app, id)?;
    let game = id
        .starts_with(MODDED_PREFIX)
        .then(|| modded::find(app, id))
        .transpose()?
        .map(|version| version.path);
    // Without one there's nowhere for worlds; packs still go in.
    let has_player = ensure_player(app, id).is_ok();
    let com_mojang = data::shared_com_mojang(&root);
    std::fs::create_dir_all(&com_mojang)?;
    let data_dir = app.path().app_data_dir()?;
    let work = app.path().app_cache_dir()?.join("shared").join(format!(
        "{}-{}",
        std::process::id(),
        chrono::Utc::now().timestamp_millis()
    ));
    let mut left = MAX_UNPACKED;
    let mut added = Added::default();
    let result = (|| -> Result<()> {
        let mut staged = Vec::new();
        for (index, pack) in setup.packs.iter().enumerate() {
            let Some(folder) = &pack.folder else { continue };
            let dir = work.join(format!("pack-{index}"));
            std::fs::create_dir_all(&dir)?;
            unpack(&mut archive, folder, &dir, &mut left)?;
            let manifest = packs::read_manifest(&dir);
            let kind = manifest.as_ref().and_then(|manifest| manifest.kind());
            match (manifest, kind) {
                (Some(manifest), Some(kind)) => staged.push(StagedPack {
                    manifest,
                    kind,
                    dir,
                }),
                _ => added.failed.push(pack.name.clone()),
            }
        }
        let placed = install::place(&com_mojang, staged)?;
        added.packs = placed.len();
        let mut records = Records::load(&data_dir);
        for pack in &placed {
            records.set_from_file(&pack.uuid, &pack.version);
        }
        records.save(&data_dir)?;

        for (index, item) in setup.mods.iter().enumerate() {
            let Some(folder) = &item.folder else { continue };
            let Some(game) = &game else {
                added.failed.push(item.name.clone());
                continue;
            };
            let dir = work.join(format!("mod-{index}"));
            std::fs::create_dir_all(&dir)?;
            unpack(&mut archive, folder, &dir, &mut left)?;
            match mods::add_folder(game, &dir, item.enabled)? {
                Some(_) => added.mods += 1,
                None => added.failed.push(item.name.clone()),
            }
        }

        for world in setup.worlds.iter().filter(|_| with_worlds) {
            if !has_player {
                added.failed.push(world.name.clone());
                continue;
            }
            let parent = worlds::worlds_parent(&root)?;
            let target = parent.join(worlds::new_folder(&parent));
            let unpacked = unpack(&mut archive, &world.folder, &target, &mut left);
            if unpacked.is_err() || !target.join("level.dat").is_file() {
                let _ = std::fs::remove_dir_all(&target);
                unpacked?;
                added.failed.push(world.name.clone());
                continue;
            }
            added.worlds += 1;
        }
        Ok(())
    })();
    let _ = std::fs::remove_dir_all(&work);
    result.map(|()| added)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup(folder: &str) -> SharedSetup {
        SharedSetup {
            format: FORMAT,
            name: "Friends".into(),
            edition: Edition::Release,
            version: "1.26.60".into(),
            loader: None,
            packs: vec![SharedPack {
                name: "Mine".into(),
                uuid: "aaaaaaaa-0000-4000-8000-000000000001".into(),
                version: "1.0.0".into(),
                kind: PackKind::Resource,
                source: None,
                folder: Some(folder.into()),
            }],
            mods: Vec::new(),
            global_packs: Vec::new(),
            worlds: Vec::new(),
        }
    }

    #[test]
    fn writes_and_reads_a_shared_setup() {
        let temp = tempfile::tempdir().unwrap();
        let pack = temp.path().join("pack");
        std::fs::create_dir_all(pack.join("textures")).unwrap();
        std::fs::create_dir_all(pack.join(".git")).unwrap();
        std::fs::write(pack.join(".git/config"), "secret").unwrap();
        std::fs::write(pack.join("manifest.json"), "{}").unwrap();
        std::fs::write(pack.join("textures/a.png"), "png").unwrap();
        let out = temp.path().join(file_name("Friends: 1"));
        assert_eq!(out.file_name().unwrap(), "Friends_ 1.bnsetup");
        write(
            &Contents {
                setup: setup("packs/0"),
                packs: vec![("packs/0".into(), pack.clone())],
                mods: Vec::new(),
                worlds: Vec::new(),
            },
            &out,
        )
        .unwrap();

        assert_eq!(read(&out).unwrap().packs[0].name, "Mine");
        let (mut archive, _) = open(&out).unwrap();
        let target = temp.path().join("out");
        let mut left = 100;
        unpack(&mut archive, "packs/0", &target, &mut left).unwrap();
        assert!(target.join("textures/a.png").is_file());
        assert!(!target.join(".git").exists());
        assert_eq!(left, 95);
        // Nothing past the limit.
        let mut left = 2;
        assert!(unpack(&mut archive, "packs/0", &target, &mut left).is_err());
        assert!(read(&pack.join("manifest.json")).is_err());
    }

    #[test]
    fn never_writes_outside_the_folder() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("bad.bnsetup");
        let mut zip = zip::ZipWriter::new(File::create(&path).unwrap());
        zip.start_file(MANIFEST, SimpleFileOptions::default())
            .unwrap();
        zip.write_all(&serde_json::to_vec(&setup("packs/0")).unwrap())
            .unwrap();
        zip.start_file("packs/0/../../evil.txt", SimpleFileOptions::default())
            .unwrap();
        zip.write_all(b"x").unwrap();
        zip.finish().unwrap();
        let (mut archive, _) = open(&path).unwrap();
        let target = temp.path().join("a/b");
        assert!(unpack(&mut archive, "packs/0", &target, &mut 100).is_err());
        assert!(!temp.path().join("evil.txt").exists());
        assert!(!temp.path().join("a/evil.txt").exists());
    }
}
