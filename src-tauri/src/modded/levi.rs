//! LeviLamina, the mod loader: which releases there are, the exact game build
//! each needs, and installing one with what it depends on.
//!
//! Everything comes straight from LiteLDev's own GitHub releases; BedrockNexus
//! never hosts a copy. Each package says in `lip.toml` (older ones in
//! `tooth.json`) what to download and where it goes. Only LiteLDev's packages
//! are followed, and the one command they ask for is the known PeEditor step.

use std::collections::{BTreeMap, VecDeque};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;

use crate::error::{Error, Result};
use crate::versions::catalog::{Edition, PackageVersion};

const OWNER: &str = "github.com/LiteLDev/";
const LOADER: &str = "github.com/LiteLDev/LeviLamina";
const EDITOR: &str = "PeEditor.exe";
const CACHE_FOR: Duration = Duration::from_secs(30 * 60);
/// One choice per game version, newest first.
const CHOICES: usize = 4;
const MAX_PACKAGES: usize = 24;
const MAX_DOWNLOAD: u64 = 512 * 1024 * 1024;
const MAX_FILE: u64 = 1024 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LoaderRelease {
    /// LeviLamina's own version, such as 26.60.14.
    pub version: String,
    /// What players call the game version: 1.26.60.
    pub game_version: String,
    /// The exact build it needs, as Windows numbers it: 1.26.6005.0.
    pub package_version: String,
}

#[derive(Default)]
pub struct LoaderCache(Mutex<Option<(Instant, Vec<LoaderRelease>)>>);

fn client() -> Result<reqwest::Client> {
    Ok(reqwest::Client::builder()
        .user_agent(concat!("BedrockNexus-App/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(15))
        .build()?)
}

async fn text(url: &str) -> Result<Option<String>> {
    let response = client()?
        .get(url)
        .timeout(Duration::from_secs(30))
        .send()
        .await?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if response.status() == reqwest::StatusCode::FORBIDDEN
        || response.status() == reqwest::StatusCode::TOO_MANY_REQUESTS
    {
        return Err(Error::Other(
            "GitHub is limiting requests from this connection. Try again in an hour.".into(),
        ));
    }
    Ok(Some(response.error_for_status()?.text().await?))
}

fn unreadable(id: &str) -> Error {
    Error::Other(format!(
        "{} changed in a way this version of BedrockNexus can't install. Check for an app update.",
        id.rsplit('/').next().unwrap_or(id)
    ))
}

/// `26.60.14` as numbers, for sorting. Pre-releases don't count.
pub fn numbers(version: &str) -> Option<Vec<u32>> {
    version.split('.').map(|part| part.parse().ok()).collect()
}

// --- Packages -----------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
struct Placement {
    from: String,
    to: String,
    folder: bool,
}

#[derive(Debug, Clone, PartialEq)]
struct Asset {
    url: String,
    /// GitHub puts a repository's source in one top folder.
    strip_top: bool,
    places: Vec<Placement>,
}

#[derive(Debug, Clone, Default, PartialEq)]
struct Package {
    needs: BTreeMap<String, String>,
    assets: Vec<Asset>,
    after: Vec<String>,
}

fn strings(value: Option<&Value>) -> Vec<String> {
    value
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::to_string)
        .collect()
}

/// The part of a package for the game, from either manifest format.
fn variants<'a>(manifest: &'a Value, label: &str) -> Vec<&'a Value> {
    let ours = |item: &&Value| {
        let is = |name: &str, wanted: &str| {
            item.get(name)
                .and_then(Value::as_str)
                .is_none_or(|value| value == wanted)
        };
        is("platform", "win-x64") && is("side", "client")
    };
    match manifest.get("variants") {
        // lip.toml: variants."" = [{ side, platform, … }]
        Some(Value::Object(named)) => named
            .get("")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter(ours)
            .collect(),
        // tooth.json: variants = [{ label, platform, … }]
        Some(Value::Array(list)) => {
            let labelled = |wanted: &str| {
                list.iter()
                    .filter(ours)
                    .filter(|item| {
                        item.get("label").and_then(Value::as_str).unwrap_or("") == wanted
                    })
                    .collect::<Vec<_>>()
            };
            let found = labelled(label);
            if found.is_empty() {
                labelled("")
            } else {
                found
            }
        }
        _ => Vec::new(),
    }
}

