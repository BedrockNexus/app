//! Modded versions: a game folder of its own with LeviLamina and mods in it.
//!
//! Microsoft's files are hard links to a vanilla version of the same build
//! when there is one, or to another launcher's copy of it (see `foreign`), so a modded version adds little to the disk. The exe is
//! always a copy, because loading mods means changing it; Microsoft's own one
//! stays beside it for repairs.
//!
//! The folder loader (`LeviLauncher.dll`, GPL-3.0, built from LiteLDev's
//! source; see resources/loader) makes the game keep its worlds and settings
//! inside this folder, so they never mix with the vanilla ones. LeviLamina's
//! PreLoader loads the mods. The rest of the app treats a modded version like
//! any other: see `versions`.

pub mod foreign;
pub mod levi;
pub mod mods;
pub mod pe;
pub mod signature;

use std::path::{Path, PathBuf};

use crate::error::{Error, Result};
use crate::versions::catalog::PackageVersion;

pub const EXE: &str = "Minecraft.Windows.exe";
/// Microsoft's exe, untouched. Not named like the game's, so it's never
/// mistaken for a running one.
const CLEAN_EXE: &str = "vanilla.exe.original";
pub const FOLDER_LOADER: &str = "LeviLauncher.dll";
const FOLDER_LOADER_SYMBOL: &str = "LeviLauncherEntry";
/// Files this small are copied, so a mod editing one can't reach the vanilla
/// version through a link. That covers every settings and text file.
const COPY_BELOW: u64 = 64 * 1024;
/// What isn't the game in a modded folder, so never carried to another one.
/// Everything LeviLamina adds is put back by installing it.
const ADDED: [&str; 12] = [
    EXE,
    CLEAN_EXE,
    FOLDER_LOADER,
    "version.json",
    "Minecraft Bedrock",
    "mods",
    "mods-off",
    "logs",
    "bedrocknexus-mods.json",
    "PreLoader.dll",
    "PeEditor.exe",
    "bedrock_runtime_data",
];

/// Where a modded version keeps its worlds, packs and options.
pub fn data_dir(root: &Path) -> PathBuf {
    root.join("Minecraft Bedrock")
}

/// Whether the game itself is in this folder, unchanged or kept beside.
pub fn has_game(root: &Path) -> bool {
    root.join(CLEAN_EXE).is_file()
}

/// Makes a game folder at `to` out of the one at `from`, linking what it can.
/// `from` may be a modded version; only the game is taken from it. Returns
/// how many bytes are links, so take no room.
pub fn link_game(from: &Path, to: &Path) -> Result<u64> {
    let exe = [CLEAN_EXE, EXE]
        .map(|name| from.join(name))
        .into_iter()
        .find(|path| path.is_file())
        .ok_or_else(|| Error::Other("That version's files are missing.".into()))?;
    link_files(from, &exe, to, &[])
}

/// The same from another launcher's copy.
pub fn link_foreign(game: &foreign::Game, to: &Path) -> Result<u64> {
    link_files(&game.root, &game.exe, to, &game.skip)
}

fn link_files(from: &Path, exe: &Path, to: &Path, extra: &[String]) -> Result<u64> {
    fn walk(from: &Path, to: &Path, skip: &[&str]) -> Result<u64> {
        std::fs::create_dir_all(to)?;
        let mut linked = 0;
        for entry in std::fs::read_dir(from)? {
            let entry = entry?;
            let kind = entry.file_type()?;
            let (path, target) = (entry.path(), to.join(entry.file_name()));
            let name = entry.file_name().to_string_lossy().into_owned();
            if skip.iter().any(|skip| skip.eq_ignore_ascii_case(&name)) {
                continue;
            }
            if kind.is_dir() {
                linked += walk(&path, &target, &[])?;
            } else if kind.is_file() {
                let size = entry.metadata()?.len();
                // A link only works on the same drive; a copy always does.
                if size >= COPY_BELOW && std::fs::hard_link(&path, &target).is_ok() {
                    linked += size;
                } else {
                    std::fs::copy(&path, &target)?;
                }
            }
        }
        Ok(linked)
    }
    let mut skip = ADDED.to_vec();
    skip.extend(extra.iter().map(String::as_str));
    let mut linked = walk(from, to, &skip)?;
    let clean = to.join(CLEAN_EXE);
    if std::fs::hard_link(exe, &clean).is_ok() {
        linked += std::fs::metadata(&clean)?.len();
    } else {
        std::fs::copy(exe, &clean)?;
    }
    Ok(linked)
}

/// Hands worlds, options and mods over to a newer folder of the same version.
pub fn move_contents(from: &Path, to: &Path) -> Result<()> {
    let (old, new) = (data_dir(from), data_dir(to));
    // Made empty by the folder loader; this fails if something is in it.
    if new.exists() {
        std::fs::remove_dir(&new)?;
    }
    if old.exists() {
        std::fs::rename(&old, &new).map_err(|error| {
            Error::Other(format!(
                "Couldn't move its worlds ({error}). Close anything using its folder, then try again."
            ))
        })?;
    }
    if let Err(error) = mods::move_all(from, to) {
        // Both halves stay together, in the folder that still works.
        let _ = mods::move_all(to, from);
        let _ = std::fs::rename(&new, &old);
        return Err(error);
    }
    Ok(())
}

pub fn missing_loader() -> Error {
    Error::Other(
        "This build of BedrockNexus came without its mod loader. Reinstall the app.".into(),
    )
}

