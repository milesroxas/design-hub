//! Light, dark or the same as the Mac: what the person picked in Settings, in
//! `~/.design-hub/desktop/settings.json`.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::project::state_dir;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Appearance {
    #[default]
    Mac,
    Light,
    Dark,
}

#[derive(Default, Serialize, Deserialize)]
struct Settings {
    #[serde(default)]
    appearance: Appearance,
}

fn file(home: &Path) -> PathBuf {
    state_dir(home).join("settings.json")
}

/// What was picked, or the Mac's own when nothing was or the file does not read.
pub fn read(home: &Path) -> Appearance {
    std::fs::read_to_string(file(home))
        .ok()
        .and_then(|t| serde_json::from_str::<Settings>(&t).ok())
        .unwrap_or_default()
        .appearance
}

pub fn write(home: &Path, appearance: Appearance) -> Result<(), String> {
    std::fs::create_dir_all(state_dir(home)).map_err(|e| e.to_string())?;
    let text = serde_json::to_string_pretty(&Settings { appearance }).map_err(|e| e.to_string())?;
    std::fs::write(file(home), text + "\n").map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_is_the_macs_until_one_is_picked_and_the_pick_is_kept() {
        let home = std::env::temp_dir().join(format!("dh-appearance-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        assert_eq!(read(&home), Appearance::Mac);
        write(&home, Appearance::Dark).unwrap();
        assert_eq!(read(&home), Appearance::Dark);
        std::fs::write(file(&home), "{ not json").unwrap();
        assert_eq!(read(&home), Appearance::Mac);
        std::fs::remove_dir_all(&home).unwrap();
    }
}
