//! Copies of the game another launcher unpacked on this PC. Using one saves
//! downloading the same build from Microsoft again.
//!
//! Only a folder that looks exactly like that build is used: Microsoft's own
//! exe (signed, with the right version), every folder the build came with, and
//! no programs the game doesn't have. Anything else means downloading it. The
//! other launcher's files are read and linked, never changed.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use super::{EXE, signature};
use crate::versions::catalog::PackageVersion;

/// Where Microsoft's exe is kept: in use, or put aside by LeviLamina's
/// PeEditor (`.bak`) or LeviLauncher (`.orig`) before they changed it.
const EXES: [&str; 3] = [
    EXE,
    "Minecraft.Windows.exe.bak",
    "Minecraft.Windows.exe.orig",
];
/// Added by LeviLauncher and LeviLamina, besides what our own modded versions
/// have too.
const ADDED: [&str; 3] = [EXES[1], EXES[2], "PreLoaderConfig.json"];
/// The game's own programs that come without a valid signature.
const UNSIGNED: [&str; 5] = [
    "fmod.dll",
    "MallocRedirect.dll",
    "Microsoft.Xbox.Services.C.Thunks.dll",
    "WERHandler.dll",
    "WinPixEventRuntime.dll",
];

#[derive(Debug)]
pub struct Game {
    pub root: PathBuf,
    /// Microsoft's unchanged exe.
    pub exe: PathBuf,
    /// What in the folder isn't the game.
    pub skip: Vec<String>,
}

/// The first of these folders that holds exactly this build.
pub fn find(folders: &[PathBuf], build: PackageVersion) -> Option<Game> {
    folders.iter().find_map(|root| check(root, build))
}

fn check(root: &Path, build: PackageVersion) -> Option<Game> {
    let config = std::fs::read_to_string(root.join("MicrosoftGame.Config")).ok()?;
    let dirs = layout(root)?;
    if !is_build(&config, build) || !dirs.iter().all(|dir| root.join(dir).is_dir()) {
        return None;
    }
    let skip = extras(root, &dirs, |path| signature::signer(path).is_some())?;
    let exe = EXES
        .map(|name| root.join(name))
        .into_iter()
        .find(|exe| is_microsofts(exe, build))?;
    Some(Game {
        root: root.to_path_buf(),
        exe,
        skip,
    })
}

/// Package 1.26.6005.0 holds an exe with version 1.26.60.5.
fn exe_version(build: PackageVersion) -> [u16; 4] {
    let PackageVersion(major, minor, patch, _) = build;
    [major, minor, patch / 100, patch % 100]
}

fn is_microsofts(exe: &Path, build: PackageVersion) -> bool {
    exe.is_file()
        && signature::file_version(exe) == Some(exe_version(build))
        && signature::signer(exe).as_deref() == Some("Microsoft Corporation")
}

fn attribute<'a>(text: &'a str, name: &str) -> Option<&'a str> {
    let (_, rest) = text.split_once(&format!("{name}=\""))?;
    rest.split_once('"').map(|(value, _)| value)
}

fn is_build(config: &str, build: PackageVersion) -> bool {
    let Some((_, identity)) = config.split_once("<Identity") else {
        return false;
    };
    let identity = identity.split('>').next().unwrap_or_default();
    attribute(identity, " Name") == Some("Microsoft.MinecraftUWP")
        && attribute(identity, " Version").and_then(PackageVersion::parse) == Some(build)
}

/// The folders the build came with, from the list Microsoft packs with it.
fn layout(root: &Path) -> Option<Vec<PathBuf>> {
    let text = std::fs::read_to_string(root.join("layout.xml")).ok()?;
    let mut dirs = HashSet::new();
    for group in text.split("<FileGroup").skip(1) {
        let source = attribute(group, "SourcePath")?;
        let dir: PathBuf = source
            .split(['\\', '/'])
            .filter(|part| !part.is_empty() && *part != ".")
            .collect();
        // Nothing outside the folder, whatever the file says.
        if dir
            .components()
            .any(|part| !matches!(part, std::path::Component::Normal(_)))
        {
            return None;
        }
        if dir != Path::new("") {
            dirs.insert(dir);
        }
    }
    (!dirs.is_empty()).then(|| dirs.into_iter().collect())
}

