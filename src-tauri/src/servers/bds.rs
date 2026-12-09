//! Bedrock Dedicated Server: Mojang's own server software, downloaded from
//! minecraft.net. The download list only names the newest builds, but older
//! builds stay at the same address, so one matching a game version is found
//! by trying its build numbers.

use std::path::Path;

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tokio::io::AsyncWriteExt;

use crate::error::{Error, Result};
use crate::versions::catalog::Edition;

const LINKS: &str = "https://net-secondary.web.minecraft-services.net/api/v1.0/download/links";
const HOST: &str = "https://www.minecraft.net/bedrockdedicatedserver/";
/// minecraft.net doesn't answer requests without one.
const USER_AGENT: &str = concat!("BedrockNexus/", env!("CARGO_PKG_VERSION"));
/// The largest server zip accepted; current ones are about 90 MB.
const MAX_ZIP: u64 = 400 * 1024 * 1024;
/// How many build numbers are tried for a game version (1.26.65.0 to .15).
const BUILDS: u32 = 16;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Latest {
    pub release: String,
    pub preview: String,
}

#[derive(Deserialize)]
struct LinksResponse {
    result: LinksResult,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LinksResult {
    links: Vec<Link>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Link {
    download_type: String,
    download_url: String,
}

pub fn client() -> Result<reqwest::Client> {
    Ok(reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(std::time::Duration::from_secs(15))
        .build()?)
}

/// A server version: digits and dots only, four parts.
pub fn valid_version(version: &str) -> bool {
    let parts: Vec<&str> = version.split('.').collect();
    parts.len() == 4
        && parts.iter().all(|part| {
            !part.is_empty() && part.len() <= 6 && part.chars().all(|c| c.is_ascii_digit())
        })
}

fn version_in(url: &str) -> Option<String> {
    let name = url.rsplit('/').next()?;
    let version = name.strip_prefix("bedrock-server-")?.strip_suffix(".zip")?;
    valid_version(version).then(|| version.to_string())
}

pub fn url(edition: Edition, version: &str) -> String {
    let folder = match edition {
        Edition::Release => "bin-win",
        Edition::Preview => "bin-win-preview",
    };
    format!("{HOST}{folder}/bedrock-server-{version}.zip")
}

/// The newest release and preview server builds.
pub async fn latest() -> Result<Latest> {
    let response: LinksResponse = client()?
        .get(LINKS)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let find = |kind: &str| {
        response
            .result
            .links
            .iter()
            .find(|link| link.download_type == kind)
            .and_then(|link| version_in(&link.download_url))
            .ok_or_else(|| Error::Other("Mojang's server download list has changed.".into()))
    };
    Ok(Latest {
        release: find("serverBedrockWindows")?,
        preview: find("serverBedrockPreviewWindows")?,
    })
}

async fn exists(client: &reqwest::Client, url: &str) -> Result<bool> {
    let response = client.head(url).send().await?;
    Ok(response.status().is_success())
}

/// The server build for a game version (1.26.65 finds 1.26.65.1), if
/// minecraft.net still has one. Previews name their build already.
pub async fn find(edition: Edition, game_version: &str) -> Result<Option<String>> {
    let client = client()?;
    let parts: Vec<&str> = game_version.split('.').collect();
    if !parts
        .iter()
        .all(|part| !part.is_empty() && part.chars().all(|c| c.is_ascii_digit()))
    {
        return Ok(None);
    }
    match parts.len() {
        4 => Ok(exists(&client, &url(edition, game_version))
            .await?
            .then(|| game_version.to_string())),
        3 => {
            for build in 0..BUILDS {
                let version = format!("{game_version}.{build}");
                if exists(&client, &url(edition, &version)).await? {
                    return Ok(Some(version));
                }
            }
            Ok(None)
        }
        _ => Ok(None),
    }
}

/// Downloads a server zip to `to`, through a `.part` file.
pub async fn download(
    edition: Edition,
    version: &str,
    to: &Path,
    mut progress: impl FnMut(u64, Option<u64>),
) -> Result<()> {
    if !valid_version(version) {
        return Err(Error::Other("That server version isn't valid.".into()));
    }
    let response = client()?
        .get(url(edition, version))
        .send()
        .await?
        .error_for_status()?;
    let total = response.content_length();
    if total.is_some_and(|total| total > MAX_ZIP) {
        return Err(Error::TooLarge);
    }
    if let Some(parent) = to.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }
    let part = to.with_extension("zip.part");
    let mut file = tokio::fs::File::create(&part).await?;
    let mut received = 0u64;
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk?;
        received += chunk.len() as u64;
        if received > MAX_ZIP {
            drop(file);
            let _ = tokio::fs::remove_file(&part).await;
            return Err(Error::TooLarge);
        }
        file.write_all(&chunk).await?;
        progress(received, total);
    }
    file.flush().await?;
    drop(file);
    tokio::fs::rename(&part, to).await?;
    Ok(())
}

/// Unpacks a server zip into an empty folder, refusing paths that leave it.
pub fn extract(zip_path: &Path, to: &Path) -> Result<()> {
    let mut archive = zip::ZipArchive::new(std::fs::File::open(zip_path)?)?;
    if archive.by_name("bedrock_server.exe").is_err() {
        return Err(Error::Other(
            "That download isn't a Bedrock Dedicated Server for Windows.".into(),
        ));
    }
    for index in 0..archive.len() {
        let mut entry = archive.by_index(index)?;
        let Some(relative) = entry.enclosed_name() else {
            continue;
        };
        let path = to.join(relative);
        if entry.is_dir() {
            std::fs::create_dir_all(&path)?;
        } else {
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            let mut out = std::fs::File::create(&path)?;
            std::io::copy(&mut entry, &mut out)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_versions_from_download_links() {
        assert_eq!(
            version_in(
                "https://www.minecraft.net/bedrockdedicatedserver/bin-win/bedrock-server-1.26.70.3.zip"
            ),
            Some("1.26.70.3".into())
        );
        assert_eq!(version_in("https://x/bedrock-server-../../a.zip"), None);
        assert!(!valid_version("1.26.70"));
        assert!(!valid_version("1.26.70.3/../x"));
    }

    /// Run with `cargo test bds_live -- --ignored --nocapture`.
    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "talks to minecraft.net"]
    async fn bds_live() {
        let latest = latest().await.unwrap();
        println!("latest: {latest:?}");
        assert!(valid_version(&latest.release));
        assert_eq!(
            find(Edition::Release, "1.26.65").await.unwrap().as_deref(),
            Some("1.26.65.1")
        );
        assert_eq!(find(Edition::Release, "1.0.99").await.unwrap(), None);
    }
}
