//! Remembers which packs this app installed, and from which listing.
//! Stored as installs.json in the app's data folder.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallSource {
    /// `addons` or `resource-packs`.
    pub section: String,
    /// The listing's stable BedrockNexus id.
    pub id: String,
    /// The release version installed.
    pub version: String,
    pub installed_at: chrono::DateTime<chrono::Utc>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub struct Records {
    /// Keyed by lowercase pack header UUID.
    #[serde(default)]
    packs: BTreeMap<String, InstallSource>,
}

impl Records {
    fn file(data_dir: &Path) -> PathBuf {
        data_dir.join("installs.json")
    }

    pub fn load(data_dir: &Path) -> Records {
        std::fs::read_to_string(Self::file(data_dir))
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, data_dir: &Path) -> std::io::Result<()> {
        std::fs::create_dir_all(data_dir)?;
        let file = Self::file(data_dir);
        let staging = file.with_extension("json.tmp");
        std::fs::write(&staging, serde_json::to_vec_pretty(self)?)?;
        std::fs::rename(staging, file)
    }

    pub fn source_for(&self, uuid: &str) -> Option<&InstallSource> {
        self.packs.get(uuid)
    }

    pub fn set(&mut self, uuid: String, source: InstallSource) {
        self.packs.insert(uuid, source);
    }

    pub fn remove(&mut self, uuid: &str) {
        self.packs.remove(uuid);
    }
}
