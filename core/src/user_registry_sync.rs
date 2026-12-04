//! Bounded transport primitives for Founder-signed User Registry snapshots.
//!
//! The transport authenticates the peer at the network layer, while the signed
//! User Registry envelope remains the authority. Runtime delivery and applying
//! the completed bytes through `UserRegistryReplica` are deliberately separate
//! integration steps.

use crate::user_registry::{self, MAX_USER_REGISTRY_FILE_BYTES};
use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};
use thiserror::Error;

pub const USER_REGISTRY_SYNC_STREAM: u32 = 205;
pub const USER_REGISTRY_SYNC_VERSION: u16 = 1;
pub const MAX_SYNC_SNAPSHOT_BYTES: usize = 16 * 1024 * 1024;
pub const SYNC_CHUNK_BYTES: usize = 12 * 1024;
pub const MAX_SYNC_CHUNKS: usize =
    (MAX_SYNC_SNAPSHOT_BYTES + SYNC_CHUNK_BYTES - 1) / SYNC_CHUNK_BYTES;
pub const MAX_SYNC_MESSAGE_BYTES: usize = 64 * 1024;
const TRANSFER_TTL: Duration = Duration::from_secs(60);

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct SnapshotChunk {
    pub version: u16,
    pub sequence: u64,
    pub snapshot_digest: [u8; 32],
    pub transfer_digest: [u8; 32],
    pub total_bytes: u32,
    pub chunk_index: u16,
    pub chunk_count: u16,
    pub chunk_hex: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "type", content = "payload", rename_all = "snake_case")]
pub enum UserRegistrySyncMessage {
    SnapshotChunk(SnapshotChunk),
}

#[derive(Clone, Debug, PartialEq, Eq, Error)]
pub enum UserRegistrySyncError {
    #[error("User Registry sync message exceeds the maximum size")]
    MessageTooLarge,
    #[error("User Registry snapshot exceeds the sync transfer limit")]
    SnapshotTooLarge,
    #[error("User Registry snapshot is empty")]
    EmptySnapshot,
    #[error("unsupported User Registry sync message version")]
    InvalidVersion,
    #[error("malformed User Registry sync message: {0}")]
    Malformed(String),
    #[error("User Registry snapshot chunk metadata is invalid")]
    InvalidChunkMetadata,
    #[error("User Registry snapshot sender is not the pinned Founder")]
    UnauthorizedSender,
    #[error("User Registry snapshot transfer is older than the active partial transfer")]
    StaleTransfer,
    #[error("conflicting User Registry snapshot transfers share one sequence")]
    SnapshotEquivocation,
    #[error("a repeated User Registry snapshot chunk has different bytes")]
    ConflictingChunk,
    #[error("User Registry snapshot transfer digest does not match its bytes")]
    TransferDigestMismatch,
    #[error("User Registry snapshot metadata does not match the Founder-signed envelope")]
    SnapshotMetadataMismatch,
    #[error("invalid User Registry snapshot: {0}")]
    Registry(String),
}

pub fn encode(message: &UserRegistrySyncMessage) -> Result<Vec<u8>, UserRegistrySyncError> {
    if !matches!(message, UserRegistrySyncMessage::SnapshotChunk(chunk) if chunk.version == USER_REGISTRY_SYNC_VERSION)
    {
        return Err(UserRegistrySyncError::InvalidVersion);
    }
    let bytes = serde_json::to_vec(message)
        .map_err(|error| UserRegistrySyncError::Malformed(error.to_string()))?;
    if bytes.len() > MAX_SYNC_MESSAGE_BYTES {
        return Err(UserRegistrySyncError::MessageTooLarge);
    }
    Ok(bytes)
}

pub fn decode(bytes: &[u8]) -> Result<UserRegistrySyncMessage, UserRegistrySyncError> {
    if bytes.len() > MAX_SYNC_MESSAGE_BYTES {
        return Err(UserRegistrySyncError::MessageTooLarge);
    }
    let message: UserRegistrySyncMessage = serde_json::from_slice(bytes)
        .map_err(|error| UserRegistrySyncError::Malformed(error.to_string()))?;
    if !matches!(&message, UserRegistrySyncMessage::SnapshotChunk(chunk) if chunk.version == USER_REGISTRY_SYNC_VERSION)
    {
        return Err(UserRegistrySyncError::InvalidVersion);
    }
    Ok(message)
}