fn parse_package(manifest: &Value, id: &str, version: &str, label: &str) -> Result<Package> {
    let mut package = Package::default();
    let fill = |text: &str| {
        text.replace("{{id}}", id)
            .replace("{{tooth}}", id)
            .replace("{{version}}", version)
    };
    for variant in variants(manifest, label) {
        let needs = variant.get("deps").or_else(|| variant.get("dependencies"));
        for (key, wanted) in needs.and_then(Value::as_object).into_iter().flatten() {
            let wanted = wanted.as_str().ok_or_else(|| unreadable(id))?;
            package.needs.insert(key.clone(), wanted.to_string());
        }
        let hooks = variant.get("hooks").or_else(|| variant.get("scripts"));
        package
            .after
            .extend(strings(hooks.and_then(|hooks| hooks.get("post_install"))));
        let assets = variant.get("assets").and_then(Value::as_array);
        for asset in assets.into_iter().flatten() {
            let places = asset
                .get("place")
                .or_else(|| asset.get("placements"))
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .map(|place| {
                    let part = |name: &str| place.get(name).and_then(Value::as_str);
                    let from = part("src").ok_or_else(|| unreadable(id))?;
                    Ok(Placement {
                        folder: part("type") == Some("dir") || from.ends_with('/'),
                        from: from.to_string(),
                        to: part("dest").ok_or_else(|| unreadable(id))?.to_string(),
                    })
                })
                .collect::<Result<Vec<_>>>()?;
            let (url, strip_top) = match asset.get("type").and_then(Value::as_str) {
                Some("zip") => {
                    let urls = strings(asset.get("urls"));
                    (fill(urls.first().ok_or_else(|| unreadable(id))?), false)
                }
                Some("self") => (
                    format!("https://{id}/archive/refs/tags/v{version}.zip"),
                    true,
                ),
                _ => return Err(unreadable(id)),
            };
            package.assets.push(Asset {
                url,
                strip_top,
                places,
            });
        }
    }
    Ok(package)
}

async fn manifest(id: &str, version: &str) -> Result<Value> {
    let name = id.strip_prefix(OWNER).ok_or_else(|| unreadable(id))?;
    let root = format!("https://raw.githubusercontent.com/LiteLDev/{name}/v{version}");
    if let Some(body) = text(&format!("{root}/lip.toml")).await? {
        return toml::from_str(&body).map_err(|_| unreadable(id));
    }
    let body = text(&format!("{root}/tooth.json"))
        .await?
        .ok_or_else(|| unreadable(id))?;
    serde_json::from_str(&body).map_err(|_| unreadable(id))
}

/// Turns `1.4.*` into the newest `1.4.x` there is.
async fn resolve(id: &str, wanted: &str) -> Result<String> {
    let Some(prefix) = wanted.strip_suffix('*') else {
        return Ok(wanted.trim_start_matches('=').to_string());
    };
    let name = id.strip_prefix(OWNER).ok_or_else(|| unreadable(id))?;
    let body = text(&format!(
        "https://api.github.com/repos/LiteLDev/{name}/git/matching-refs/tags/v{prefix}"
    ))
    .await?
    .ok_or_else(|| unreadable(id))?;
    newest_tag(&body).ok_or_else(|| unreadable(id))
}

fn newest_tag(body: &str) -> Option<String> {
    let refs: Vec<Value> = serde_json::from_str(body).ok()?;
    refs.iter()
        .filter_map(|item| item.get("ref")?.as_str()?.strip_prefix("refs/tags/v"))
        .filter_map(|version| Some((numbers(version)?, version.to_string())))
        .max()
        .map(|(_, version)| version)
}

// --- Releases -----------------------------------------------------------------

/// The game build a LeviLamina release was made for. Its runtime data names
/// it: `26.60.5-client.22` is game 1.26.60.5, which Windows calls 1.26.6005.0.
fn game_build(package: &Package) -> Option<PackageVersion> {
    let (_, wanted) = package
        .needs
        .iter()
        .find(|(id, _)| id.starts_with(&format!("{OWNER}bedrock-runtime-data")))?;
    let (build, _) = wanted.split_once("-client")?;
    let mut parts = numbers(build)?;
    // Since 26.x LeviLamina leaves out the leading 1.
    if parts.len() == 3 && parts[0] >= 26 {
        parts.insert(0, 1);
    }
    let [major, minor, patch, hotfix] = parts[..] else {
        return None;
    };
    if hotfix > 99 {
        return None;
    }
    Some(PackageVersion(
        u16::try_from(major).ok()?,
        u16::try_from(minor).ok()?,
        u16::try_from(patch.checked_mul(100)?.checked_add(hotfix)?).ok()?,
        0,
    ))
}

