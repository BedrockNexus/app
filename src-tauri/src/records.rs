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
    /// Keyed by `uuid@manifest-version`, so the same pack at different
    /// versions in different places keeps its own record. `null` marks a
    /// copy added from a file. Older records are keyed by the uuid alone.
    #[serde(default)]
    packs: BTreeMap<String, Option<InstallSource>>,
}

fn key(uuid: &str, version: &str) -> String {
    format!("{uuid}@{version}")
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

    /// Where the pack with this uuid and manifest version came from.
    pub fn source_for(&self, uuid: &str, version: &str) -> Option<&InstallSource> {
        match self.packs.get(&key(uuid, version)) {
            Some(entry) => entry.as_ref(),
            None => self.packs.get(uuid).and_then(Option::as_ref),
        }
    }

    pub fn set(&mut self, uuid: &str, version: &str, source: InstallSource) {
        self.packs.insert(key(uuid, version), Some(source));
    }

    /// This copy came from a file on this PC, not from BedrockNexus.
    pub fn set_from_file(&mut self, uuid: &str, version: &str) {
        self.packs.insert(key(uuid, version), None);
    }

    pub fn remove(&mut self, uuid: &str, version: &str) {
        self.packs.remove(&key(uuid, version));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn source(version: &str) -> InstallSource {
        InstallSource {
            section: "addons".into(),
            id: "x".into(),
            version: version.into(),
            installed_at: chrono::Utc::now(),
        }
    }

    #[test]
    fn keeps_a_record_per_pack_version() {
        let mut records: Records =
            serde_json::from_str(r#"{"packs":{"aaaa":{"section":"addons","id":"x","version":"1.0","installedAt":"2026-01-01T00:00:00Z"}}}"#)
                .unwrap();
        records.set("aaaa", "1.1.0", source("1.1"));
        // An older copy somewhere else still reads the old record.
        assert_eq!(records.source_for("aaaa", "1.0.0").unwrap().version, "1.0");
        assert_eq!(records.source_for("aaaa", "1.1.0").unwrap().version, "1.1");
        records.set_from_file("aaaa", "1.2.0");
        assert!(records.source_for("aaaa", "1.2.0").is_none());
        records.remove("aaaa", "1.1.0");
        assert_eq!(records.source_for("aaaa", "1.1.0").unwrap().version, "1.0");
    }
}
