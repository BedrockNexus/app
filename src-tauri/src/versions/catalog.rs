//! The Bedrock versions anyone can install: Microsoft's own GDK packages,
//! listed by the community GdkLinks archive. The packages are encrypted and
//! signed by Microsoft; they only unlock on a PC whose Microsoft account owns
//! the game, so the list itself grants nothing.

use std::collections::BTreeMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};

const LIST_URL: &str = "https://raw.githubusercontent.com/MinecraftBedrockArchiver/GdkLinks/refs/heads/master/urls.min.json";
const CACHE_FOR: Duration = Duration::from_secs(30 * 60);

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Edition {
    Release,
    Preview,
}

impl Edition {
    pub const ALL: [Edition; 2] = [Edition::Release, Edition::Preview];

    /// The package family Windows knows the game by.
    pub fn family(self) -> &'static str {
        match self {
            Edition::Release => "Microsoft.MinecraftUWP_8wekyb3d8bbwe",
            Edition::Preview => "Microsoft.MinecraftWindowsBeta_8wekyb3d8bbwe",
        }
    }

    pub fn from_family(family: &str) -> Option<Edition> {
        Edition::ALL
            .into_iter()
            .find(|edition| edition.family().eq_ignore_ascii_case(family))
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Edition::Release => "release",
            Edition::Preview => "preview",
        }
    }

    /// The folder under %APPDATA% where this edition keeps worlds and packs.
    pub fn data_folder(self) -> &'static str {
        match self {
            Edition::Release => "Minecraft Bedrock",
            Edition::Preview => "Minecraft Bedrock Preview",
        }
    }
}

/// A Windows package version such as 1.26.6501.0.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct PackageVersion(pub u16, pub u16, pub u16, pub u16);

impl PackageVersion {
    pub fn parse(value: &str) -> Option<Self> {
        let mut parts = value.split('.').map(|part| part.parse::<u16>().ok());
        let version = PackageVersion(
            parts.next()??,
            parts.next()??,
            parts.next()??,
            parts.next().unwrap_or(Some(0))?,
        );
        parts.next().is_none().then_some(version)
    }

    /// The archive's names: 1.26.65.1 is package 1.26.6501.0.
    fn from_game_number(value: &str) -> Option<Self> {
        let parts: Vec<u16> = value
            .split('.')
            .map(|part| part.parse().ok())
            .collect::<Option<_>>()?;
        let [major, minor, patch, build] = parts[..] else {
            return None;
        };
        if build > 99 {
            return None;
        }
        Some(PackageVersion(
            major,
            minor,
            patch.checked_mul(100)?.checked_add(build)?,
            0,
        ))
    }

    /// What players call it: 1.26.65 for releases, 1.26.70.24 for previews.
    pub fn display(self, edition: Edition) -> String {
        let PackageVersion(major, minor, build, _) = self;
        match edition {
            Edition::Release => format!("{major}.{minor}.{}", build / 100),
            Edition::Preview => format!("{major}.{minor}.{}.{}", build / 100, build % 100),
        }
    }

    pub fn id(self, edition: Edition) -> String {
        format!("{}-{self}", edition.as_str())
    }
}

impl std::fmt::Display for PackageVersion {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}.{}.{}.{}", self.0, self.1, self.2, self.3)
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AvailableVersion {
    pub id: String,
    pub edition: Edition,
    pub version: String,
    pub package_version: String,
    #[serde(skip)]
    pub urls: Vec<String>,
}

#[derive(Default)]
pub struct CatalogCache(Mutex<Option<(Instant, Vec<AvailableVersion>)>>);

/// Only Microsoft's Xbox content servers, and only game packages.
pub fn trusted_url(url: &str) -> bool {
    let Ok(parsed) = reqwest::Url::parse(url) else {
        return false;
    };
    let host_ok = parsed.host_str().is_some_and(|host| {
        host.strip_suffix(".xboxlive.com")
            .and_then(|name| name.strip_prefix("assets"))
            .is_some_and(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_digit()))
    });
    matches!(parsed.scheme(), "http" | "https")
        && host_ok
        && parsed.path().to_ascii_lowercase().ends_with(".msixvc")
}