/// The newest release for each game version, newest first.
fn pick_choices(body: &str) -> Result<Vec<String>> {
    let releases: Vec<Value> =
        serde_json::from_str(body).map_err(|error| Error::Other(error.to_string()))?;
    let mut versions: Vec<(Vec<u32>, String)> = releases
        .iter()
        .filter(|release| release.get("prerelease") != Some(&Value::Bool(true)))
        .filter_map(|release| release.get("tag_name")?.as_str()?.strip_prefix('v'))
        .filter_map(|version| Some((numbers(version)?, version.to_string())))
        .filter(|(parts, _)| parts.len() == 3)
        .collect();
    versions.sort_by(|a, b| b.cmp(a));
    versions.dedup_by(|a, b| a.0[..2] == b.0[..2]);
    Ok(versions
        .into_iter()
        .map(|(_, version)| version)
        .take(CHOICES)
        .collect())
}

pub async fn release(version: &str) -> Result<LoaderRelease> {
    if numbers(version).is_none() {
        return Err(Error::Other("That isn't a LeviLamina version.".into()));
    }
    let package = parse_package(&manifest(LOADER, version).await?, LOADER, version, "client")?;
    let build = game_build(&package).ok_or_else(|| unreadable(LOADER))?;
    Ok(LoaderRelease {
        version: version.to_string(),
        game_version: build.display(Edition::Release),
        package_version: build.to_string(),
    })
}

pub async fn releases(cache: &LoaderCache, refresh: bool) -> Result<Vec<LoaderRelease>> {
    if !refresh
        && let Some((at, list)) = cache.0.lock().unwrap_or_else(|e| e.into_inner()).as_ref()
        && at.elapsed() < CACHE_FOR
    {
        return Ok(list.clone());
    }
    let body = text("https://api.github.com/repos/LiteLDev/LeviLamina/releases?per_page=100")
        .await?
        .ok_or_else(|| unreadable(LOADER))?;
    let mut list = Vec::new();
    for version in pick_choices(&body)? {
        // One that can't be read is left out rather than hiding the others.
        if let Ok(release) = release(&version).await {
            list.push(release);
        }
    }
    if list.is_empty() {
        return Err(unreadable(LOADER));
    }
    *cache.0.lock().unwrap_or_else(|e| e.into_inner()) = Some((Instant::now(), list.clone()));
    Ok(list)
}

// --- Installing ---------------------------------------------------------------

/// Downloads only from LiteLDev's repositories.
async fn download(url: &str, to: &Path) -> Result<()> {
    use futures_util::StreamExt;
    if !url.starts_with(&format!("https://{OWNER}")) || url.contains("/../") {
        return Err(Error::UntrustedUrl);
    }
    let response = client()?
        .get(url)
        .timeout(Duration::from_secs(60 * 20))
        .send()
        .await?
        .error_for_status()?;
    let mut file = tokio::fs::File::create(to).await?;
    let mut stream = response.bytes_stream();
    let mut received = 0u64;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk?;
        received += chunk.len() as u64;
        if received > MAX_DOWNLOAD {
            return Err(Error::TooLarge);
        }
        tokio::io::AsyncWriteExt::write_all(&mut file, &chunk).await?;
    }
    tokio::io::AsyncWriteExt::flush(&mut file).await?;
    Ok(())
}

/// A path inside `root`; anything that would leave it is refused.
pub fn inside(root: &Path, relative: &str) -> Result<PathBuf> {
    let path = Path::new(relative);
    let safe = !relative.contains(':')
        && path
            .components()
            .all(|part| matches!(part, Component::Normal(_) | Component::CurDir));
    if !safe || path.file_name().is_none() {
        return Err(Error::InvalidArchive("it has an unsafe path".into()));
    }
    Ok(root.join(path))
}