/// Puts Microsoft's exe back, ready for LeviLamina to be added again.
pub fn reset_exe(root: &Path) -> Result<()> {
    let (exe, clean) = (root.join(EXE), root.join(CLEAN_EXE));
    if !clean.is_file() {
        // Unpacked straight into this folder: what's there is Microsoft's.
        std::fs::rename(&exe, &clean)?;
    }
    let temp = root.join("game.bnxtmp");
    std::fs::copy(&clean, &temp)?;
    std::fs::rename(temp, exe)?;
    Ok(())
}

/// What the folder loader reads to know this folder keeps its own data.
fn loader_settings(build: PackageVersion) -> String {
    let PackageVersion(major, minor, patch, _) = build;
    serde_json::json!({
        "name": "BedrockNexus",
        "gameVersion": format!("{major}.{minor}.{}.{}", patch / 100, patch % 100),
        "type": "release",
        "packageType": "gdk",
        "enableIsolation": true,
        "enableConsole": false,
    })
    .to_string()
}

/// Adds the folder loader to a game folder. Safe to run again.
pub fn add_folder_loader(root: &Path, build: PackageVersion, dll: &Path) -> Result<()> {
    if !dll.is_file() {
        return Err(missing_loader());
    }
    std::fs::write(root.join("version.json"), loader_settings(build))?;
    std::fs::copy(dll, root.join(FOLDER_LOADER))?;
    std::fs::create_dir_all(data_dir(root))?;
    pe::add_import(&root.join(EXE), FOLDER_LOADER, FOLDER_LOADER_SYMBOL)?;
    Ok(())
}

/// Whether the exe still loads both parts; an antivirus or a file check may
/// have put the original back.
pub fn is_patched(root: &Path) -> bool {
    pe::imported_dlls(&root.join(EXE)).is_ok_and(|dlls| {
        let has = |name: &str| {
            dlls.iter().any(|dll| dll.eq_ignore_ascii_case(name)) && root.join(name).is_file()
        };
        has(FOLDER_LOADER) && has("PreLoader.dll")
    }) && root.join("mods").join(mods::LOADER).is_dir()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn links_big_files_and_copies_the_rest() {
        let dir = tempfile::tempdir().unwrap();
        let (from, to) = (dir.path().join("vanilla"), dir.path().join("modded"));
        std::fs::create_dir_all(from.join("data")).unwrap();
        std::fs::write(from.join(EXE), vec![1u8; 100_000]).unwrap();
        std::fs::write(from.join("data/big.bin"), vec![2u8; 100_000]).unwrap();
        std::fs::write(from.join("data/small.json"), "{}").unwrap();
        link_game(&from, &to).unwrap();
        reset_exe(&to).unwrap();

        // Changing the modded exe or a small file leaves vanilla alone.
        std::fs::write(to.join(EXE), "patched").unwrap();
        std::fs::write(to.join("data/small.json"), "changed").unwrap();
        assert_eq!(std::fs::read(from.join(EXE)).unwrap().len(), 100_000);
        assert_eq!(
            std::fs::read_to_string(from.join("data/small.json")).unwrap(),
            "{}"
        );
        // And the exe can be put back.
        reset_exe(&to).unwrap();
        assert_eq!(std::fs::read(to.join(EXE)).unwrap().len(), 100_000);

        // Another modded version can be made from this one: the game comes
        // along, its worlds, mods and loader don't.
        std::fs::create_dir_all(data_dir(&to).join("Users/1")).unwrap();
        std::fs::create_dir_all(to.join("mods/Map")).unwrap();
        std::fs::write(to.join(EXE), "patched again").unwrap();
        std::fs::write(to.join(FOLDER_LOADER), vec![3u8; 100_000]).unwrap();
        let second = dir.path().join("second");
        assert_eq!(link_game(&to, &second).unwrap(), 200_000);
        reset_exe(&second).unwrap();
        assert_eq!(std::fs::read(second.join(EXE)).unwrap().len(), 100_000);
        assert!(!data_dir(&second).exists() && !second.join("mods").exists());
        assert!(!second.join(FOLDER_LOADER).exists());

        // Updating moves worlds and mods to the new folder.
        std::fs::create_dir_all(data_dir(&second)).unwrap();
        move_contents(&to, &second).unwrap();
        assert!(data_dir(&second).join("Users/1").is_dir());
        assert!(second.join("mods/Map").is_dir());
        assert!(!to.join("mods/Map").exists());

        // Removing the modded version keeps the linked files.
        std::fs::remove_dir_all(&to).unwrap();
        assert_eq!(
            std::fs::read(from.join("data/big.bin")).unwrap().len(),
            100_000
        );
    }

    /// The by-hand test: makes a real modded version and leaves it to start.
    /// `BNX_VANILLA`, `BNX_TARGET`, `BNX_LOADER` (the DLL) and `BNX_LEVI`
    /// (a LeviLamina version) say what to use.
    #[tokio::test]
    #[ignore = "needs a game folder and the internet"]
    async fn makes_a_real_modded_version() {
        let var = |name: &str| std::env::var(name).unwrap_or_else(|_| panic!("set {name}"));
        let (from, to) = (
            PathBuf::from(var("BNX_VANILLA")),
            PathBuf::from(var("BNX_TARGET")),
        );
        let version = var("BNX_LEVI");
        let release = levi::release(&version).await.unwrap();
        println!("{release:?}");
        assert!(from.to_string_lossy().ends_with(&release.package_version));
        let build = PackageVersion::parse(&release.package_version).unwrap();
        link_game(&from, &to).unwrap();
        reset_exe(&to).unwrap();
        levi::install(&to, &version, &to.join(".work"), |step| println!("{step}"))
            .await
            .unwrap();
        add_folder_loader(&to, build, Path::new(&var("BNX_LOADER"))).unwrap();
        println!("{:?}", pe::imported_dlls(&to.join(EXE)).unwrap());
        assert!(is_patched(&to));
    }
}