/// Every build in the list, newest first, hotfixes included.
fn parse(body: &str) -> Result<Vec<AvailableVersion>> {
    let lists: BTreeMap<String, BTreeMap<String, Vec<String>>> = serde_json::from_str(body)
        .map_err(|error| Error::Other(format!("The version list is unreadable: {error}")))?;
    let mut found = Vec::new();
    for (edition, entries) in lists {
        let edition = match edition.as_str() {
            "release" => Edition::Release,
            "preview" => Edition::Preview,
            _ => continue,
        };
        for (name, urls) in entries {
            let urls: Vec<String> = urls.into_iter().filter(|url| trusted_url(url)).collect();
            let Some(version) = PackageVersion::from_game_number(&name) else {
                continue;
            };
            if urls.is_empty() {
                continue;
            }
            found.push((
                version,
                AvailableVersion {
                    id: version.id(edition),
                    edition,
                    version: version.display(edition),
                    package_version: version.to_string(),
                    urls,
                },
            ));
        }
    }
    found.sort_by_key(|(version, _)| std::cmp::Reverse(*version));
    Ok(found.into_iter().map(|(_, entry)| entry).collect())
}

/// Release hotfixes share a name (1.26.65.1, 1.26.65.2); the newest stays.
fn fold_hotfixes(all: &[AvailableVersion]) -> Vec<AvailableVersion> {
    let mut seen = std::collections::HashSet::new();
    all.iter()
        .filter(|entry| seen.insert((entry.edition, entry.version.clone())))
        .cloned()
        .collect()
}

async fn all(cache: &CatalogCache, refresh: bool) -> Result<Vec<AvailableVersion>> {
    if !refresh
        && let Some((at, versions)) = cache.0.lock().unwrap_or_else(|e| e.into_inner()).as_ref()
        && at.elapsed() < CACHE_FOR
    {
        return Ok(versions.clone());
    }
    let body = reqwest::Client::new()
        .get(LIST_URL)
        .timeout(Duration::from_secs(20))
        .send()
        .await?
        .error_for_status()?
        .text()
        .await?;
    let versions = parse(&body)?;
    *cache.0.lock().unwrap_or_else(|e| e.into_inner()) = Some((Instant::now(), versions.clone()));
    Ok(versions)
}

/// The versions to choose from: one build per version players know.
pub async fn list(cache: &CatalogCache, refresh: bool) -> Result<Vec<AvailableVersion>> {
    Ok(fold_hotfixes(&all(cache, refresh).await?))
}

/// One exact release build, even one a later hotfix replaced: a mod loader
/// only runs on the build it was made for.
pub async fn exact(cache: &CatalogCache, build: PackageVersion) -> Result<AvailableVersion> {
    let id = build.id(Edition::Release);
    all(cache, false)
        .await?
        .into_iter()
        .find(|entry| entry.id == id)
        .ok_or_else(|| {
            Error::Other(format!(
                "Microsoft's build {build} isn't in the version list, so it can't be downloaded."
            ))
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_archive_names() {
        let release = PackageVersion::from_game_number("1.26.65.1").unwrap();
        assert_eq!(release.to_string(), "1.26.6501.0");
        assert_eq!(release.display(Edition::Release), "1.26.65");
        let preview = PackageVersion::from_game_number("1.26.70.24").unwrap();
        assert_eq!(preview.to_string(), "1.26.7024.0");
        assert_eq!(preview.display(Edition::Preview), "1.26.70.24");
        assert_eq!(
            PackageVersion::from_game_number("1.21.120.4")
                .unwrap()
                .display(Edition::Release),
            "1.21.120"
        );
        assert!(PackageVersion::from_game_number("1.26").is_none());
        assert!(PackageVersion::from_game_number("1.26.65.100").is_none());
    }

    #[test]
    fn trusts_only_xbox_packages() {
        assert!(trusted_url(
            "http://assets1.xboxlive.com/8/x/Microsoft.MinecraftUWP_1.26.6501.0_x64__8wekyb3d8bbwe.msixvc"
        ));
        assert!(!trusted_url(
            "http://assets1.xboxlive.com.evil.com/a.msixvc"
        ));
        assert!(!trusted_url("http://evilassets1.xboxlive.com/a.msixvc"));
        assert!(!trusted_url("http://assets1.xboxlive.com/a.exe"));
        assert!(!trusted_url("file:///C:/a.msixvc"));
    }

    #[test]
    fn keeps_newest_hotfix_and_sorts() {
        let body = r#"{"release":{"1.26.65.1":["http://assets1.xboxlive.com/a.msixvc"],"1.26.65.2":["http://assets2.xboxlive.com/b.msixvc"],"1.26.60.1":["http://assets1.xboxlive.com/c.msixvc"],"1.26.50.1":[]},"preview":{"1.26.70.24":["http://assets1.xboxlive.com/d.msixvc"]}}"#;
        let all = parse(body).unwrap();
        assert!(all.iter().any(|v| v.id == "release-1.26.6501.0"));
        let versions = fold_hotfixes(&all);
        let ids: Vec<_> = versions.iter().map(|v| v.id.as_str()).collect();
        assert_eq!(
            ids,
            [
                "preview-1.26.7024.0",
                "release-1.26.6502.0",
                "release-1.26.6001.0"
            ]
        );
    }
}