/// Puts an archive's files where its placements say.
fn unpack(archive: &Path, asset: &Asset, root: &Path) -> Result<()> {
    let mut zip = zip::ZipArchive::new(std::fs::File::open(archive)?)?;
    let mut placed = 0;
    for index in 0..zip.len() {
        let mut entry = zip.by_index(index)?;
        if entry.is_dir() || entry.is_symlink() {
            continue;
        }
        let Some(path) = entry.enclosed_name() else {
            continue;
        };
        let name = path
            .components()
            .skip(asset.strip_top as usize)
            .map(|part| part.as_os_str().to_string_lossy().into_owned())
            .collect::<Vec<_>>()
            .join("/");
        for place in &asset.places {
            let target = if place.folder {
                let folder = place.from.trim_end_matches('/');
                let Some(rest) = name
                    .strip_prefix(folder)
                    .and_then(|rest| rest.strip_prefix('/'))
                else {
                    continue;
                };
                inside(root, &format!("{}/{rest}", place.to.trim_end_matches('/')))?
            } else if name == place.from {
                inside(root, &place.to)?
            } else {
                continue;
            };
            if let Some(parent) = target.parent() {
                std::fs::create_dir_all(parent)?;
            }
            // Swapped in whole, so a failed download never leaves half a file.
            let temp = root.join("package.bnxtmp");
            let mut out = std::fs::File::create(&temp)?;
            let written = std::io::copy(&mut (&mut entry).take(MAX_FILE + 1), &mut out)?;
            if written > MAX_FILE {
                return Err(Error::TooLarge);
            }
            out.flush()?;
            drop(out);
            std::fs::rename(&temp, &target)?;
            placed += 1;
            break;
        }
    }
    if placed == 0 && !asset.places.is_empty() {
        return Err(Error::InvalidArchive("expected files are missing".into()));
    }
    Ok(())
}

/// The arguments of LeviLamina's own install step, if that's what `line` is.
fn editor_args(line: &str) -> Option<Vec<String>> {
    let mut words = line.split_whitespace();
    let program = words.next()?.trim_start_matches(".\\");
    let args: Vec<String> = words.map(str::to_string).collect();
    let plain = |word: &String| {
        word.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
    };
    (program.eq_ignore_ascii_case(EDITOR) && args.iter().all(plain)).then_some(args)
}

fn run_editor(root: &Path, args: &[String]) -> Result<()> {
    let mut command = std::process::Command::new(root.join(EDITOR));
    command.args(args).current_dir(root);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let output = command.stdin(std::process::Stdio::null()).output()?;
    if !output.status.success() {
        let text = String::from_utf8_lossy(&output.stdout);
        return Err(Error::Other(format!(
            "LeviLamina couldn't be added to the game. {}",
            text.trim().chars().take(300).collect::<String>()
        )));
    }
    Ok(())
}

/// Installs LeviLamina `version` and everything it needs into a game folder,
/// whose exe must be Microsoft's unchanged one.
pub async fn install(
    root: &Path,
    version: &str,
    work: &Path,
    progress: impl Fn(String),
) -> Result<()> {
    // Work out everything first, so a package that can't be read changes nothing.
    let mut queue = VecDeque::from([(
        LOADER.to_string(),
        "client".to_string(),
        version.to_string(),
    )]);
    let mut packages: Vec<(String, Package)> = Vec::new();
    while let Some((id, label, wanted)) = queue.pop_front() {
        if packages.iter().any(|(seen, _)| *seen == id) {
            continue;
        }
        if !id.starts_with(OWNER) || packages.len() >= MAX_PACKAGES {
            return Err(unreadable(&id));
        }
        let version = resolve(&id, &wanted).await?;
        let package = parse_package(&manifest(&id, &version).await?, &id, &version, &label)?;
        for (key, wanted) in &package.needs {
            let (id, label) = key.split_once('#').unwrap_or((key, ""));
            queue.push_back((id.to_string(), label.to_string(), wanted.clone()));
        }
        packages.push((id, package));
    }
    let steps = packages
        .iter()
        .flat_map(|(id, package)| package.after.iter().map(move |line| (id, line)))
        .map(|(id, line)| editor_args(line).ok_or_else(|| unreadable(id)))
        .collect::<Result<Vec<_>>>()?;

    std::fs::create_dir_all(work)?;
    let total: usize = packages.iter().map(|(_, p)| p.assets.len()).sum();
    let mut done = 0;
    // Needs before what needs them.
    for (_, package) in packages.iter().rev() {
        for asset in &package.assets {
            done += 1;
            progress(format!("Downloading LeviLamina ({done} of {total})"));
            let archive = work.join(format!("package-{done}.zip"));
            download(&asset.url, &archive).await?;
            let (asset, root) = (asset.clone(), root.to_path_buf());
            tauri::async_runtime::spawn_blocking(move || {
                let result = unpack(&archive, &asset, &root);
                let _ = std::fs::remove_file(&archive);
                result
            })
            .await
            .map_err(|error| Error::Other(error.to_string()))??;
        }
    }
    progress("Adding LeviLamina to the game".into());
    let root = root.to_path_buf();
    tauri::async_runtime::spawn_blocking(move || {
        for args in &steps {
            run_editor(&root, args)?;
        }
        // Its safety copy of the exe; we keep Microsoft's own one instead.
        let _ = std::fs::remove_file(root.join("Minecraft.Windows.exe.bak"));
        Ok(())
    })
    .await
    .map_err(|error| Error::Other(error.to_string()))?
}

