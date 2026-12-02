//! Durable follower-side anti-rollback state for Founder-signed User Registry snapshots.
//!
//! A Founder signature authenticates a snapshot but does not stop replay of an
//! older, still-valid snapshot. This module binds the accepted sequence and
//! exact envelope digest to two independent local-Node-signed anchors.
//! Network transport and HTTP publication are separate integration steps.

use crate::{
    identity::{AweId, Identity},
    user_registry::{self, UserRegistry, UserRegistryError, MAX_USER_REGISTRY_FILE_BYTES},
};
use serde::{Deserialize, Serialize};
use std::{fs::File, io::Read, path::Path};
use thiserror::Error;

pub const USER_REGISTRY_REPLICA_CHECKPOINT_VERSION: u16 = 1;
const MAX_ANCHOR_FILE_BYTES: u64 = 4 * 1024;
const CHECKPOINT_CONTEXT: &[u8] = b"AWENET-USER-REGISTRY-CHECKPOINT/v1\0";
const MARKER_CONTEXT: &[u8] = b"AWENET-USER-REGISTRY-BOOTSTRAP-MARKER/v1\0";

#[derive(Clone, Debug, PartialEq, Eq, Error)]
pub enum UserRegistryReplicaError {
    #[error("Founder-signed User Registry snapshot is invalid: {0}")]
    Registry(#[from] UserRegistryError),
    #[error("User Registry belongs to another Founder")]
    WrongFounder,
    #[error("User Registry replica checkpoint belongs to another local Node")]
    WrongNode,
    #[error(
        "User Registry replica checkpoint is missing; explicitly bootstrap this follower once"
    )]
    CheckpointMissing,
    #[error("User Registry bootstrap marker exists without its checkpoint; refusing implicit re-bootstrap")]
    CheckpointBootstrapConsumed,
    #[error("User Registry replica checkpoint or bootstrap marker is inconsistent")]
    InvalidCheckpoint,
    #[error("User Registry snapshot is older than the accepted replica state")]
    StaleSnapshot,
    #[error("different Founder-signed User Registry snapshots share one sequence")]
    SnapshotEquivocation,
    #[error("User Registry replica anchor exceeds its maximum file size")]
    AnchorTooLarge,
    #[error("User Registry checkpoint and bootstrap marker paths must be different")]
    AnchorPathCollision,
    #[error("User Registry replica serialization failed: {0}")]
    Serialization(String),
    #[error("User Registry replica storage failed: {0}")]
    Io(String),
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
struct AnchorPayload {
    version: u16,
    founder_awe_id: String,
    founder_public_key: [u8; 32],
    node_awe_id: String,
    node_public_key: [u8; 32],
    sequence: u64,
    snapshot_digest: [u8; 32],
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct SignedAnchorFile {
    payload: String,
    #[serde(with = "crate::serde_bytes_64")]
    signature: [u8; 64],
}

/// A follower's currently accepted, Founder-verified User Registry.
/// Private fields prevent callers from manufacturing a trusted replica.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UserRegistryReplica {
    registry: UserRegistry,
    snapshot_digest: [u8; 32],
}