pub fn chunk_snapshot(
    bytes: &[u8],
    sequence: u64,
    snapshot_digest: [u8; 32],
) -> Result<Vec<UserRegistrySyncMessage>, UserRegistrySyncError> {
    if bytes.is_empty() {
        return Err(UserRegistrySyncError::EmptySnapshot);
    }
    if bytes.len() > MAX_SYNC_SNAPSHOT_BYTES || bytes.len() as u64 > MAX_USER_REGISTRY_FILE_BYTES {
        return Err(UserRegistrySyncError::SnapshotTooLarge);
    }
    let chunk_count = bytes.len().div_ceil(SYNC_CHUNK_BYTES);
    if chunk_count == 0 || chunk_count > MAX_SYNC_CHUNKS {
        return Err(UserRegistrySyncError::InvalidChunkMetadata);
    }
    let transfer_digest = *blake3::hash(bytes).as_bytes();
    let total_bytes =
        u32::try_from(bytes.len()).map_err(|_| UserRegistrySyncError::SnapshotTooLarge)?;
    bytes
        .chunks(SYNC_CHUNK_BYTES)
        .enumerate()
        .map(|(index, chunk)| {
            let message = UserRegistrySyncMessage::SnapshotChunk(SnapshotChunk {
                version: USER_REGISTRY_SYNC_VERSION,
                sequence,
                snapshot_digest,
                transfer_digest,
                total_bytes,
                chunk_index: u16::try_from(index)
                    .map_err(|_| UserRegistrySyncError::InvalidChunkMetadata)?,
                chunk_count: u16::try_from(chunk_count)
                    .map_err(|_| UserRegistrySyncError::InvalidChunkMetadata)?,
                chunk_hex: hex::encode(chunk),
            });
            encode(&message)?;
            Ok(message)
        })
        .collect()
}

