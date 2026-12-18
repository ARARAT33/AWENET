//! Local Ed25519 identity backed by the operating system credential store.
//! Private key bytes are never returned to the frontend, persisted in SQLite,
//! or included in logs/status output.

use ed25519_dalek::{Signature, Signer, SigningKey, Verifier, VerifyingKey};
use rand::rngs::OsRng;
use serde::Serialize;

const SERVICE: &str = "AWENET";
const ACCOUNT: &str = "default";
const PEER_PROOF_DOMAIN: &[u8] = b"AWENET/P2P/IDENTITY-PROOF/V1\0";
const MAX_CHALLENGE_BYTES: usize = 256;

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


/// Build the libp2p Ed25519 key from the same OS-protected seed.
/// The keypair is passed only to the native transport and never serialized.
pub(crate) fn libp2p_keypair() -> Result<libp2p::identity::Keypair, String> {
    let key = load_signing_key()?;
    libp2p::identity::Keypair::ed25519_from_bytes(key.to_bytes())
        .map_err(|_| "stored identity could not initialize the P2P keypair".to_string())
}

/// Sign a bounded, domain-separated challenge for a future authenticated peer handshake.
/// The private key remains inside this module and the OS credential store.
pub fn sign_peer_challenge(challenge: &[u8]) -> Result<(IdentityPublic, Vec<u8>), String> {
    if challenge.is_empty() || challenge.len() > MAX_CHALLENGE_BYTES {
        return Err("peer challenge must contain 1 to 256 bytes".to_string());
    }
    let key = load_signing_key()?;
    let mut transcript = Vec::with_capacity(PEER_PROOF_DOMAIN.len() + challenge.len());
    transcript.extend_from_slice(PEER_PROOF_DOMAIN);
    transcript.extend_from_slice(challenge);
    let signature = key.sign(&transcript);
    Ok((public_metadata(&key), signature.to_bytes().to_vec()))
}

/// Verify a peer proof. Callers must still apply trust/pinning policy to the public key.
pub fn verify_peer_challenge(
    public_key: &[u8],
    challenge: &[u8],
    signature: &[u8],
) -> Result<bool, String> {
    if challenge.is_empty() || challenge.len() > MAX_CHALLENGE_BYTES {
        return Err("peer challenge must contain 1 to 256 bytes".to_string());
    }
    let public_bytes: [u8; 32] = public_key
        .try_into()
        .map_err(|_| "peer public key must be 32 bytes".to_string())?;
    let verifying_key = VerifyingKey::from_bytes(&public_bytes)
        .map_err(|_| "peer public key is invalid".to_string())?;
    let signature = Signature::from_slice(signature)
        .map_err(|_| "peer signature is invalid".to_string())?;
    let mut transcript = Vec::with_capacity(PEER_PROOF_DOMAIN.len() + challenge.len());
    transcript.extend_from_slice(PEER_PROOF_DOMAIN);
    transcript.extend_from_slice(challenge);
    Ok(verifying_key.verify(&transcript, &signature).is_ok())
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

    #[test]
    fn peer_challenge_signature_verifies_and_is_bound_to_challenge() {
        let key = SigningKey::from_bytes(&[9u8; 32]);
        let challenge = b"random-peer-challenge";
        let mut transcript = PEER_PROOF_DOMAIN.to_vec();
        transcript.extend_from_slice(challenge);
        let signature = key.sign(&transcript);
        assert!(verify_peer_challenge(
            &key.verifying_key().to_bytes(),
            challenge,
            &signature.to_bytes()
        ).unwrap());

        assert!(!verify_peer_challenge(
            &key.verifying_key().to_bytes(),
            b"different-challenge",
            &signature.to_bytes()
        ).unwrap());
    }

    #[test]
    fn rejects_malformed_peer_proof_inputs() {
        let challenge = b"bounded-challenge";
        assert!(verify_peer_challenge(&[0u8; 31], challenge, &[0u8; 64]).is_err());
        assert!(verify_peer_challenge(&[0u8; 32], challenge, &[0u8; 63]).is_err());
    }

    #[test]
    fn rejects_empty_and_oversized_challenges() {
        assert!(sign_peer_challenge(&[]).is_err());
        assert!(sign_peer_challenge(&vec![0u8; MAX_CHALLENGE_BYTES + 1]).is_err());
    }
}
