//! What's inside a data set: worlds, screenshots and the game's content logs.
//! Everything is addressed by a name inside the set, never a full path from
//! the frontend, so nothing outside the set can be read or deleted.

use std::path::{Path, PathBuf};

use base64::Engine;
use chrono::{DateTime, Utc};
use serde::Serialize;

use super::data;
use crate::error::{Error, Result};

/// World icons over this size are skipped rather than sent to the page.
const MAX_ICON: u64 = 512 * 1024;
/// Screenshots are sent whole; anything bigger isn't one the game took.
const MAX_SCREENSHOT: u64 = 12 * 1024 * 1024;
/// How much of the end of a log is shown.
const LOG_TAIL: u64 = 512 * 1024;
/// Limits for an imported `.mcworld`, so a bad file can't fill the disk.
const MAX_WORLD_BYTES: u64 = 8 * 1024 * 1024 * 1024;
const MAX_WORLD_ENTRIES: usize = 200_000;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct World {
    /// The world's folder name, which identifies it.
    pub folder: String,
    pub name: String,
    pub path: String,
    pub size: u64,
    pub modified: Option<DateTime<Utc>>,
    /// Behavior and resource packs the world turns on.
    pub packs: usize,
    /// Their uuids, lowercase.
    pub pack_ids: Vec<String>,
    /// Packs stored inside the world folder itself, lowercase uuids.
    pub own_pack_ids: Vec<String>,
    /// JPEG as a data URL, when the world has an icon.
    pub icon: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Screenshot {
    /// Path inside the Screenshots folder, which identifies it.
    pub id: String,
    pub path: String,
    pub size: u64,
    pub taken: Option<DateTime<Utc>>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogFile {
    pub name: String,
    pub path: String,
    pub size: u64,
    pub modified: Option<DateTime<Utc>>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogText {
    pub text: String,
    /// True when only the end of a long log is shown.
    pub truncated: bool,
}

fn modified(path: &Path) -> Option<DateTime<Utc>> {
    std::fs::metadata(path)
        .and_then(|meta| meta.modified())
        .ok()
        .map(DateTime::<Utc>::from)
}

fn tree_size(path: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(path) else {
        return 0;
    };
    entries
        .filter_map(|entry| entry.ok())
        .map(|entry| match entry.file_type() {
            Ok(kind) if kind.is_dir() => tree_size(&entry.path()),
            Ok(_) => entry.metadata().map(|meta| meta.len()).unwrap_or(0),
            Err(_) => 0,
        })
        .sum()
}

fn count_entries(path: &Path) -> usize {
    std::fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
        .and_then(|value| value.as_array().map(Vec::len))
        .unwrap_or(0)
}

fn icon(world: &Path) -> Option<String> {
    let path = world.join("world_icon.jpeg");
    if std::fs::metadata(&path).ok()?.len() > MAX_ICON {
        return None;
    }
    let bytes = std::fs::read(path).ok()?;
    Some(format!(
        "data:image/jpeg;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

/// Every world in a data set, most recently played first.
pub fn list(set_root: &Path) -> Vec<World> {
    let mut worlds: Vec<World> = data::world_dirs(set_root)
        .iter()
        .filter_map(|dir| std::fs::read_dir(dir).ok())
        .flat_map(|entries| entries.filter_map(|entry| entry.ok()))
        .filter(|entry| entry.path().is_dir())
        .map(|entry| {
            let path = entry.path();
            let folder = entry.file_name().to_string_lossy().to_string();
            let name = std::fs::read_to_string(path.join("levelname.txt"))
                .ok()
                .map(|name| name.trim().to_string())
                .filter(|name| !name.is_empty())
                .unwrap_or_else(|| folder.clone());
            let level = path.join("level.dat");
            World {
                name,
                size: tree_size(&path),
                modified: modified(&level).or_else(|| modified(&path)),
                packs: count_entries(&path.join("world_behavior_packs.json"))
                    + count_entries(&path.join("world_resource_packs.json")),
                pack_ids: crate::packs::world_pack_ids(&path),
                own_pack_ids: crate::packs::embedded_pack_ids(&path),
                icon: icon(&path),
                path: super::system::plain(&path),
                folder,
            }
        })
        .collect();
    worlds.sort_by_key(|world| std::cmp::Reverse(world.modified));
    worlds
}

fn plain_name(name: &str) -> Result<&str> {
    if name.is_empty() || name.contains(['/', '\\', ':']) || name == "." || name == ".." {
        return Err(Error::Other("That isn't a name in this setup.".into()));
    }
    Ok(name)
}

/// The folder of a world in a data set, by its folder name.
pub fn find(set_root: &Path, folder: &str) -> Result<PathBuf> {
    let folder = plain_name(folder)?;
    data::world_dirs(set_root)
        .into_iter()
        .map(|dir| dir.join(folder))
        .find(|path| path.is_dir())
        .ok_or_else(|| Error::Other("That world isn't there any more.".into()))
}

pub fn delete(set_root: &Path, folder: &str) -> Result<()> {
    std::fs::remove_dir_all(find(set_root, folder)?)?;
    Ok(())
}

/// Copies one world into another data set, under a new folder name if taken.
pub fn copy(from_root: &Path, folder: &str, to_root: &Path) -> Result<PathBuf> {
    let source = find(from_root, folder)?;
    let relative = source
        .parent()
        .and_then(|dir| dir.strip_prefix(from_root).ok())
        .ok_or_else(|| Error::Other("Unexpected world path.".into()))?;
    let target_dir = to_root.join(relative);
    std::fs::create_dir_all(&target_dir)?;
    let mut target = target_dir.join(folder);
    let mut n = 2;
    while target.exists() {
        target = target_dir.join(format!("{folder}-{n}"));
        n += 1;
    }
    copy_tree(&source, &target, &[])?;
    Ok(target)
}

/// Copies a folder; `skip` names files at its top level to leave out.
fn copy_tree(from: &Path, to: &Path, skip: &[&str]) -> Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)?.filter_map(|e| e.ok()) {
        if skip.iter().any(|name| entry.file_name() == *name) {
            continue;
        }
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_tree(&entry.path(), &target, &[])?;
        } else {
            std::fs::copy(entry.path(), &target)?;
        }
    }
    Ok(())
}

/// Zips a world as a `.mcworld` file into `folder`; returns its path.
pub fn export(set_root: &Path, world_folder: &str, folder: &Path) -> Result<PathBuf> {
    use zip::write::SimpleFileOptions;
    let world = find(set_root, world_folder)?;
    let name = std::fs::read_to_string(world.join("levelname.txt"))
        .ok()
        .map(|name| name.trim().to_string())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| world_folder.to_string());
    let safe: String = name
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || matches!(c, ' ' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect();
    std::fs::create_dir_all(folder)?;
    let mut path = folder.join(format!("{safe}.mcworld"));
    let mut n = 2;
    while path.exists() {
        path = folder.join(format!("{safe} ({n}).mcworld"));
        n += 1;
    }
    let file = std::fs::File::create(&path)?;
    let mut zip = zip::ZipWriter::new(file);
    let options = SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .large_file(true);
    add_dir(&mut zip, &world, &world, options)?;
    zip.finish()?;
    Ok(path)
}

/// The worlds folder of the player who played last, where new worlds go.
fn worlds_parent(set_root: &Path) -> Result<PathBuf> {
    data::world_dirs(set_root)
        .into_iter()
        .max_by_key(|dir| {
            std::fs::read_dir(dir)
                .into_iter()
                .flatten()
                .filter_map(|entry| entry.ok())
                .filter_map(|entry| modified(&entry.path()))
                .max()
        })
        .ok_or_else(|| {
            Error::Other(
                "Open this version of Minecraft once first, so it has a worlds folder.".into(),
            )
        })
}

/// A folder name nobody uses yet inside `parent`, like the game's own.
fn new_folder(parent: &Path) -> String {
    let stamp = Utc::now().timestamp_nanos_opt().unwrap_or_default() as u64;
    let mut folder = format!("{:012x}", stamp & 0xffff_ffff_ffff);
    while parent.join(&folder).exists() || parent.join(format!(".{folder}.importing")).exists() {
        folder.push('0');
    }
    folder
}

/// Unpacks a `.mcworld` into the worlds folder of the player who played
/// last; returns the new world's folder name.
pub fn import(set_root: &Path, mcworld: &Path) -> Result<String> {
    unpack(mcworld, &worlds_parent(set_root)?)
}

/// Unpacks a world or world template archive into a new folder in `parent`.
fn unpack(file: &Path, parent: &Path) -> Result<String> {
    use std::io::Read;
    let mut archive = zip::ZipArchive::new(std::fs::File::open(file)?)?;
    if archive.len() > MAX_WORLD_ENTRIES {
        return Err(Error::TooLarge);
    }
    let mut names = Vec::with_capacity(archive.len());
    for index in 0..archive.len() {
        let entry = archive.by_index(index)?;
        names.push(entry.enclosed_name().filter(|_| !entry.is_symlink()));
    }
    // The world's root holds level.dat; some tools zip the folder itself.
    let root = names
        .iter()
        .flatten()
        .filter(|path| path.file_name().is_some_and(|name| name == "level.dat"))
        .min_by_key(|path| path.components().count())
        .and_then(|path| path.parent().map(Path::to_path_buf))
        .ok_or_else(|| Error::InvalidArchive("it has no level.dat, so it isn't a world".into()))?;

    let folder = new_folder(parent);
    let staging = parent.join(format!(".{folder}.importing"));
    let result = (|| -> Result<()> {
        std::fs::create_dir_all(&staging)?;
        let mut written = 0u64;
        for (index, name) in names.iter().enumerate() {
            let Some(relative) = name.as_ref().and_then(|name| name.strip_prefix(&root).ok())
            else {
                continue;
            };
            if relative.as_os_str().is_empty() {
                continue;
            }
            let mut entry = archive.by_index(index)?;
            let target = staging.join(relative);
            if entry.is_dir() {
                std::fs::create_dir_all(&target)?;
                continue;
            }
            if let Some(dir) = target.parent() {
                std::fs::create_dir_all(dir)?;
            }
            let mut out = std::fs::File::create(&target)?;
            let remaining = MAX_WORLD_BYTES.saturating_sub(written);
            written += std::io::copy(&mut (&mut entry).take(remaining + 1), &mut out)?;
            if written > MAX_WORLD_BYTES {
                return Err(Error::TooLarge);
            }
        }
        std::fs::rename(&staging, parent.join(&folder))?;
        Ok(())
    })();
    if result.is_err() {
        let _ = std::fs::remove_dir_all(&staging);
    }
    result.map(|()| folder)
}

/// A world template: the game offers it under Create New, and each new
/// world made from it starts as a copy.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Template {
    pub folder: String,
    pub name: String,
    pub description: String,
    pub size: u64,
    /// JPEG as a data URL, when the template has an icon.
    pub icon: Option<String>,
    /// Packs stored inside the template.
    pub packs: usize,
}

fn templates_dir(set_root: &Path) -> PathBuf {
    data::shared_com_mojang(set_root).join("world_templates")
}

/// `pack.name`-style names are looked up in the template's English texts.
fn localized(dir: &Path, text: &str) -> String {
    let text = text.trim();
    if text.is_empty() || text.contains(' ') || !text.contains('.') {
        return text.to_string();
    }
    std::fs::read_to_string(dir.join("texts").join("en_US.lang"))
        .ok()
        .and_then(|lang| {
            lang.lines().find_map(|line| {
                let (key, value) = line.split_once('=')?;
                (key.trim() == text)
                    .then(|| value.split('#').next().unwrap_or("").trim().to_string())
            })
        })
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| text.to_string())
}

fn plain_text(text: &str) -> String {
    let mut clean = String::with_capacity(text.len());
    let mut chars = text.chars();
    while let Some(c) = chars.next() {
        if c == '§' {
            chars.next();
        } else {
            clean.push(c);
        }
    }
    clean.trim().to_string()
}

/// The world templates in a data set.
pub fn templates(set_root: &Path) -> Vec<Template> {
    let Ok(entries) = std::fs::read_dir(templates_dir(set_root)) else {
        return Vec::new();
    };
    let mut list: Vec<Template> = entries
        .filter_map(|entry| entry.ok())
        .filter(|entry| {
            !entry.file_name().to_string_lossy().starts_with('.')
                && entry.path().join("level.dat").is_file()
        })
        .map(|entry| {
            let path = entry.path();
            let folder = entry.file_name().to_string_lossy().to_string();
            let manifest = crate::packs::read_manifest(&path);
            let level_name = std::fs::read_to_string(path.join("levelname.txt"))
                .ok()
                .map(|name| name.trim().to_string())
                .filter(|name| !name.is_empty());
            let name = manifest
                .as_ref()
                .map(|manifest| plain_text(&localized(&path, &manifest.header.name)))
                .filter(|name| !name.is_empty())
                .or(level_name)
                .unwrap_or_else(|| folder.clone());
            Template {
                description: manifest
                    .as_ref()
                    .map(|manifest| plain_text(&localized(&path, &manifest.header.description)))
                    .unwrap_or_default(),
                size: tree_size(&path),
                icon: icon(&path),
                packs: crate::packs::embedded_pack_ids(&path).len(),
                name,
                folder,
            }
        })
        .collect();
    list.sort_by_key(|template| template.name.to_lowercase());
    list
}

fn find_template(set_root: &Path, folder: &str) -> Result<PathBuf> {
    let path = templates_dir(set_root).join(plain_name(folder)?);
    if !path.join("level.dat").is_file() {
        return Err(Error::Other("That template isn't there any more.".into()));
    }
    Ok(path)
}

/// Adds a `.mctemplate` to the game's world templates; returns its folder.
pub fn import_template(set_root: &Path, file: &Path) -> Result<String> {
    let parent = templates_dir(set_root);
    std::fs::create_dir_all(&parent)?;
    unpack(file, &parent)
}

/// Makes a new world from a template, as the game does; returns its folder.
pub fn world_from_template(set_root: &Path, folder: &str) -> Result<String> {
    let template = find_template(set_root, folder)?;
    let parent = worlds_parent(set_root)?;
    let folder = new_folder(&parent);
    let staging = parent.join(format!(".{folder}.importing"));
    let result = copy_tree(&template, &staging, &["manifest.json"])
        .and_then(|()| Ok(std::fs::rename(&staging, parent.join(&folder))?));
    if result.is_err() {
        let _ = std::fs::remove_dir_all(&staging);
    }
    result.map(|()| folder)
}

pub fn delete_template(set_root: &Path, folder: &str) -> Result<()> {
    std::fs::remove_dir_all(find_template(set_root, folder)?)?;
    Ok(())
}

fn add_dir(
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
            add_dir(zip, &entry_path, base, options)?;
        } else {
            zip.start_file(name, options)?;
            let mut source = std::fs::File::open(&entry_path)?;
            std::io::copy(&mut source, zip)?;
        }
    }
    Ok(())
}

