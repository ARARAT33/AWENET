use ed25519_dalek::{Signature, Signer, SigningKey, Verifier, VerifyingKey};
use rand::rngs::OsRng;
use serde::Serialize;
use zeroize::Zeroizing;

const SERVICE: &str = "org.ararat33.awenet";
const USERNAME: &str = "identity-ed25519";
static CREATE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

pub trait SecretStore {
    fn get_secret(&self, service: &str, username: &str) -> Result<Option<Vec<u8>>, String>;
    fn set_secret(&self, service: &str, username: &str, secret: &[u8]) -> Result<(), String>;
}

pub struct KeyringSecretStore;

impl SecretStore for KeyringSecretStore {
    fn get_secret(&self, service: &str, username: &str) -> Result<Option<Vec<u8>>, String> {
        let entry = keyring::Entry::new(service, username).map_err(|error| error.to_string())?;
        match entry.get_secret() {
            Ok(secret) => Ok(Some(secret)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(error.to_string()),
        }
    }

    fn set_secret(&self, service: &str, username: &str, secret: &[u8]) -> Result<(), String> {
        let entry = keyring::Entry::new(service, username).map_err(|error| error.to_string())?;
        entry.set_secret(secret).map_err(|error| error.to_string())
    }
}

pub struct Identity {
    signing_key: SigningKey,
}

#[derive(Debug, Clone, Serialize)]
pub struct IdentityStatus {
    pub initialized: bool,
    pub public_key: Option<String>,
    pub secret_storage: String,
    pub error: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct IdentityProof {
    pub public_key: String,
    pub signature: String,
}

impl Identity {
    pub fn generate() -> Self {
        Self {
            signing_key: SigningKey::generate(&mut OsRng),
        }
    }

    pub fn from_secret_bytes(secret: &[u8]) -> Result<Self, String> {
        let seed = Zeroizing::new(
            <[u8; 32]>::try_from(secret)
                .map_err(|_| "Invalid Ed25519 private key length".to_string())?,
        );
        Ok(Self {
            signing_key: SigningKey::from_bytes(&seed),
        })
    }

    pub fn public_key_hex(&self) -> String {
        hex::encode(self.signing_key.verifying_key().to_bytes())
    }

    pub fn sign(&self, message: &[u8]) -> Signature {
        self.signing_key.sign(message)
    }

    fn secret_bytes(&self) -> Zeroizing<[u8; 32]> {
        Zeroizing::new(self.signing_key.to_bytes())
    }

    pub fn verify(
        public_key_hex: &str,
        message: &[u8],
        signature_hex: &str,
    ) -> Result<bool, String> {
        let public_key_bytes: [u8; 32] = hex::decode(public_key_hex)
            .map_err(|error| error.to_string())?
            .try_into()
            .map_err(|_| "Invalid Ed25519 public key length".to_string())?;
        let public_key =
            VerifyingKey::from_bytes(&public_key_bytes).map_err(|error| error.to_string())?;
        let signature_bytes: [u8; 64] = hex::decode(signature_hex)
            .map_err(|error| error.to_string())?
            .try_into()
            .map_err(|_| "Invalid Ed25519 signature length".to_string())?;
        let signature = Signature::from_bytes(&signature_bytes);
        Ok(public_key.verify(message, &signature).is_ok())
    }
}

fn status_from_identity(identity: &Identity) -> IdentityStatus {
    IdentityStatus {
        initialized: true,
        public_key: Some(identity.public_key_hex()),
        secret_storage: "os-keyring".to_string(),
        error: None,
    }
}

pub fn load_with_store(store: &dyn SecretStore) -> Result<Option<Identity>, String> {
    match store.get_secret(SERVICE, USERNAME)? {
        Some(secret) => {
            let secret = Zeroizing::new(secret);
            Identity::from_secret_bytes(secret.as_slice()).map(Some)
        }
        None => Ok(None),
    }
}

pub fn create_with_store(store: &dyn SecretStore) -> Result<IdentityStatus, String> {
    let _guard = CREATE_LOCK.lock().map_err(|error| error.to_string())?;
    if let Some(identity) = load_with_store(store)? {
        return Ok(status_from_identity(&identity));
    }
    let identity = Identity::generate();
    let secret = identity.secret_bytes();
    store.set_secret(SERVICE, USERNAME, &secret[..])?;
    Ok(status_from_identity(&identity))
}

pub fn status_with_store(store: &dyn SecretStore) -> IdentityStatus {
    match load_with_store(store) {
        Ok(Some(identity)) => status_from_identity(&identity),
        Ok(None) => IdentityStatus {
            initialized: false,
            public_key: None,
            secret_storage: "os-keyring".to_string(),
            error: None,
        },
        Err(error) => IdentityStatus {
            initialized: false,
            public_key: None,
            secret_storage: "unavailable".to_string(),
            error: Some(error),
        },
    }
}

pub fn sign_challenge_with_store(
    store: &dyn SecretStore,
    message: &str,
) -> Result<IdentityProof, String> {
    let identity =
        load_with_store(store)?.ok_or_else(|| "Identity is not initialized".to_string())?;
    let signature = identity.sign(message.as_bytes());
    Ok(IdentityProof {
        public_key: identity.public_key_hex(),
        signature: hex::encode(signature.to_bytes()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::Mutex;

    #[derive(Default)]
    struct MemoryStore {
        secrets: Mutex<HashMap<(String, String), Vec<u8>>>,
    }

    impl SecretStore for MemoryStore {
        fn get_secret(&self, service: &str, username: &str) -> Result<Option<Vec<u8>>, String> {
            let key = (service.to_string(), username.to_string());
            Ok(self
                .secrets
                .lock()
                .map_err(|error| error.to_string())?
                .get(&key)
                .cloned())
        }

        fn set_secret(&self, service: &str, username: &str, secret: &[u8]) -> Result<(), String> {
            let key = (service.to_string(), username.to_string());
            self.secrets
                .lock()
                .map_err(|error| error.to_string())?
                .insert(key, secret.to_vec());
            Ok(())
        }
    }

    #[test]
    fn signature_verification_detects_tampering() {
        let identity = Identity::generate();
        let signature = identity.sign(b"AWENET challenge");
        let public_key = identity.public_key_hex();
        let signature_hex = hex::encode(signature.to_bytes());
        assert!(Identity::verify(&public_key, b"AWENET challenge", &signature_hex).unwrap());
        assert!(!Identity::verify(&public_key, b"tampered", &signature_hex).unwrap());
    }

    #[test]
    fn created_identity_is_reused() {
        let store = MemoryStore::default();
        let first = create_with_store(&store).unwrap();
        let second = create_with_store(&store).unwrap();
        assert!(first.initialized);
        assert_eq!(first.public_key, second.public_key);
    }

    #[test]
    fn challenge_signature_verifies() {
        let store = MemoryStore::default();
        create_with_store(&store).unwrap();
        let proof = sign_challenge_with_store(&store, "challenge-123").unwrap();
        assert!(Identity::verify(&proof.public_key, b"challenge-123", &proof.signature).unwrap());
    }

    #[test]
    fn invalid_stored_seed_is_rejected() {
        let store = MemoryStore::default();
        store.set_secret(SERVICE, USERNAME, &[1, 2, 3]).unwrap();
        assert!(load_with_store(&store).is_err());
    }

}