/// What at the top of the folder isn't the game's. None when there's a
/// program in it nobody here knows, so it may not be just the game.
fn extras(root: &Path, dirs: &[PathBuf], signed: impl Fn(&Path) -> bool) -> Option<Vec<String>> {
    let is = |list: &[&str], name: &str| list.iter().any(|item| item.eq_ignore_ascii_case(name));
    let mut skip = Vec::new();
    for entry in std::fs::read_dir(root).ok()? {
        let entry = entry.ok()?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let kind = entry.file_type().ok()?;
        if is(&super::ADDED, &name) {
            continue;
        }
        let extra = if is(&ADDED, &name) || name.starts_with('.') {
            true
        } else if kind.is_dir() {
            !dirs.iter().any(|dir| {
                dir.components()
                    .next()
                    .is_some_and(|top| top.as_os_str().eq_ignore_ascii_case(&name))
            })
        } else {
            let lower = name.to_ascii_lowercase();
            let program = [".dll", ".exe"].iter().any(|end| lower.ends_with(end));
            if program && !is(&UNSIGNED, &name) && !signed(&entry.path()) {
                return None;
            }
            false
        };
        if extra {
            skip.push(name);
        }
    }
    Some(skip)
}

#[cfg(test)]
mod tests {
    use super::*;

    const BUILD: PackageVersion = PackageVersion(1, 26, 6005, 0);

    fn write(path: PathBuf, text: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    #[test]
    fn reads_the_build() {
        assert_eq!(exe_version(BUILD), [1, 26, 60, 5]);
        let config = |name: &str, version: &str| {
            format!(
                "<Game configVersion=\"1\">\n<Identity Name=\"{name}\"\n  Publisher=\"CN=Microsoft\"\n  Version=\"{version}\" />"
            )
        };
        assert!(is_build(
            &config("Microsoft.MinecraftUWP", "1.26.6005.0"),
            BUILD
        ));
        assert!(!is_build(
            &config("Microsoft.MinecraftUWP", "1.26.6501.0"),
            BUILD
        ));
        assert!(!is_build(
            &config("Microsoft.MinecraftWindowsBeta", "1.26.6005.0"),
            BUILD
        ));
        assert!(!is_build("", BUILD));
    }

    #[test]
    fn tells_the_game_from_what_was_added() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        assert!(layout(root).is_none());
        write(
            root.join("layout.xml"),
            r#"<Package><FileGroup SourcePath="." Include="*.*" /><FileGroup DestinationPath=".\data\gui" SourcePath=".\data\gui" Include="*.*" /></Package>"#,
        );
        let dirs = layout(root).unwrap();
        assert_eq!(dirs, [Path::new("data").join("gui")]);

        for name in [
            "data/gui/a.json",
            "notes/mine.txt",
            ".lip/lock",
            "mods/Map/manifest.json",
            "Minecraft Bedrock/Users/1/a",
            EXE,
            "Minecraft.Windows.exe.bak",
            "PreLoader.dll",
            "fmod.dll",
            "v8.dll",
        ] {
            write(root.join(name), "x");
        }
        let signed = |path: &Path| path.ends_with("v8.dll");
        let mut skip = extras(root, &dirs, signed).unwrap();
        skip.sort();
        assert_eq!(skip, [".lip", "Minecraft.Windows.exe.bak", "notes"]);

        // Something that could change the game: not used at all.
        write(root.join("dxgi.dll"), "x");
        assert!(extras(root, &dirs, signed).is_none());
        // And nothing here is signed by Microsoft.
        assert!(check(root, BUILD).is_none());

        write(
            root.join("layout.xml"),
            r#"<FileGroup SourcePath="..\other" />"#,
        );
        assert!(layout(root).is_none());
    }

    /// By hand: `BNX_GAME` is the folder, `BNX_BUILD` the package version.
    #[test]
    #[ignore = "needs a game folder"]
    fn finds_a_real_copy() {
        let var = |name: &str| std::env::var(name).unwrap_or_else(|_| panic!("set {name}"));
        let build = PackageVersion::parse(&var("BNX_BUILD")).unwrap();
        let started = std::time::Instant::now();
        println!("{:?}", check(Path::new(&var("BNX_GAME")), build));
        println!("{:?}", started.elapsed());
    }
}
