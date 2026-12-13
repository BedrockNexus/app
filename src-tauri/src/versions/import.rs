//! Bringing worlds, packs and mods over from other launchers. Their files are
//! only read and copied, never changed.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use super::{MODDED_PREFIX, close_game_first, data, data_root, ensure_player, modded, worlds};
use crate::error::{Error, Result};
use crate::modded::mods;
use crate::packs;

/// How deep a picked folder is searched for worlds.
const MAX_DEPTH: u8 = 9;

/// One place with worlds, packs or mods in it.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub path: String,
    pub name: String,
    /// `store`, `levilauncher`, `bedrock-launcher` or `folder`.
    pub launcher: &'static str,
    /// 1.26.60, when the launcher wrote it down.
    pub version: Option<String>,
    pub worlds: Vec<worlds::World>,
    pub packs: usize,
    /// Names of its LeviLamina mods.
    pub mods: Vec<String>,
}

#[derive(Debug, Default)]
struct Found {
    worlds: Vec<PathBuf>,
    /// com.mojang folders, where packs are.
    com_mojang: Vec<PathBuf>,
}

/// The com.mojang folder with the packs for worlds in `worlds_dir`: shared by
/// every player in the current game, next to the worlds in the older one.
fn packs_root(worlds_dir: &Path) -> Option<PathBuf> {
    let com_mojang = worlds_dir.parent()?;
    let users = com_mojang
        .ancestors()
        .nth(3)
        .filter(|users| users.file_name().is_some_and(|name| name == "Users"));
    Some(match users {
        Some(users) => users.join("Shared").join("games").join("com.mojang"),
        None => com_mojang.to_path_buf(),
    })
}

fn worlds_in(dir: &Path) -> impl Iterator<Item = PathBuf> {
    folders(dir)
        .into_iter()
        .filter(|path| path.join("level.dat").is_file())
}

fn search(dir: &Path, depth: u8, found: &mut Found) {
    let name = dir.file_name().unwrap_or_default().to_string_lossy();
    if name.eq_ignore_ascii_case("minecraftWorlds") {
        found.com_mojang.extend(packs_root(dir));
        found.worlds.extend(worlds_in(dir));
        return;
    }
    if name.eq_ignore_ascii_case("com.mojang") {
        found.com_mojang.push(dir.to_path_buf());
    }
    if depth == 0 {
        return;
    }
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        // Links aren't followed, so a folder can't lead back to itself.
        if entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            search(&entry.path(), depth - 1, found);
        }
    }
}

fn find(root: &Path) -> Found {
    let mut found = Found::default();
    // A world on its own.
    if root.join("level.dat").is_file() {
        found.worlds.push(root.to_path_buf());
        return found;
    }
    search(root, MAX_DEPTH, &mut found);
    // A folder of copied worlds.
    if found.worlds.is_empty() {
        found.worlds.extend(worlds_in(root));
    }
    found.com_mojang.sort();
    found.com_mojang.dedup();
    found
}

/// The data folder in a LeviLauncher instance. Only that is searched: the
/// game's own files are large and hold no worlds.
fn levi_data(instance: &Path) -> PathBuf {
    ["Minecraft Bedrock", "Minecraft Bedrock Preview"]
        .iter()
        .map(|name| instance.join(name))
        .find(|path| path.is_dir())
        .unwrap_or_else(|| instance.join("Minecraft Bedrock"))
}

fn is_levi(path: &Path) -> bool {
    path.join(".levilauncher").is_dir() || path.join("mods").join(mods::LOADER).is_dir()
}

/// Everything in a source's folder, whichever launcher made it.
fn find_in(path: &Path) -> Found {
    if is_levi(path) {
        find(&levi_data(path))
    } else {
        find(path)
    }
}