impl UserRegistryReplica {
    /// Loads a signed snapshot and checks it against this Node's durable
    /// anti-rollback anchors. First enrollment requires explicit bootstrap.
    ///
    /// If the marker exists but the checkpoint is missing, startup fails
    /// closed. If one anchor is older, the higher valid anchor is used and
    /// the lagging anchor is repaired only after the snapshot matches it.
    pub fn load(
        snapshot_path: &Path,
        checkpoint_path: &Path,
        trusted_founder_public_key: &[u8; 32],
        local_node_identity: &Identity,
        allow_checkpoint_bootstrap: bool,
    ) -> Result<Self, UserRegistryReplicaError> {
        let snapshot_bytes = read_required_bounded(snapshot_path, MAX_USER_REGISTRY_FILE_BYTES)?;
        let candidate = verify_snapshot(&snapshot_bytes, trusted_founder_public_key)?;
        let marker_path = checked_marker_path(checkpoint_path)?;
        let marker = load_anchor(
            &marker_path,
            MARKER_CONTEXT,
            trusted_founder_public_key,
            local_node_identity,
        )?;
        let checkpoint = load_anchor(
            checkpoint_path,
            CHECKPOINT_CONTEXT,
            trusted_founder_public_key,
            local_node_identity,
        )?;

        let Some(checkpoint) = checkpoint else {
            if marker.is_some() {
                return Err(UserRegistryReplicaError::CheckpointBootstrapConsumed);
            }
            if !allow_checkpoint_bootstrap {
                return Err(UserRegistryReplicaError::CheckpointMissing);
            }

            let payload = anchor_payload(
                &candidate.registry,
                &candidate.digest,
                trusted_founder_public_key,
                local_node_identity,
            )?;
            // If this marker is written but checkpoint creation is interrupted,
            // a later startup cannot silently enroll again.
            save_anchor(&marker_path, &payload, MARKER_CONTEXT, local_node_identity)?;
            save_anchor(
                checkpoint_path,
                &payload,
                CHECKPOINT_CONTEXT,
                local_node_identity,
            )?;
            return Ok(Self {
                registry: candidate.registry,
                snapshot_digest: candidate.digest,
            });
        };

        let (high_sequence, high_digest) = checkpoint_high_water(&checkpoint, marker.as_ref())?;
        validate_candidate_high_water(&candidate, high_sequence, &high_digest)?;

        let expected_payload = anchor_payload(
            &candidate.registry,
            &candidate.digest,
            trusted_founder_public_key,
            local_node_identity,
        )?;
        let marker_matches = marker.as_ref() == Some(&expected_payload);
        let checkpoint_matches = checkpoint == expected_payload;

        // The marker is advanced first so it can repair a lagging checkpoint.
        if !marker_matches {
            save_anchor(
                &marker_path,
                &expected_payload,
                MARKER_CONTEXT,
                local_node_identity,
            )?;
        }
        if !checkpoint_matches {
            save_anchor(
                checkpoint_path,
                &expected_payload,
                CHECKPOINT_CONTEXT,
                local_node_identity,
            )?;
        }

        Ok(Self {
            registry: candidate.registry,
            snapshot_digest: candidate.digest,
        })
    }

    /// Applies a newer Founder-signed snapshot. The marker is advanced before
    /// the snapshot file and checkpoint. A crash therefore fails closed rather
    /// than accepting an older signed registry. Memory changes only after all
    /// durable writes succeed.
    pub fn apply_snapshot_bytes(
        &mut self,
        snapshot_path: &Path,
        snapshot_bytes: &[u8],
        checkpoint_path: &Path,
        trusted_founder_public_key: &[u8; 32],
        local_node_identity: &Identity,
    ) -> Result<bool, UserRegistryReplicaError> {
        let candidate = verify_snapshot(snapshot_bytes, trusted_founder_public_key)?;
        let expected_founder = AweId::from_public_key(trusted_founder_public_key).to_hex();
        if candidate.registry.founder_awe_id() != self.registry.founder_awe_id()
            || candidate.registry.founder_awe_id() != expected_founder
        {
            return Err(UserRegistryReplicaError::WrongFounder);
        }

        let marker_path = marker_path(checkpoint_path);
        let marker = load_anchor(
            &marker_path,
            MARKER_CONTEXT,
            trusted_founder_public_key,
            local_node_identity,
        )?;
        let checkpoint = load_anchor(
            checkpoint_path,
            CHECKPOINT_CONTEXT,
            trusted_founder_public_key,
            local_node_identity,
        )?;
        let Some(checkpoint) = checkpoint else {
            return if marker.is_some() {
                Err(UserRegistryReplicaError::CheckpointBootstrapConsumed)
            } else {
                Err(UserRegistryReplicaError::CheckpointMissing)
            };
        };

        let (high_sequence, high_digest) = checkpoint_high_water(&checkpoint, marker.as_ref())?;
        if self.registry.sequence() != high_sequence || self.snapshot_digest != high_digest {
            return Err(UserRegistryReplicaError::InvalidCheckpoint);
        }
        validate_candidate_high_water(&candidate, high_sequence, &high_digest)?;

        if candidate.registry.sequence() == self.registry.sequence() {
            if candidate.registry != self.registry || candidate.digest != self.snapshot_digest {
                return Err(UserRegistryReplicaError::SnapshotEquivocation);
            }
            return Ok(false);
        }

        let payload = anchor_payload(
            &candidate.registry,
            &candidate.digest,
            trusted_founder_public_key,
            local_node_identity,
        )?;

        // If snapshot publication fails after this write, the old snapshot is
        // rejected on restart and the follower must fetch the current state.
        save_anchor(&marker_path, &payload, MARKER_CONTEXT, local_node_identity)?;
        crate::storage::save_manifest(snapshot_path, snapshot_bytes)
            .map_err(|error| UserRegistryReplicaError::Io(error.to_string()))?;
        save_anchor(
            checkpoint_path,
            &payload,
            CHECKPOINT_CONTEXT,
            local_node_identity,
        )?;

        self.registry = candidate.registry;
        self.snapshot_digest = candidate.digest;
        Ok(true)
    }

