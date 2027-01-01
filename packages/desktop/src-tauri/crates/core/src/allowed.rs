//! What the person always allows Claude in each project, in `~/.design-hub/desktop/allowed.json`.
//! It is theirs on this Mac, so it is never in the project's folder, which others share. What a
//! rule says is [`crate::agent::rules::always`].

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use crate::project::state_dir;

/// Each project's rules, by its folder.
pub type Allowed = BTreeMap<String, Vec<String>>;

/// One change at a time: two projects may each add a rule at once.
static WRITING: Mutex<()> = Mutex::new(());

fn file(home: &Path) -> PathBuf {
    state_dir(home).join("allowed.json")
}

/// Nothing is allowed when the file is missing or does not read.
pub fn read(home: &Path) -> Allowed {
    std::fs::read_to_string(file(home))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

/// Whether all of `rules` are allowed in `folder`. None is never allowed: such a step asks
/// every time.
pub fn allows(home: &Path, folder: &Path, rules: &[String]) -> bool {
    if rules.is_empty() {
        return false;
    }
    let all = read(home);
    let here = all.get(&*folder.to_string_lossy());
    here.is_some_and(|here| rules.iter().all(|r| here.contains(r)))
}

pub fn add(home: &Path, folder: &Path, rules: &[String]) -> Result<(), String> {
    if rules.is_empty() {
        return Ok(());
    }
    change(home, folder, |here| {
        here.extend(rules.iter().cloned());
        here.sort();
        here.dedup();
    })
}

/// Ask again before `rule` in `folder`.
pub fn remove(home: &Path, folder: &Path, rule: &str) -> Result<(), String> {
    change(home, folder, |here| here.retain(|r| r != rule))
}

/// The project was taken off the list: it asks for everything if it comes back.
pub fn forget(home: &Path, folder: &Path) -> Result<(), String> {
    match read(home).contains_key(&*folder.to_string_lossy()) {
        true => change(home, folder, Vec::clear),
        false => Ok(()),
    }
}

fn change(home: &Path, folder: &Path, with: impl FnOnce(&mut Vec<String>)) -> Result<(), String> {
    let _one = WRITING.lock().unwrap_or_else(|p| p.into_inner());
    let mut all = read(home);
    with(
        all.entry(folder.to_string_lossy().into_owned())
            .or_default(),
    );
    all.retain(|_, rules| !rules.is_empty());
    std::fs::create_dir_all(state_dir(home)).map_err(|e| e.to_string())?;
    let text = serde_json::to_string_pretty(&all).map_err(|e| e.to_string())?;
    std::fs::write(file(home), text + "\n").map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_rule_holds_in_its_project_until_it_is_taken_back() {
        let home = std::env::temp_dir().join(format!("dh-allowed-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        let (a, b) = (Path::new("/a"), Path::new("/b"));
        let rules = |all: &[&str]| all.iter().map(|r| r.to_string()).collect::<Vec<_>>();
        assert!(!allows(&home, a, &rules(&["push"])));
        add(&home, a, &rules(&["push"])).unwrap();
        add(&home, a, &rules(&["push"])).unwrap();
        assert!(allows(&home, a, &rules(&["push"])));
        assert!(!allows(&home, b, &rules(&["push"])), "another project asks");
        assert!(
            !allows(&home, a, &rules(&["push", "share"])),
            "half is not all"
        );
        assert!(!allows(&home, a, &[]), "deleting asks every time");
        remove(&home, a, "push").unwrap();
        assert!(read(&home).is_empty());
        add(&home, a, &rules(&["push", "share"])).unwrap();
        forget(&home, b).unwrap();
        assert!(allows(&home, a, &rules(&["share"])));
        forget(&home, a).unwrap();
        assert!(read(&home).is_empty());
        std::fs::remove_dir_all(&home).unwrap();
    }
}