fn source(
    path: &Path,
    name: String,
    launcher: &'static str,
    version: Option<String>,
) -> Option<Source> {
    let found = find_in(path);
    let mut list: Vec<_> = found
        .worlds
        .iter()
        .map(|path| worlds::describe(path))
        .collect();
    list.sort_by_key(|world| std::cmp::Reverse(world.modified));
    let source = Source {
        path: super::system::plain(path),
        name,
        launcher,
        version,
        packs: found
            .com_mojang
            .iter()
            .map(|dir| packs::list(dir, &Default::default()).len())
            .sum(),
        mods: mods::in_folder(path)
            .into_iter()
            .map(|(name, _)| name)
            .collect(),
        worlds: list,
    };
    (!source.worlds.is_empty() || source.packs > 0 || !source.mods.is_empty()).then_some(source)
}

fn folders(dir: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.is_dir())
        .collect()
}

fn title(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string_lossy().to_string())
}

#[derive(Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct LeviInstance {
    name: String,
    game_version: String,
}

/// 1.26.60.05 is what LeviLauncher calls 1.26.60.
fn short_version(version: &str) -> Option<String> {
    let parts: Vec<&str> = version.split('.').take(3).collect();
    (parts.len() == 3 && parts.iter().all(|part| part.parse::<u32>().is_ok()))
        .then(|| parts.join("."))
}

/// An instance of LeviLauncher: a game folder with its data in it.
fn levi_instance(dir: &Path) -> Option<Source> {
    let meta: LeviInstance = std::fs::read(dir.join(".levilauncher").join("instance.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    let name = match meta.name.trim() {
        "" => title(dir),
        name => name.to_string(),
    };
    source(dir, name, "levilauncher", short_version(&meta.game_version))
}

fn levi_instances(local: &Path) -> Vec<PathBuf> {
    let levi = local.join("LeviLauncher");
    ["Instances", "versions"]
        .iter()
        .flat_map(|dir| folders(&levi.join(dir)))
        .collect()
}

/// Folders where other launchers keep an unpacked game.
pub fn game_folders() -> Vec<PathBuf> {
    let mut list = Vec::new();
    if let Some(local) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
        list.extend(levi_instances(&local));
    }
    if let Some(roaming) = std::env::var_os("APPDATA").map(PathBuf::from) {
        list.extend(folders(
            &roaming.join(".minecraft_bedrock").join("versions"),
        ));
    }
    list
}

/// Other launchers' worlds, packs and mods on this PC.
pub fn sources() -> Vec<Source> {
    let mut list = Vec::new();
    if let Some(local) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
        for (package, name) in [
            ("Microsoft.MinecraftUWP_8wekyb3d8bbwe", "Older Minecraft"),
            (
                "Microsoft.MinecraftWindowsBeta_8wekyb3d8bbwe",
                "Older Minecraft Preview",
            ),
        ] {
            let state = local.join("Packages").join(package).join("LocalState");
            list.extend(source(&state.join("games"), name.into(), "store", None));
        }
        list.extend(
            levi_instances(&local)
                .iter()
                .filter_map(|path| levi_instance(path)),
        );
    }
    if let Some(roaming) = std::env::var_os("APPDATA").map(PathBuf::from) {
        let installations = roaming.join(".minecraft_bedrock").join("installations");
        for installation in folders(&installations)
            .iter()
            .flat_map(|profile| folders(profile))
        {
            list.extend(source(
                &installation.join("packageData"),
                title(&installation),
                "bedrock-launcher",
                None,
            ));
        }
    }
    list
}