    pub fn registry(&self) -> &UserRegistry {
        &self.registry
    }

    pub fn sequence(&self) -> u64 {
        self.registry.sequence()
    }

    pub fn snapshot_digest(&self) -> &[u8; 32] {
        &self.snapshot_digest
    }

    pub fn into_registry(self) -> UserRegistry {
        self.registry
    }
}

struct VerifiedSnapshot {
    registry: UserRegistry,
    digest: [u8; 32],
}

fn verify_snapshot(
    bytes: &[u8],
    trusted_founder_public_key: &[u8; 32],
) -> Result<VerifiedSnapshot, UserRegistryReplicaError> {
    let registry = user_registry::load_verified_bytes(bytes, trusted_founder_public_key)?;
    let digest = *blake3::hash(bytes).as_bytes();
    Ok(VerifiedSnapshot { registry, digest })
}

fn validate_candidate_high_water(
    candidate: &VerifiedSnapshot,
    high_sequence: u64,
    high_digest: &[u8; 32],
) -> Result<(), UserRegistryReplicaError> {
    if candidate.registry.sequence() < high_sequence {
        return Err(UserRegistryReplicaError::StaleSnapshot);
    }
    if candidate.registry.sequence() == high_sequence && candidate.digest != *high_digest {
        return Err(UserRegistryReplicaError::SnapshotEquivocation);
    }
    Ok(())
}

fn anchor_payload(
    registry: &UserRegistry,
    snapshot_digest: &[u8; 32],
    trusted_founder_public_key: &[u8; 32],
    local_node_identity: &Identity,
) -> Result<AnchorPayload, UserRegistryReplicaError> {
    let founder_awe_id = AweId::from_public_key(trusted_founder_public_key).to_hex();
    if registry.founder_awe_id() != founder_awe_id {
        return Err(UserRegistryReplicaError::WrongFounder);
    }
    Ok(AnchorPayload {
        version: USER_REGISTRY_REPLICA_CHECKPOINT_VERSION,
        founder_awe_id,
        founder_public_key: *trusted_founder_public_key,
        node_awe_id: local_node_identity.public.awe_id.to_hex(),
        node_public_key: local_node_identity.public.public_key,
        sequence: registry.sequence(),
        snapshot_digest: *snapshot_digest,
    })
}

fn marker_path(checkpoint_path: &Path) -> std::path::PathBuf {
    checkpoint_path.with_extension("bootstrap.json")
}