fn screenshot_dirs(set_root: &Path) -> Vec<PathBuf> {
    let Ok(users) = std::fs::read_dir(set_root.join("Users")) else {
        return Vec::new();
    };
    users
        .filter_map(|entry| entry.ok())
        .filter(|entry| entry.file_name() != "Shared")
        .map(|entry| {
            entry
                .path()
                .join("games")
                .join("com.mojang")
                .join("Screenshots")
        })
        .filter(|path| path.is_dir())
        .collect()
}

fn is_image(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| matches!(ext.to_ascii_lowercase().as_str(), "jpeg" | "jpg" | "png"))
}

fn collect_images(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.filter_map(|e| e.ok()) {
        let path = entry.path();
        if path.is_dir() && depth < 3 {
            collect_images(&path, depth + 1, out);
        } else if is_image(&path) {
            out.push(path);
        }
    }
}

/// Screenshots the game took in this data set, newest first.
pub fn screenshots(set_root: &Path) -> Vec<Screenshot> {
    let mut shots = Vec::new();
    for dir in screenshot_dirs(set_root) {
        let mut images = Vec::new();
        collect_images(&dir, 0, &mut images);
        for path in images {
            let Ok(relative) = path.strip_prefix(set_root) else {
                continue;
            };
            shots.push(Screenshot {
                id: relative.to_string_lossy().replace('\\', "/"),
                size: std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0),
                taken: modified(&path),
                path: super::system::plain(&path),
            });
        }
    }
    shots.sort_by_key(|shot| std::cmp::Reverse(shot.taken));
    shots
}