pub fn verify_snapshot_metadata(
    bytes: &[u8],
    sequence: u64,
    snapshot_digest: [u8; 32],
    trusted_founder_public_key: &[u8; 32],
) -> Result<(), UserRegistrySyncError> {
    let registry = user_registry::load_verified_bytes(bytes, trusted_founder_public_key)
        .map_err(|error| UserRegistrySyncError::Registry(error.to_string()))?;
    if registry.sequence() != sequence || *blake3::hash(bytes).as_bytes() != snapshot_digest {
        return Err(UserRegistrySyncError::SnapshotMetadataMismatch);
    }
    Ok(())
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CompletedSnapshot {
    pub sequence: u64,
    pub snapshot_digest: [u8; 32],
    pub bytes: Vec<u8>,
}

struct PendingSnapshot {
    sequence: u64,
    snapshot_digest: [u8; 32],
    transfer_digest: [u8; 32],
    total_bytes: usize,
    chunk_count: usize,
    chunks: Vec<Option<Vec<u8>>>,
    received_bytes: usize,
    last_updated: Instant,
}

#[derive(Default)]
pub struct SnapshotAssembler {
    pending: Option<PendingSnapshot>,
}

impl SnapshotAssembler {
    pub fn pending_bytes(&self) -> usize {
        self.pending
            .as_ref()
            .map(|value| value.received_bytes)
            .unwrap_or(0)
    }

    pub fn expire_if_stale(&mut self, now: Instant) -> bool {
        if self
            .pending
            .as_ref()
            .is_some_and(|value| now.saturating_duration_since(value.last_updated) > TRANSFER_TTL)
        {
            self.pending = None;
            true
        } else {
            false
        }
    }

    pub fn push_chunk(
        &mut self,
        sender: &[u8; 32],
        expected_founder: &[u8; 32],
        chunk: &SnapshotChunk,
        now: Instant,
    ) -> Result<Option<CompletedSnapshot>, UserRegistrySyncError> {
        if sender != expected_founder {
            return Err(UserRegistrySyncError::UnauthorizedSender);
        }
        if chunk.version != USER_REGISTRY_SYNC_VERSION {
            return Err(UserRegistrySyncError::InvalidVersion);
        }
        let total_bytes = usize::try_from(chunk.total_bytes)
            .map_err(|_| UserRegistrySyncError::InvalidChunkMetadata)?;
        let chunk_count = usize::from(chunk.chunk_count);
        let chunk_index = usize::from(chunk.chunk_index);
        if total_bytes == 0
            || total_bytes > MAX_SYNC_SNAPSHOT_BYTES
            || total_bytes as u64 > MAX_USER_REGISTRY_FILE_BYTES
            || chunk_count == 0
            || chunk_count > MAX_SYNC_CHUNKS
            || chunk_index >= chunk_count
        {
            return Err(UserRegistrySyncError::InvalidChunkMetadata);
        }
        let bytes = hex::decode(&chunk.chunk_hex)
            .map_err(|_| UserRegistrySyncError::InvalidChunkMetadata)?;
        if bytes.is_empty() || bytes.len() > SYNC_CHUNK_BYTES {
            return Err(UserRegistrySyncError::InvalidChunkMetadata);
        }
        let expected_chunks = total_bytes.div_ceil(SYNC_CHUNK_BYTES);
        if chunk_count != expected_chunks
            || (chunk_index + 1 < chunk_count && bytes.len() != SYNC_CHUNK_BYTES)
            || (chunk_index + 1 == chunk_count
                && bytes.len() != total_bytes - SYNC_CHUNK_BYTES * (chunk_count - 1))
        {
            return Err(UserRegistrySyncError::InvalidChunkMetadata);
        }

        if let Some(active) = self.pending.as_ref() {
            if active.sequence != chunk.sequence {
                if chunk.sequence < active.sequence {
                    return Err(UserRegistrySyncError::StaleTransfer);
                }
                return Err(UserRegistrySyncError::SnapshotEquivocation);
            }
            if active.snapshot_digest != chunk.snapshot_digest
                || active.transfer_digest != chunk.transfer_digest
                || active.total_bytes != total_bytes
                || active.chunk_count != chunk_count
            {
                return Err(UserRegistrySyncError::SnapshotEquivocation);
            }
        } else {
            self.pending = Some(PendingSnapshot {
                sequence: chunk.sequence,
                snapshot_digest: chunk.snapshot_digest,
                transfer_digest: chunk.transfer_digest,
                total_bytes,
                chunk_count,
                chunks: vec![None; chunk_count],
                received_bytes: 0,
                last_updated: now,
            });
        }

        let active = self.pending.as_mut().expect("pending transfer installed");
        active.last_updated = now;
        if let Some(existing) = active.chunks[chunk_index].as_ref() {
            if existing != &bytes {
                return Err(UserRegistrySyncError::ConflictingChunk);
            }
            return Ok(None);
        }
        active.received_bytes += bytes.len();
        active.chunks[chunk_index] = Some(bytes);
        if active.received_bytes != active.total_bytes || active.chunks.iter().any(Option::is_none)
        {
            return Ok(None);
        }
        let mut assembled = Vec::with_capacity(active.total_bytes);
        for value in &active.chunks {
            assembled.extend_from_slice(value.as_ref().expect("checked above"));
        }
        if *blake3::hash(&assembled).as_bytes() != active.transfer_digest {
            self.pending = None;
            return Err(UserRegistrySyncError::TransferDigestMismatch);
        }
        let completed = CompletedSnapshot {
            sequence: active.sequence,
            snapshot_digest: active.snapshot_digest,
            bytes: assembled,
        };
        self.pending = None;
        Ok(Some(completed))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        identity::{Identity, Username},
        user_registry,
    };
    use std::time::Instant;

    fn identity(name: &str) -> Identity {
        Identity::generate(Username::new(name).unwrap())
    }

    #[test]
    fn chunks_round_trip_and_bind_signed_registry_metadata() {
        let founder = identity("sync-founder");
        let registry = user_registry::UserRegistry::new(&founder, 1);
        let path = std::env::temp_dir().join(format!("awenet-sync-{}.json", std::process::id()));
        user_registry::save(&path, &registry, &founder).unwrap();
        let bytes = std::fs::read(&path).unwrap();
        let digest = *blake3::hash(&bytes).as_bytes();
        verify_snapshot_metadata(
            &bytes,
            registry.sequence(),
            digest,
            &founder.public.public_key,
        )
        .unwrap();
        let messages = chunk_snapshot(&bytes, registry.sequence(), digest).unwrap();
        let mut assembler = SnapshotAssembler::default();
        let sender = founder.public.public_key;
        let mut completed = None;
        for message in messages {
            let encoded = encode(&message).unwrap();
            let decoded = decode(&encoded).unwrap();
            let UserRegistrySyncMessage::SnapshotChunk(chunk) = decoded;
            completed = assembler
                .push_chunk(&sender, &sender, &chunk, Instant::now())
                .unwrap()
                .or(completed);
        }
        assert_eq!(completed.unwrap().bytes, bytes);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn assembler_rejects_wrong_sender_and_same_sequence_fork() {
        let founder = identity("sync-founder");
        let other = identity("sync-other");
        let chunk = SnapshotChunk {
            version: USER_REGISTRY_SYNC_VERSION,
            sequence: 2,
            snapshot_digest: [1; 32],
            transfer_digest: [2; 32],
            chunk_index: 1,
            total_bytes: 12_289,
            chunk_count: 2,
            chunk_hex: "00".into(),
        };
        let mut assembler = SnapshotAssembler::default();
        assert_eq!(
            assembler
                .push_chunk(
                    &other.public.public_key,
                    &founder.public.public_key,
                    &chunk,
                    Instant::now()
                )
                .unwrap_err(),
            UserRegistrySyncError::UnauthorizedSender
        );
        assembler
            .push_chunk(
                &founder.public.public_key,
                &founder.public.public_key,
                &chunk,
                Instant::now(),
            )
            .unwrap();
        let mut fork = chunk.clone();
        fork.snapshot_digest = [3; 32];
        assert_eq!(
            assembler
                .push_chunk(
                    &founder.public.public_key,
                    &founder.public.public_key,
                    &fork,
                    Instant::now()
                )
                .unwrap_err(),
            UserRegistrySyncError::SnapshotEquivocation
        );
    }
}