fn checked_marker_path(
    checkpoint_path: &Path,
) -> Result<std::path::PathBuf, UserRegistryReplicaError> {
    let marker = marker_path(checkpoint_path);
    let checkpoint_uses_marker_suffix = checkpoint_path
        .file_name()
        .and_then(|name| name.to_str())
        .map(|name| name == "bootstrap.json" || name.ends_with(".bootstrap.json"))
        .unwrap_or(false);
    if marker.as_path() == checkpoint_path || checkpoint_uses_marker_suffix {
        return Err(UserRegistryReplicaError::AnchorPathCollision);
    }
    Ok(marker)
}

fn checkpoint_high_water(
    checkpoint: &AnchorPayload,
    marker: Option<&AnchorPayload>,
) -> Result<(u64, [u8; 32]), UserRegistryReplicaError> {
    let Some(marker) = marker else {
        return Ok((checkpoint.sequence, checkpoint.snapshot_digest));
    };
    match marker.sequence.cmp(&checkpoint.sequence) {
        std::cmp::Ordering::Equal => {
            if marker.snapshot_digest != checkpoint.snapshot_digest {
                return Err(UserRegistryReplicaError::InvalidCheckpoint);
            }
            Ok((checkpoint.sequence, checkpoint.snapshot_digest))
        }
        std::cmp::Ordering::Greater => Ok((marker.sequence, marker.snapshot_digest)),
        std::cmp::Ordering::Less => Ok((checkpoint.sequence, checkpoint.snapshot_digest)),
    }
}

fn anchor_signing_bytes(
    context: &[u8],
    payload: &str,
) -> Result<Vec<u8>, UserRegistryReplicaError> {
    let payload_len =
        u64::try_from(payload.len()).map_err(|_| UserRegistryReplicaError::AnchorTooLarge)?;
    let mut bytes = Vec::with_capacity(context.len() + 8 + payload.len());
    bytes.extend_from_slice(context);
    bytes.extend_from_slice(&payload_len.to_be_bytes());
    bytes.extend_from_slice(payload.as_bytes());
    Ok(bytes)
}

fn save_anchor(
    path: &Path,
    payload: &AnchorPayload,
    context: &[u8],
    local_node_identity: &Identity,
) -> Result<(), UserRegistryReplicaError> {
    let payload_json = serde_json::to_string(payload)
        .map_err(|error| UserRegistryReplicaError::Serialization(error.to_string()))?;
    let signing_bytes = anchor_signing_bytes(context, &payload_json)?;
    let envelope = SignedAnchorFile {
        payload: payload_json,
        signature: local_node_identity.sign(&signing_bytes),
    };
    let encoded = serde_json::to_vec_pretty(&envelope)
        .map_err(|error| UserRegistryReplicaError::Serialization(error.to_string()))?;
    if encoded.len() as u64 > MAX_ANCHOR_FILE_BYTES {
        return Err(UserRegistryReplicaError::AnchorTooLarge);
    }
    crate::storage::save_manifest(path, &encoded)
        .map_err(|error| UserRegistryReplicaError::Io(error.to_string()))
}

fn load_anchor(
    path: &Path,
    context: &[u8],
    trusted_founder_public_key: &[u8; 32],
    local_node_identity: &Identity,
) -> Result<Option<AnchorPayload>, UserRegistryReplicaError> {
    let Some(bytes) = read_optional_bounded(path, MAX_ANCHOR_FILE_BYTES)? else {
        return Ok(None);
    };
    let envelope: SignedAnchorFile = serde_json::from_slice(&bytes)
        .map_err(|error| UserRegistryReplicaError::Serialization(error.to_string()))?;
    let signing_bytes = anchor_signing_bytes(context, &envelope.payload)?;
    if !Identity::verify(
        &local_node_identity.public.public_key,
        &signing_bytes,
        &envelope.signature,
    ) {
        return Err(UserRegistryReplicaError::InvalidCheckpoint);
    }
    let payload: AnchorPayload = serde_json::from_str(&envelope.payload)
        .map_err(|error| UserRegistryReplicaError::Serialization(error.to_string()))?;
    if payload.version != USER_REGISTRY_REPLICA_CHECKPOINT_VERSION {
        return Err(UserRegistryReplicaError::InvalidCheckpoint);
    }
    let expected_founder_awe_id = AweId::from_public_key(trusted_founder_public_key).to_hex();
    if payload.founder_awe_id != expected_founder_awe_id
        || payload.founder_public_key != *trusted_founder_public_key
    {
        return Err(UserRegistryReplicaError::WrongFounder);
    }
    if payload.node_awe_id != local_node_identity.public.awe_id.to_hex()
        || payload.node_public_key != local_node_identity.public.public_key
        || payload.sequence == 0
    {
        return Err(UserRegistryReplicaError::WrongNode);
    }
    Ok(Some(payload))
}