#[cfg(test)]
mod tests {
    use super::*;

    const LIP: &str = r#"
format = 4
id = "github.com/LiteLDev/LeviLamina"
version = "26.60.14"
[[variants.""]]
side = "server"
platform = "win-x64"
[variants."".deps]
"github.com/LiteLDev/bds" = "1.26.60"
"github.com/LiteLDev/bedrock-runtime-data" = "26.60.6-server.21"
[[variants.""]]
side = "client"
platform = "win-x64"
[variants."".deps]
"github.com/LiteLDev/CrashLogger" = "1.4.*"
"github.com/LiteLDev/bedrock-runtime-data" = "26.60.5-client.22"
[[variants."".assets]]
type = "zip"
urls = ["https://{{id}}/releases/download/v{{version}}/l-v{{version}}-client.zip"]
place = [{ src = "LeviLamina/", dest = "mods/LeviLamina/" }]
[variants."".hooks]
post_install = ['.\PeEditor.exe -mb --exe Minecraft.Windows.exe --inplace']
"#;

    #[test]
    fn reads_the_client_side_of_lip_toml() {
        let manifest: Value = toml::from_str(LIP).unwrap();
        let package = parse_package(&manifest, LOADER, "26.60.14", "client").unwrap();
        assert_eq!(
            game_build(&package).unwrap().to_string(),
            "1.26.6005.0",
            "the server's build must not be used"
        );
        assert!(!package.needs.contains_key("github.com/LiteLDev/bds"));
        assert_eq!(
            package.assets[0].url,
            "https://github.com/LiteLDev/LeviLamina/releases/download/v26.60.14/l-v26.60.14-client.zip"
        );
        assert_eq!(
            editor_args(&package.after[0]).unwrap(),
            ["-mb", "--exe", "Minecraft.Windows.exe", "--inplace"]
        );
    }

    #[test]
    fn reads_tooth_json_by_label() {
        let manifest = serde_json::json!({ "variants": [
            { "platform": "win-x64", "dependencies": { "github.com/LiteLDev/bedrock-runtime-data": "26.20.5-server.7" } },
            { "label": "client", "platform": "win-x64",
              "dependencies": { "github.com/LiteLDev/bedrock-runtime-data": "26.20.4-client.7" },
              "assets": [{ "type": "self", "placements": [{ "type": "dir", "src": "lang/", "dest": "mods/x/lang/" }] }] },
        ]});
        let package = parse_package(&manifest, LOADER, "26.20.7", "client").unwrap();
        assert_eq!(game_build(&package).unwrap().to_string(), "1.26.2004.0");
        assert!(package.assets[0].strip_top);
        assert!(package.assets[0].places[0].folder);
    }

    #[test]
    fn only_runs_the_known_step() {
        assert!(editor_args(r".\PeEditor.exe -mb").is_some());
        assert!(editor_args(r"cmd /c del *").is_none());
        assert!(editor_args(r".\PeEditor.exe -mb & calc").is_none());
        assert!(editor_args(r".\PeEditor.exe --exe ..\other.exe").is_none());
    }

    #[test]
    fn offers_the_newest_release_per_game_version() {
        let body = r#"[
            {"tag_name":"v26.60.9","prerelease":false},{"tag_name":"v26.60.14","prerelease":false},
            {"tag_name":"v26.70.0-rc.1","prerelease":false},{"tag_name":"v26.51.9","prerelease":false},
            {"tag_name":"v26.70.1","prerelease":true}]"#;
        assert_eq!(pick_choices(body).unwrap(), ["26.60.14", "26.51.9"]);
        let refs = r#"[{"ref":"refs/tags/v1.4.2"},{"ref":"refs/tags/v1.4.10"},{"ref":"refs/tags/v1.4.11-beta"}]"#;
        assert_eq!(newest_tag(refs).unwrap(), "1.4.10");
    }

    #[test]
    fn files_stay_in_the_game_folder() {
        let root = Path::new("game");
        assert!(inside(root, "mods/LeviLamina/a.dll").is_ok());
        for path in [
            "../a.dll",
            "/a.dll",
            "C:/a.dll",
            "mods/../../a",
            "a.txt:b",
            "",
        ] {
            assert!(inside(root, path).is_err(), "{path}");
        }
    }
}