/// A screenshot as a data URL, if `id` names one inside this data set.
pub fn screenshot(set_root: &Path, id: &str) -> Result<String> {
    let not_found = || Error::Other("That screenshot isn't there any more.".into());
    if id
        .split('/')
        .any(|part| part.is_empty() || part == "." || part == "..")
    {
        return Err(not_found());
    }
    let path = set_root.join(id);
    let inside = screenshot_dirs(set_root)
        .iter()
        .any(|dir| path.starts_with(dir));
    if !inside || !is_image(&path) || !path.is_file() {
        return Err(not_found());
    }
    if std::fs::metadata(&path)?.len() > MAX_SCREENSHOT {
        return Err(Error::Other("That image is too large to show.".into()));
    }
    let mime = if path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("png"))
    {
        "image/png"
    } else {
        "image/jpeg"
    };
    Ok(format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(std::fs::read(path)?)
    ))
}

/// Content logs, newest first. The game writes them when "Content Log File"
/// is on in its Creator settings.
pub fn logs(set_root: &Path) -> Vec<LogFile> {
    let Ok(entries) = std::fs::read_dir(set_root.join("logs")) else {
        return Vec::new();
    };
    let mut logs: Vec<LogFile> = entries
        .filter_map(|entry| entry.ok())
        .filter(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            name.starts_with("ContentLog") && name.ends_with(".txt")
        })
        .map(|entry| {
            let path = entry.path();
            LogFile {
                name: entry.file_name().to_string_lossy().to_string(),
                size: entry.metadata().map(|m| m.len()).unwrap_or(0),
                modified: modified(&path),
                path: super::system::plain(&path),
            }
        })
        .collect();
    logs.sort_by(|a, b| b.modified.cmp(&a.modified).then(b.name.cmp(&a.name)));
    logs
}

