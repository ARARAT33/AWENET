//! Authenticated transport framing for Founder-signed User Registry snapshots.
//!
//! This stream reuses the bounded, chunked snapshot envelope and application
//! acknowledgement format from network_control_sync, but has its own stream
//! identifier and the User Registry's existing 64 MiB signed-file limit.

use crate::{
    network_control_sync::{self, NetworkControlSyncError},
    user_registry::MAX_USER_REGISTRY_FILE_BYTES,
};

pub const USER_REGISTRY_SYNC_STREAM: u32 = 205;
pub const MAX_USER_REGISTRY_SYNC_BYTES: usize = MAX_USER_REGISTRY_FILE_BYTES as usize;

pub use crate::network_control_sync::{
    CompletedSnapshot, NetworkControlSyncMessage as UserRegistrySyncMessage, SnapshotAck,
    SnapshotAckStatus, SnapshotAssembler, SnapshotChunk,
};

pub fn encode(message: &UserRegistrySyncMessage) -> Result<Vec<u8>, NetworkControlSyncError> {
    network_control_sync::encode(message)
}

pub fn decode(bytes: &[u8]) -> Result<UserRegistrySyncMessage, NetworkControlSyncError> {
    network_control_sync::decode(bytes)
}

pub fn chunk_snapshot(
    bytes: &[u8],
    sequence: u64,
    snapshot_digest: [u8; 32],
) -> Result<Vec<UserRegistrySyncMessage>, NetworkControlSyncError> {
    network_control_sync::chunk_snapshot_with_limit(
        bytes,
        sequence,
        snapshot_digest,
        MAX_USER_REGISTRY_SYNC_BYTES,
    )
}

pub fn new_assembler() -> Result<SnapshotAssembler, NetworkControlSyncError> {
    SnapshotAssembler::with_max_snapshot_bytes(MAX_USER_REGISTRY_SYNC_BYTES)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn user_registry_stream_uses_its_own_stream_id_and_registry_size_bound() {
        assert_eq!(USER_REGISTRY_SYNC_STREAM, 205);
        assert_eq!(MAX_USER_REGISTRY_SYNC_BYTES, 64 * 1024 * 1024);
        let assembler = new_assembler().unwrap();
        assert_eq!(assembler.pending_bytes(), 0);
    }

    #[test]
    fn user_registry_chunking_rejects_data_over_registry_bound() {
        let too_large = vec![0u8; MAX_USER_REGISTRY_SYNC_BYTES + 1];
        assert!(chunk_snapshot(&too_large, 1, [7; 32]).is_err());
    }
}
