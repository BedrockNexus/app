//! server.properties: `key=value` lines with `#` comments. Changes keep the
//! file's comments and order, and only settings the app knows can be set.

use std::path::Path;

use crate::error::{Error, Result};

/// Settings the app may change, and what each accepts.
pub const EDITABLE: &[(&str, Kind)] = &[
    ("server-name", Kind::Text),
    (
        "gamemode",
        Kind::OneOf(&["survival", "creative", "adventure"]),
    ),
    ("force-gamemode", Kind::Bool),
    (
        "difficulty",
        Kind::OneOf(&["peaceful", "easy", "normal", "hard"]),
    ),
    ("allow-cheats", Kind::Bool),
    ("max-players", Kind::Number(1, 200)),
    ("online-mode", Kind::Bool),
    ("allow-list", Kind::Bool),
    ("server-port", Kind::Number(1024, 65535)),
    ("server-portv6", Kind::Number(1024, 65535)),
    ("enable-lan-visibility", Kind::Bool),
    ("view-distance", Kind::Number(5, 96)),
    ("tick-distance", Kind::Number(4, 12)),
    ("player-idle-timeout", Kind::Number(0, 1440)),
    ("level-name", Kind::Text),
    ("level-seed", Kind::Text),
    (
        "default-player-permission-level",
        Kind::OneOf(&["visitor", "member", "operator"]),
    ),
    ("texturepack-required", Kind::Bool),
    ("content-log-file-enabled", Kind::Bool),
];

#[derive(Debug, Clone, Copy)]
pub enum Kind {
    Text,
    Bool,
    Number(u32, u32),
    OneOf(&'static [&'static str]),
}

pub fn read(path: &Path) -> Vec<(String, String)> {
    let Ok(text) = std::fs::read_to_string(path) else {
        return Vec::new();
    };
    text.lines()
        .filter(|line| !line.trim_start().starts_with('#'))
        .filter_map(|line| line.split_once('='))
        .map(|(key, value)| (key.trim().to_string(), value.trim().to_string()))
        .collect()
}

pub fn get(path: &Path, key: &str) -> Option<String> {
    read(path)
        .into_iter()
        .find(|(k, _)| k == key)
        .map(|(_, v)| v)
}

fn check(key: &str, value: &str) -> Result<()> {
    let kind = EDITABLE
        .iter()
        .find(|(name, _)| *name == key)
        .map(|(_, kind)| *kind)
        .ok_or_else(|| Error::Other(format!("{key} can't be changed here.")))?;
    let bad = || Error::Other(format!("{value} isn't a valid value for {key}."));
    if value.contains(['\n', '\r']) || value.len() > 100 {
        return Err(bad());
    }
    match kind {
        Kind::Text => {
            if key == "level-name" && (value.is_empty() || value.contains(['/', '\\', ':', '.'])) {
                return Err(bad());
            }
            if key == "server-name" && (value.is_empty() || value.contains(';')) {
                return Err(bad());
            }
        }
        Kind::Bool => {
            if value != "true" && value != "false" {
                return Err(bad());
            }
        }
        Kind::Number(min, max) => {
            let number: u32 = value.parse().map_err(|_| bad())?;
            if number < min || number > max {
                return Err(bad());
            }
        }
        Kind::OneOf(options) => {
            if !options.contains(&value) {
                return Err(bad());
            }
        }
    }
    Ok(())
}

/// Sets values in place; keys not in the file yet are added at the end.
pub fn update(path: &Path, changes: &[(String, String)]) -> Result<()> {
    for (key, value) in changes {
        check(key, value)?;
    }
    let text = std::fs::read_to_string(path).unwrap_or_default();
    let mut done = vec![false; changes.len()];
    let mut lines: Vec<String> = text
        .lines()
        .map(|line| {
            if line.trim_start().starts_with('#') {
                return line.to_string();
            }
            if let Some((key, _)) = line.split_once('=')
                && let Some(index) = changes.iter().position(|(k, _)| k == key.trim())
            {
                done[index] = true;
                return format!("{}={}", key.trim(), changes[index].1);
            }
            line.to_string()
        })
        .collect();
    for (index, (key, value)) in changes.iter().enumerate() {
        if !done[index] {
            lines.push(format!("{key}={value}"));
        }
    }
    let mut out = lines.join("\n");
    out.push('\n');
    let temp = path.with_extension("properties.tmp");
    std::fs::write(&temp, out)?;
    std::fs::rename(temp, path)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn updates_values_and_keeps_comments() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("server.properties");
        std::fs::write(
            &path,
            "server-name=Dedicated Server\n# Allowed values: survival\ngamemode=survival\n",
        )
        .unwrap();
        update(
            &path,
            &[
                ("gamemode".into(), "creative".into()),
                ("max-players".into(), "8".into()),
            ],
        )
        .unwrap();
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(text.contains("# Allowed values: survival\ngamemode=creative\n"));
        assert!(text.ends_with("max-players=8\n"));
        assert_eq!(
            get(&path, "server-name").as_deref(),
            Some("Dedicated Server")
        );
    }

    #[test]
    fn rejects_unknown_keys_and_bad_values() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("server.properties");
        assert!(update(&path, &[("emit-server-telemetry".into(), "true".into())]).is_err());
        assert!(update(&path, &[("gamemode".into(), "spectator\nop=1".into())]).is_err());
        assert!(update(&path, &[("max-players".into(), "0".into())]).is_err());
        assert!(update(&path, &[("level-name".into(), "../x".into())]).is_err());
        assert!(update(&path, &[("allow-cheats".into(), "yes".into())]).is_err());
    }
}