/// What a picked folder holds.
pub fn scan(path: &Path) -> Result<Source> {
    if !path.is_dir() {
        return Err(Error::Other("That folder isn't there any more.".into()));
    }
    let found = if is_levi(path) {
        levi_instance(path)
    } else {
        source(path, title(path), "folder", None)
    };
    found.ok_or_else(|| {
        Error::Other("There are no Minecraft Bedrock worlds or packs in that folder.".into())
    })
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Wanted {
    /// The source's folder.
    pub path: PathBuf,
    /// Full paths of the worlds to copy.
    pub worlds: Vec<PathBuf>,
    /// Every pack, not only those the worlds use.
    pub all_packs: bool,
    pub mods: bool,
}

#[derive(Debug, Default, Serialize)]
pub struct Imported {
    pub worlds: usize,
    pub packs: usize,
    pub mods: usize,
}

fn copy_world(world: &Path, parent: &Path) -> Result<()> {
    let mut target = parent.join(title(world));
    if target.exists() {
        target = parent.join(worlds::new_folder(parent));
    }
    worlds::copy_tree(world, &target, &[]).inspect_err(|_| {
        let _ = std::fs::remove_dir_all(&target);
    })
}

fn bring(wanted: &Wanted, to: &Path, game: Option<&Path>) -> Result<Imported> {
    let mut done = Imported::default();
    let packs_to = data::shared_com_mojang(to);
    std::fs::create_dir_all(&packs_to)?;
    let found = find_in(&wanted.path);
    for world in &wanted.worlds {
        if !found.worlds.contains(world) {
            return Err(Error::Other(format!(
                "{} isn't there any more.",
                title(world)
            )));
        }
        copy_world(world, &worlds::worlds_parent(to)?)?;
        done.worlds += 1;
        if let Some(from) = world.parent().and_then(packs_root) {
            done.packs += packs::copy_used_packs(&from, std::slice::from_ref(world), &packs_to)?;
        }
    }
    if wanted.all_packs {
        for from in &found.com_mojang {
            done.packs += packs::copy_all_packs(from, &packs_to)?;
        }
    }
    if let Some(game) = game.filter(|_| wanted.mods) {
        for (_, folder) in mods::in_folder(&wanted.path) {
            done.mods += usize::from(mods::add_folder(game, &folder, true)?.is_some());
        }
    }
    Ok(done)
}

/// Copies what was picked into a version or setup.
pub fn run(app: &AppHandle, id: &str, wanted: &Wanted) -> Result<Imported> {
    close_game_first()?;
    let (_, root) = data_root(app, id)?;
    // Copying a place into itself would never end.
    let from = wanted.path.canonicalize()?;
    if root
        .canonicalize()
        .is_ok_and(|root| root.starts_with(&from) || from.starts_with(&root))
    {
        return Err(Error::Other("Those are already in this version.".into()));
    }
    if !wanted.worlds.is_empty() {
        ensure_player(app, id)?;
    }
    let game = id
        .starts_with(MODDED_PREFIX)
        .then(|| modded::find(app, id))
        .transpose()?
        .map(|version| version.path);
    bring(wanted, &root, game.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn world(dir: &Path, name: &str, pack: Option<&str>) {
        std::fs::create_dir_all(dir.join("db")).unwrap();
        std::fs::write(dir.join("level.dat"), "x").unwrap();
        std::fs::write(dir.join("levelname.txt"), name).unwrap();
        if let Some(uuid) = pack {
            std::fs::write(
                dir.join("world_resource_packs.json"),
                format!(r#"[{{"pack_id":"{uuid}","version":[1,0,0]}}]"#),
            )
            .unwrap();
        }
    }

    fn pack(dir: &Path, uuid: &str) {
        std::fs::create_dir_all(dir).unwrap();
        std::fs::write(
            dir.join("manifest.json"),
            format!(
                r#"{{"format_version":2,"header":{{"name":"P","uuid":"{uuid}","version":[1,0,0]}},"modules":[{{"type":"resources","uuid":"{uuid}","version":[1,0,0]}}]}}"#
            ),
        )
        .unwrap();
    }

    fn all(source: &Source, all_packs: bool) -> Wanted {
        Wanted {
            path: PathBuf::from(&source.path),
            worlds: source
                .worlds
                .iter()
                .map(|world| PathBuf::from(&world.path))
                .collect(),
            all_packs,
            mods: true,
        }
    }

    #[test]
    fn brings_worlds_and_packs_from_both_layouts() {
        const A: &str = "aaaaaaaa-0000-4000-8000-000000000001";
        const B: &str = "bbbbbbbb-0000-4000-8000-000000000002";
        let temp = tempfile::tempdir().unwrap();
        // The older game: worlds and packs side by side.
        let old = temp.path().join("LocalState").join("games");
        let mojang = old.join("com.mojang");
        world(&mojang.join("minecraftWorlds/one"), "Old", Some(A));
        pack(&mojang.join("resource_packs/A"), A);
        pack(&mojang.join("resource_packs/B"), B);
        // Templates have a level.dat too, but aren't worlds.
        world(&mojang.join("world_templates/t"), "Template", None);
        // The current one: packs shared, worlds per player.
        let new = temp.path().join("packageData");
        world(
            &new.join("Users/1/games/com.mojang/minecraftWorlds/one"),
            "New",
            Some(B),
        );
        pack(
            &new.join("Users/Shared/games/com.mojang/resource_packs/B"),
            B,
        );

        let to = temp.path().join("to");
        data::add_player(&to, "42").unwrap();
        let first = scan(&old).unwrap();
        assert_eq!((first.worlds.len(), first.packs), (1, 2));
        let done = bring(&all(&first, false), &to, None).unwrap();
        assert_eq!((done.worlds, done.packs), (1, 1));
        let second = scan(&new).unwrap();
        let done = bring(&all(&second, true), &to, None).unwrap();
        // Same folder name as the first one: both are kept.
        assert_eq!((done.worlds, done.packs), (1, 1));
        let mut names: Vec<_> = worlds::list(&to)
            .into_iter()
            .map(|world| world.name)
            .collect();
        names.sort();
        assert_eq!(names, ["New", "Old"]);
        assert!(mojang.join("minecraftWorlds/one/level.dat").is_file());

        // Only worlds found in the source are copied.
        let mut wanted = all(&first, false);
        wanted.worlds = vec![mojang.join("world_templates").join("t")];
        assert!(bring(&wanted, &to, None).is_err());
        assert!(scan(&to.join("Users/Shared/games/com.mojang/resource_packs/nothing")).is_err());
    }

    #[test]
    fn brings_mods_from_a_levilauncher_instance() {
        let temp = tempfile::tempdir().unwrap();
        let instance = temp.path().join("Instance");
        for (name, platform) in [("LeviLamina", "client"), ("Map", "client"), ("S", "server")] {
            let dir = instance.join("mods").join(name);
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join("a.dll"), "dll").unwrap();
            std::fs::write(
                dir.join("manifest.json"),
                format!(
                    r#"{{"name":"{name}","entry":"a.dll","version":"1.0.0","type":"native","platform":"{platform}"}}"#
                ),
            )
            .unwrap();
        }
        world(
            &instance.join("Minecraft Bedrock/Users/1/games/com.mojang/minecraftWorlds/one"),
            "W",
            None,
        );
        let source = scan(&instance).unwrap();
        assert_eq!(source.launcher, "levilauncher");
        assert_eq!(source.worlds.len(), 1);

        let game = temp.path().join("game");
        let to = crate::modded::data_dir(&game);
        data::add_player(&to, "1").unwrap();
        let done = bring(&all(&source, true), &to, Some(&game)).unwrap();
        assert_eq!((done.worlds, done.mods), (1, 1));
        assert!(game.join("mods/Map/a.dll").is_file());
        // Again: the mod is there already.
        assert_eq!(
            bring(&all(&source, true), &to, Some(&game)).unwrap().mods,
            0
        );
    }

    #[test]
    fn reads_launcher_versions() {
        assert_eq!(short_version("1.26.60.05").as_deref(), Some("1.26.60"));
        assert_eq!(short_version("latest"), None);
    }

    /// Reads, but never changes, what's on this PC.
    #[test]
    #[ignore = "looks at other launchers on this PC"]
    fn lists_real_sources() {
        for source in sources() {
            println!(
                "{} ({}, {:?}): {} worlds, {} packs, mods {:?}",
                source.name,
                source.launcher,
                source.version,
                source.worlds.len(),
                source.packs,
                source.mods
            );
        }
    }
}