/// The mod loader's own logs and crash reports in a modded version, newest
/// first. Their names start with `mods/`, so they can't be mixed up with
/// the content logs.
pub fn mod_logs(folder: &Path) -> Vec<LogFile> {
    let mut logs = Vec::new();
    let mut dirs = vec![(folder.join("logs"), MOD_LOGS.to_string())];
    while let Some((dir, prefix)) = dirs.pop() {
        for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let path = entry.path();
            let name = format!("{prefix}{}", entry.file_name().to_string_lossy());
            let Ok(meta) = entry.metadata() else { continue };
            if meta.is_dir() {
                if dirs.len() < 20 {
                    dirs.push((path, format!("{name}/")));
                }
            } else if is_text_log(&name) {
                logs.push(LogFile {
                    size: meta.len(),
                    modified: modified(&path),
                    path: super::system::plain(&path),
                    name,
                });
            }
        }
    }
    logs.sort_by(|a, b| b.modified.cmp(&a.modified).then(b.name.cmp(&a.name)));
    logs.truncate(50);
    logs
}

const MOD_LOGS: &str = "mods/";

fn is_text_log(name: &str) -> bool {
    let name = name.to_lowercase();
    name.ends_with(".log") || name.ends_with(".txt")
}

/// The end of a log from `mod_logs`.
pub fn read_mod_log(folder: &Path, name: &str) -> Result<LogText> {
    let not_a_log = || Error::Other("That isn't a log.".into());
    let name = name.strip_prefix(MOD_LOGS).ok_or_else(not_a_log)?;
    if !is_text_log(name) {
        return Err(not_a_log());
    }
    let mut path = folder.join("logs");
    for part in name.split('/') {
        path.push(plain_name(part)?);
    }
    log_tail(&path)
}

