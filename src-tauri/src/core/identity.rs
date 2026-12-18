//! Local Ed25519 identity backed by the operating system credential store.
//! Private key bytes are never returned to the frontend, persisted in SQLite,
//! or included in logs/status output.

use ed25519_dalek::SigningKey;
use rand::rngs::OsRng;
use serde::Serialize;

const SERVICE: &str = "AWENET";
const ACCOUNT: &str = "default";

#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
pub struct IdentityPublic {
    pub algorithm: &'static str,
    pub public_key: String,
}

fn credential_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, ACCOUNT)
        .map_err(|_| "OS credential store is unavailable".to_string())
}

fn load_signing_key() -> Result<SigningKey, String> {
    let entry = credential_entry()?;
    let secret = entry.get_secret().map_err(|error| match error {
        keyring::Error::NoEntry => "not initialized".to_string(),
        _ => "OS credential store is unavailable".to_string(),
    })?;
    let secret: [u8; 32] = secret
        .try_into()
        .map_err(|_| "stored identity is invalid; refusing to use it".to_string())?;
    Ok(SigningKey::from_bytes(&secret))
}

fn public_metadata(key: &SigningKey) -> IdentityPublic {
    let public_key = key.verifying_key().to_bytes();
    IdentityPublic {
        algorithm: "Ed25519",
        public_key: public_key.iter().map(|byte| format!("{byte:02x}")).collect(),
    }
}

/// Create an identity once. Existing key material is never silently replaced.
pub fn create() -> Result<IdentityPublic, String> {
    match load_signing_key() {
        Ok(existing) => return Ok(public_metadata(&existing)),
        Err(error) if error == "not initialized" => {}
        Err(error) => return Err(error),
    }

    let key = SigningKey::generate(&mut OsRng);
    let entry = credential_entry()?;
    entry
        .set_secret(&key.to_bytes())
        .map_err(|_| "could not save identity in the OS credential store".to_string())?;

    // Read back what the OS store actually persisted before reporting success.
    let stored = load_signing_key()?;
    Ok(public_metadata(&stored))
}

pub fn public_identity() -> Result<IdentityPublic, String> {
    load_signing_key().map(|key| public_metadata(&key))
}

pub fn status() -> &'static str {
    match load_signing_key() {
        Ok(_) => "ready",
        Err(error) if error == "not initialized" => "not initialized",
        Err(_) => "unavailable",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn public_metadata_contains_only_ed25519_public_key() {
        let key = SigningKey::from_bytes(&[7u8; 32]);
        let metadata = public_metadata(&key);
        assert_eq!(metadata.algorithm, "Ed25519");
        assert_eq!(metadata.public_key.len(), 64);
        assert!(metadata.public_key.chars().all(|c| c.is_ascii_hexdigit()));
    }
}
