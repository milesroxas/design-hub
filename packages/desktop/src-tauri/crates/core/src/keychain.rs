//! The optional Console API key, kept in the Mac's Keychain. It is read when a turn starts
//! and goes to the agent's environment as `ANTHROPIC_API_KEY`; no command and no tool takes
//! it, and the window is only ever told whether one is kept.

const SERVICE: &str = "Design Hub";
const ACCOUNT: &str = "anthropic-api-key";

/// A key as it may be kept: no spaces, no line breaks, not empty.
pub fn well_formed(key: &str) -> Result<&str, String> {
    let key = key.trim();
    if key.is_empty() {
        return Err("Paste the API key first.".into());
    }
    if key.len() > 512 || key.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("That does not look like an API key.".into());
    }
    Ok(key)
}

#[cfg(target_os = "macos")]
mod store {
    use super::{ACCOUNT, SERVICE};
    use security_framework::passwords::{
        delete_generic_password, get_generic_password, set_generic_password,
    };

    pub fn get() -> Option<String> {
        let bytes = get_generic_password(SERVICE, ACCOUNT).ok()?;
        String::from_utf8(bytes).ok().filter(|k| !k.is_empty())
    }

    pub fn set(key: &str) -> Result<(), String> {
        set_generic_password(SERVICE, ACCOUNT, key.as_bytes())
            .map_err(|e| format!("The Keychain did not take the key: {e}"))
    }

    pub fn clear() -> Result<(), String> {
        match get() {
            Some(_) => delete_generic_password(SERVICE, ACCOUNT)
                .map_err(|e| format!("The Keychain did not remove the key: {e}")),
            None => Ok(()),
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod store {
    pub fn get() -> Option<String> {
        None
    }
    pub fn set(_: &str) -> Result<(), String> {
        Err("An API key is kept in the Mac's Keychain; this is not a Mac.".into())
    }
    pub fn clear() -> Result<(), String> {
        Ok(())
    }
}

/// The key, for a turn's environment only.
pub fn get() -> Option<String> {
    store::get()
}

/// Keep `key`.
pub fn set(key: &str) -> Result<(), String> {
    store::set(well_formed(key)?)
}

/// Forget the key.
pub fn clear() -> Result<(), String> {
    store::clear()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_key_is_one_word() {
        assert_eq!(well_formed("  sk-ant-abc  "), Ok("sk-ant-abc"));
        assert!(well_formed("").is_err());
        assert!(well_formed("two words").is_err());
        assert!(well_formed("line\nbreak").is_err());
    }
}