/// The end of a content log.
pub fn read_log(set_root: &Path, name: &str) -> Result<LogText> {
    let name = plain_name(name)?;
    if !name.starts_with("ContentLog") || !name.ends_with(".txt") {
        return Err(Error::Other("That isn't a content log.".into()));
    }
    log_tail(&set_root.join("logs").join(name))
}

fn log_tail(path: &Path) -> Result<LogText> {
    use std::io::{Read, Seek, SeekFrom};
    let mut file = std::fs::File::open(path)?;
    let size = file.metadata()?.len();
    let truncated = size > LOG_TAIL;
    if truncated {
        file.seek(SeekFrom::Start(size - LOG_TAIL))?;
    }
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes)?;
    let mut text = String::from_utf8_lossy(&bytes).to_string();
    if truncated && let Some(start) = text.find('\n') {
        text = text[start + 1..].to_string();
    }
    Ok(LogText { text, truncated })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn world(root: &Path, folder: &str, name: &str) -> PathBuf {
        let path = root
            .join("Users/123/games/com.mojang/minecraftWorlds")
            .join(folder);
        std::fs::create_dir_all(path.join("db")).unwrap();
        std::fs::write(path.join("levelname.txt"), name).unwrap();
        std::fs::write(
            path.join("world_behavior_packs.json"),
            r#"[{"pack_id":"a"}]"#,
        )
        .unwrap();
        path
    }

    #[test]
    fn lists_copies_and_deletes_worlds() {
        let temp = tempfile::tempdir().unwrap();
        let a = temp.path().join("a");
        let b = temp.path().join("b");
        world(&a, "w1", "Castle");
        world(&b, "w1", "Other");

        let list = list(&a);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].name, "Castle");
        assert_eq!(list[0].packs, 1);

        copy(&a, "w1", &b).unwrap();
        let names: Vec<_> = super::list(&b).into_iter().map(|w| w.folder).collect();
        assert!(names.contains(&"w1-2".to_string()));

        assert!(find(&a, "../b").is_err());
        assert!(delete(&a, "..").is_err());
        delete(&a, "w1").unwrap();
        assert!(super::list(&a).is_empty());
    }

    fn pack(com_mojang: &Path, folder: &str, uuid: &str, version: &str) {
        let dir = com_mojang.join("behavior_packs").join(folder);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("manifest.json"),
            format!(
                r#"{{"format_version":2,"header":{{"name":"P","uuid":"{uuid}","version":[{version}]}},"modules":[{{"type":"data","uuid":"m","version":[1,0,0]}}]}}"#
            ),
        )
        .unwrap();
    }

    #[test]
    fn copying_a_world_brings_the_packs_it_uses() {
        let temp = tempfile::tempdir().unwrap();
        let a = temp.path().join("a");
        let b = temp.path().join("b");
        let w = world(&a, "w1", "Castle");
        std::fs::write(
            w.join("world_behavior_packs.json"),
            r#"[{"pack_id":"a"},{"pack_id":"b"},{"pack_id":"c"}]"#,
        )
        .unwrap();
        pack(&data::shared_com_mojang(&a), "pa", "a", "1,0,0");
        pack(&data::shared_com_mojang(&a), "pb", "b", "1,0,0");
        // b is already in the target at another version; c isn't installed.
        pack(&data::shared_com_mojang(&b), "pb", "b", "2,0,0");
        std::fs::create_dir_all(b.join("Users/123/games/com.mojang/minecraftWorlds")).unwrap();

        let copied = copy(&a, "w1", &b).unwrap();
        let brought = crate::packs::copy_used_packs(
            &data::shared_com_mojang(&a),
            &[copied],
            &data::shared_com_mojang(&b),
        )
        .unwrap();
        assert_eq!(brought, 1);
        assert!(
            data::shared_com_mojang(&b)
                .join("behavior_packs/pa/manifest.json")
                .is_file()
        );
        assert!(
            !data::shared_com_mojang(&b)
                .join("behavior_packs/pb-2")
                .exists()
        );
    }

    #[test]
    fn adds_templates_and_makes_worlds_from_them() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("set");
        world(&root, "w1", "Castle");
        let file = temp.path().join("Sky.mctemplate");
        {
            let options = zip::write::SimpleFileOptions::default();
            let mut zip = zip::ZipWriter::new(std::fs::File::create(&file).unwrap());
            zip.start_file("manifest.json", options).unwrap();
            zip.write_all(br#"{"format_version":2,"header":{"name":"pack.name","description":"\u00a7aIslands","uuid":"t","version":[1,0,0]},"modules":[{"type":"world_template","uuid":"m","version":[1,0,0]}]}"#).unwrap();
            zip.start_file("texts/en_US.lang", options).unwrap();
            zip.write_all(b"pack.name=Sky Islands\n").unwrap();
            zip.start_file("level.dat", options).unwrap();
            zip.write_all(&[1, 2, 3]).unwrap();
            zip.start_file("levelname.txt", options).unwrap();
            zip.write_all(b"Sky").unwrap();
            zip.finish().unwrap();
        }

        let folder = import_template(&root, &file).unwrap();
        let list = templates(&root);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].name, "Sky Islands");
        assert_eq!(list[0].description, "Islands");

        let made = world_from_template(&root, &folder).unwrap();
        let world = find(&root, &made).unwrap();
        assert!(world.join("level.dat").is_file());
        assert!(!world.join("manifest.json").exists());
        assert_eq!(super::list(&root).len(), 2);

        assert!(delete_template(&root, "..").is_err());
        delete_template(&root, &folder).unwrap();
        assert!(templates(&root).is_empty());
    }

    #[test]
    fn exports_a_world_as_mcworld() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("set");
        world(&root, "w1", "My: World");
        let path = export(&root, "w1", &temp.path().join("out")).unwrap();
        assert_eq!(path.file_name().unwrap(), "My_ World.mcworld");
        let archive = zip::ZipArchive::new(std::fs::File::open(path).unwrap()).unwrap();
        assert!(
            archive
                .file_names()
                .any(|name| name.is_ok_and(|name| name == "levelname.txt"))
        );
    }

    #[test]
    fn imports_an_exported_world_as_a_new_one() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("set");
        let original = world(&root, "w1", "Castle");
        std::fs::write(original.join("level.dat"), [1, 2, 3]).unwrap();
        let file = export(&root, "w1", &temp.path().join("out")).unwrap();

        let folder = import(&root, &file).unwrap();
        assert_ne!(folder, "w1");
        let list = list(&root);
        assert_eq!(list.len(), 2);
        assert!(list.iter().all(|world| world.name == "Castle"));
        assert_eq!(list[0].pack_ids, ["a"]);

        let not_a_world = temp.path().join("x.mcworld");
        {
            let mut zip = zip::ZipWriter::new(std::fs::File::create(&not_a_world).unwrap());
            zip.start_file("hello.txt", zip::write::SimpleFileOptions::default())
                .unwrap();
            zip.finish().unwrap();
        }
        assert!(import(&root, &not_a_world).is_err());
        assert_eq!(super::list(&root).len(), 2);
    }

    #[test]
    fn reads_only_screenshots_and_logs_inside_the_set() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("set");
        let shots = root.join("Users/123/games/com.mojang/Screenshots/123");
        std::fs::create_dir_all(&shots).unwrap();
        std::fs::write(shots.join("a.jpeg"), [0xff, 0xd8]).unwrap();
        std::fs::write(shots.join("a.json"), "{}").unwrap();
        std::fs::write(temp.path().join("secret.jpeg"), [1]).unwrap();

        let list = screenshots(&root);
        assert_eq!(list.len(), 1);
        assert!(
            screenshot(&root, &list[0].id)
                .unwrap()
                .starts_with("data:image/jpeg")
        );
        assert!(screenshot(&root, "../secret.jpeg").is_err());
        assert!(
            screenshot(
                &root,
                "Users/123/games/com.mojang/Screenshots/../../../../../secret.jpeg"
            )
            .is_err()
        );

        std::fs::create_dir_all(root.join("logs")).unwrap();
        std::fs::write(root.join("logs/ContentLog_1.txt"), "line one\nline two\n").unwrap();
        std::fs::write(root.join("logs/other.txt"), "no").unwrap();
        assert_eq!(logs(&root).len(), 1);
        assert_eq!(
            read_log(&root, "ContentLog_1.txt").unwrap().text,
            "line one\nline two\n"
        );
        assert!(read_log(&root, "other.txt").is_err());

        std::fs::create_dir_all(root.join("logs/crash")).unwrap();
        std::fs::write(root.join("logs/latest.log"), "Loading mods").unwrap();
        std::fs::write(root.join("logs/crash/trace.log"), "stack").unwrap();
        let names: Vec<_> = mod_logs(&root).into_iter().map(|log| log.name).collect();
        assert!(names.contains(&"mods/latest.log".to_string()));
        assert!(names.contains(&"mods/crash/trace.log".to_string()));
        assert_eq!(
            read_mod_log(&root, "mods/crash/trace.log").unwrap().text,
            "stack"
        );
        assert!(read_mod_log(&root, "mods/../logs/latest.log").is_err());
        assert!(read_mod_log(&root, "latest.log").is_err());
        assert!(read_log(&root, "../ContentLog_1.txt").is_err());
    }
}
