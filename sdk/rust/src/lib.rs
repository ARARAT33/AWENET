//! AWENET Universal Client SDK — Rust Reference Skeleton (Protocol v1.0)
//!
//! Note: This container does not include `rustc`/`cargo`. Run `cargo test`
//! in a Rust-enabled environment or inside the `AWENET-rust-newt` repository.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

pub const PROTOCOL_VERSION: &str = "1.0.0";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NegotiateRequest {
    #[serde(rename = "clientName")]
    pub client_name: String,
    #[serde(rename = "clientLanguage")]
    pub client_language: String,
    pub versions: Vec<String>,
    pub algorithms: Vec<String>,
    pub capabilities: Vec<String>,
}

/// Derive permanent AWENET AWE-ID and 4x4 colon-separated fingerprint from canonical sorted JWK JSON.
pub fn derive_awe_id_from_canonical_jwk(canonical_jwk_json: &str) -> (String, String) {
    let mut hasher = Sha256::new();
    hasher.update(canonical_jwk_json.as_bytes());
    let hex_digest = hex::encode(hasher.finalize());
    let awe_id = format!("awe_{}", &hex_digest[..24]);
    let fp = format!(
        "{}:{}:{}:{}",
        &hex_digest[0..4],
        &hex_digest[4..8],
        &hex_digest[8..12],
        &hex_digest[12..16]
    );
    (awe_id, fp)
}

/// Build the domain-separated Protocol v1.0 packet transcript.
pub fn build_packet_transcript(
    version: &str,
    packet_type: &str,
    sender_awe_id: &str,
    timestamp_ms: u64,
    nonce: &str,
    payload_sha256_hex: &str,
) -> String {
    format!(
        "AWENET/PKT/V1|{}|{}|{}|{}|{}|{}",
        version, packet_type, sender_awe_id, timestamp_ms, nonce, payload_sha256_hex
    )
}