fn read_required_bounded(path: &Path, limit: u64) -> Result<Vec<u8>, UserRegistryReplicaError> {
    read_optional_bounded(path, limit)?.ok_or_else(|| {
        UserRegistryReplicaError::Io(format!(
            "required snapshot does not exist: {}",
            path.display()
        ))
    })
}

fn read_optional_bounded(
    path: &Path,
    limit: u64,
) -> Result<Option<Vec<u8>>, UserRegistryReplicaError> {
    let file = match File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(UserRegistryReplicaError::Io(error.to_string())),
    };
    let size = file
        .metadata()
        .map_err(|error| UserRegistryReplicaError::Io(error.to_string()))?
        .len();
    if size > limit {
        return Err(if limit == MAX_ANCHOR_FILE_BYTES {
            UserRegistryReplicaError::AnchorTooLarge
        } else {
            UserRegistryReplicaError::Registry(UserRegistryError::StoreTooLarge)
        });
    }
    let mut bytes = Vec::new();
    file.take(limit.saturating_add(1))
        .read_to_end(&mut bytes)
        .map_err(|error| UserRegistryReplicaError::Io(error.to_string()))?;
    if bytes.len() as u64 > limit {
        return Err(if limit == MAX_ANCHOR_FILE_BYTES {
            UserRegistryReplicaError::AnchorTooLarge
        } else {
            UserRegistryReplicaError::Registry(UserRegistryError::StoreTooLarge)
        });
    }
    Ok(Some(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::identity::Username;
    use std::{
        fs,
        sync::atomic::{AtomicU64, Ordering},
    };

    static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

    fn identity(name: &str) -> Identity {
        Identity::generate(Username::new(name).unwrap())
    }

    fn temporary_path(label: &str) -> std::path::PathBuf {
        std::env::temp_dir().join(format!(
            "awenet-user-registry-replica-{label}-{}-{}.json",
            std::process::id(),
            TEMP_COUNTER.fetch_add(1, Ordering::Relaxed)
        ))
    }

    fn signed_snapshot(registry: &UserRegistry, founder: &Identity) -> Vec<u8> {
        let path = temporary_path("source");
        user_registry::save(&path, registry, founder).unwrap();
        let bytes = fs::read(&path).unwrap();
        let _ = fs::remove_file(path);
        bytes
    }

    fn register(registry: &mut UserRegistry, user: &Identity, username: &str, at: u64) {
        let message = UserRegistry::registration_message(username, &user.public.public_key);
        registry
            .register(username, &user.public.public_key, &user.sign(&message), at)
            .unwrap();
    }

    #[test]
    fn checkpoint_and_marker_paths_must_not_alias() {
        let path = Path::new("user-registry.bootstrap.json");
        assert_eq!(
            checked_marker_path(path),
            Err(UserRegistryReplicaError::AnchorPathCollision)
        );
    }

    #[test]
    fn follower_requires_explicit_checkpoint_bootstrap() {
        let founder = identity("replica-founder");
        let follower = identity("replica-follower");
        let registry = UserRegistry::new(&founder, 1);
        let snapshot_path = temporary_path("bootstrap-snapshot");
        let checkpoint_path = temporary_path("bootstrap-checkpoint");
        fs::write(&snapshot_path, signed_snapshot(&registry, &founder)).unwrap();

        assert_eq!(
            UserRegistryReplica::load(
                &snapshot_path,
                &checkpoint_path,
                &founder.public.public_key,
                &follower,
                false,
            )
            .unwrap_err(),
            UserRegistryReplicaError::CheckpointMissing
        );

        let replica = UserRegistryReplica::load(
            &snapshot_path,
            &checkpoint_path,
            &founder.public.public_key,
            &follower,
            true,
        )
        .unwrap();
        assert_eq!(replica.sequence(), 1);
        assert!(checkpoint_path.exists());
        assert!(marker_path(&checkpoint_path).exists());

        let restored = UserRegistryReplica::load(
            &snapshot_path,
            &checkpoint_path,
            &founder.public.public_key,
            &follower,
            false,
        )
        .unwrap();
        assert_eq!(restored, replica);

        let _ = fs::remove_file(snapshot_path);
        let _ = fs::remove_file(&checkpoint_path);
        let _ = fs::remove_file(marker_path(&checkpoint_path));
    }

    #[test]
    fn newer_snapshot_is_durable_and_signed_rollback_is_rejected_after_restart() {
        let founder = identity("replica-founder");
        let follower = identity("replica-follower");
        let user = identity("replica-user");
        let mut registry = UserRegistry::new(&founder, 1);
        let old_snapshot = signed_snapshot(&registry, &founder);
        let snapshot_path = temporary_path("rollback-snapshot");
        let checkpoint_path = temporary_path("rollback-checkpoint");
        fs::write(&snapshot_path, &old_snapshot).unwrap();

        let mut replica = UserRegistryReplica::load(
            &snapshot_path,
            &checkpoint_path,
            &founder.public.public_key,
            &follower,
            true,
        )
        .unwrap();

        register(&mut registry, &user, "replica-user", 2);
        let newer_snapshot = signed_snapshot(&registry, &founder);
        assert!(replica
            .apply_snapshot_bytes(
                &snapshot_path,
                &newer_snapshot,
                &checkpoint_path,
                &founder.public.public_key,
                &follower,
            )
            .unwrap());
        assert_eq!(replica.sequence(), 2);

        let restored = UserRegistryReplica::load(
            &snapshot_path,
            &checkpoint_path,
            &founder.public.public_key,
            &follower,
            false,
        )
        .unwrap();
        assert_eq!(restored.sequence(), 2);

        fs::write(&snapshot_path, old_snapshot).unwrap();
        assert_eq!(
            UserRegistryReplica::load(
                &snapshot_path,
                &checkpoint_path,
                &founder.public.public_key,
                &follower,
                false,
            )
            .unwrap_err(),
            UserRegistryReplicaError::StaleSnapshot
        );

        let _ = fs::remove_file(snapshot_path);
        let _ = fs::remove_file(&checkpoint_path);
        let _ = fs::remove_file(marker_path(&checkpoint_path));
    }

    #[test]
    fn same_sequence_founder_signed_forks_are_rejected() {
        let founder = identity("replica-founder");
        let follower = identity("replica-follower");
        let alice = identity("replica-alice");
        let bob = identity("replica-bob");
        let base = UserRegistry::new(&founder, 1);
        let mut first = base.clone();
        let mut second = base.clone();
        register(&mut first, &alice, "alice", 2);
        register(&mut second, &bob, "bob", 2);
        assert_eq!(first.sequence(), second.sequence());

        let snapshot_path = temporary_path("fork-snapshot");
        let checkpoint_path = temporary_path("fork-checkpoint");
        fs::write(&snapshot_path, signed_snapshot(&base, &founder)).unwrap();
        let mut replica = UserRegistryReplica::load(
            &snapshot_path,
            &checkpoint_path,
            &founder.public.public_key,
            &follower,
            true,
        )
        .unwrap();

        let first_bytes = signed_snapshot(&first, &founder);
        replica
            .apply_snapshot_bytes(
                &snapshot_path,
                &first_bytes,
                &checkpoint_path,
                &founder.public.public_key,
                &follower,
            )
            .unwrap();
        let second_bytes = signed_snapshot(&second, &founder);
        assert_eq!(
            replica
                .apply_snapshot_bytes(
                    &snapshot_path,
                    &second_bytes,
                    &checkpoint_path,
                    &founder.public.public_key,
                    &follower,
                )
                .unwrap_err(),
            UserRegistryReplicaError::SnapshotEquivocation
        );

        let _ = fs::remove_file(snapshot_path);
        let _ = fs::remove_file(&checkpoint_path);
        let _ = fs::remove_file(marker_path(&checkpoint_path));
    }

    #[test]
    fn independent_anchor_rollback_is_repaired_from_the_higher_anchor() {
        let founder = identity("replica-founder");
        let follower = identity("replica-follower");
        let user = identity("replica-user");
        let mut registry = UserRegistry::new(&founder, 1);
        let snapshot_path = temporary_path("anchor-snapshot");
        let checkpoint_path = temporary_path("anchor-checkpoint");
        fs::write(&snapshot_path, signed_snapshot(&registry, &founder)).unwrap();

        let mut replica = UserRegistryReplica::load(
            &snapshot_path,
            &checkpoint_path,
            &founder.public.public_key,
            &follower,
            true,
        )
        .unwrap();
        let old_checkpoint = fs::read(&checkpoint_path).unwrap();
        let old_marker = fs::read(marker_path(&checkpoint_path)).unwrap();

        register(&mut registry, &user, "replica-user", 2);
        let newer_snapshot = signed_snapshot(&registry, &founder);
        replica
            .apply_snapshot_bytes(
                &snapshot_path,
                &newer_snapshot,
                &checkpoint_path,
                &founder.public.public_key,
                &follower,
            )
            .unwrap();

        fs::write(&checkpoint_path, old_checkpoint).unwrap();
        let restored = UserRegistryReplica::load(
            &snapshot_path,
            &checkpoint_path,
            &founder.public.public_key,
            &follower,
            false,
        )
        .unwrap();
        assert_eq!(restored.sequence(), 2);

        fs::write(marker_path(&checkpoint_path), old_marker).unwrap();
        let restored_again = UserRegistryReplica::load(
            &snapshot_path,
            &checkpoint_path,
            &founder.public.public_key,
            &follower,
            false,
        )
        .unwrap();
        assert_eq!(restored_again.sequence(), 2);

        let _ = fs::remove_file(snapshot_path);
        let _ = fs::remove_file(&checkpoint_path);
        let _ = fs::remove_file(marker_path(&checkpoint_path));
    }

    #[test]
    fn consumed_bootstrap_marker_and_wrong_node_are_rejected() {
        let founder = identity("replica-founder");
        let follower = identity("replica-follower");
        let other_follower = identity("replica-other-follower");
        let registry = UserRegistry::new(&founder, 1);
        let snapshot_path = temporary_path("binding-snapshot");
        let checkpoint_path = temporary_path("binding-checkpoint");
        fs::write(&snapshot_path, signed_snapshot(&registry, &founder)).unwrap();

        UserRegistryReplica::load(
            &snapshot_path,
            &checkpoint_path,
            &founder.public.public_key,
            &follower,
            true,
        )
        .unwrap();

        assert_eq!(
            UserRegistryReplica::load(
                &snapshot_path,
                &checkpoint_path,
                &founder.public.public_key,
                &other_follower,
                false,
            )
            .unwrap_err(),
            UserRegistryReplicaError::InvalidCheckpoint
        );

        fs::remove_file(&checkpoint_path).unwrap();
        assert_eq!(
            UserRegistryReplica::load(
                &snapshot_path,
                &checkpoint_path,
                &founder.public.public_key,
                &follower,
                true,
            )
            .unwrap_err(),
            UserRegistryReplicaError::CheckpointBootstrapConsumed
        );

        let _ = fs::remove_file(snapshot_path);
        let _ = fs::remove_file(marker_path(&checkpoint_path));
    }
}
