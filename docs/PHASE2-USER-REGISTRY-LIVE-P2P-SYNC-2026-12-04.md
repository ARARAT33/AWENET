# Phase 2: Founder User Registry live P2P synchronization

Date: 2026-12-04

## What is wired into the product runtime

The product-mode Node now uses the same pinned Founder public key for Network Control and the AWEID User Registry.

- A local Founder Node continues to own and sign `users.json`.
- A follower Node loads `users.json` through `UserRegistryReplica`, verifying the Founder signature and its own durable checkpoint/marker.
- The Founder sends the signed registry to admitted peers over authenticated P2P stream **205**.
- The transfer is chunked, bounded by the existing 64 MiB User Registry file limit, and uses network-level delivery acknowledgements plus a separate application ACK tracker.
- A follower accepts chunks only from the AWEID derived from its pinned Founder public key.
- The follower verifies the signed envelope, sequence and exact BLAKE3 digest, then applies it through the durable replica. The application ACK is sent only after the durable apply succeeds.
- If the checkpoint mirror write fails after the snapshot and marker are durable, the live registry is updated to the already-committed replica, the ACK is Rejected, and the Founder retries. The same-sequence retry repairs the checkpoint before an Applied/AlreadyCurrent ACK.
- The receiver reuses the bounded chunk assembler with a User Registry-specific 64 MiB cap; Network Control retains its 16 MiB default cap.

## Follower configuration

A follower must use the same pinned Founder key as its Network Control trust root:

- `AWE_REQUIRE_ADMITTED_PEERS=1`
- `AWE_NETWORK_FOUNDER_PUBLIC_KEY=<64 hex characters>`
- `AWE_NETWORK_ALLOW_CHECKPOINT_BOOTSTRAP=1` only for explicit first Network Control checkpoint enrollment
- `AWE_USER_REGISTRY_ALLOW_CHECKPOINT_BOOTSTRAP=1` only for explicit first User Registry checkpoint enrollment

The follower's data directory must contain a valid Founder-signed `users.json` before first startup. On first enrollment, both checkpoint anchors are created from that verified snapshot. Unset both bootstrap variables after successful enrollment.

**Current limitation:** automatic first-snapshot bootstrap is not implemented. A follower without a pre-seeded `users.json` cannot yet start in follower mode and request its initial registry over P2P. The existing Network Control follower path has the same pre-seeded-snapshot requirement. This PR implements live updates after a trusted initial state exists.

## Authority and API behavior

A follower is read-only for Founder-owned state mutations:

- `POST /api/users/register`
- `POST /api/admin/users/role`
- `POST /api/admin/users/status`
- `POST /api/network/control`

Those routes return 403 on followers instead of mutating a local divergent copy. Read-only user queries and AWEID login remain available. Session validation checks the current account status and account-local sequence, so a role/status change invalidates an affected session on its next validation without revoking unrelated users.

Site manifests and Data Centre/Data Group/Group Centre runtime state are not yet replicated by this change.

## Protocol and safety

- Stream ID: `205` (`USER_REGISTRY_SYNC_STREAM`)
- Message framing: existing versioned chunk + application ACK envelope
- Snapshot maximum: 64 MiB
- Sender: pinned Founder AWEID only
- Receiver: local Node identity-bound durable replica
- ACK: separate per-peer/sequence/digest tracker
- Policy migration: exact historical default allowlists gain stream 205; custom operator allowlists remain unchanged and must opt in explicitly

The two local anchors detect rollback of either one anchor, not a complete filesystem rollback restoring both anchors and the snapshot. Production still needs protected backups, host integrity or an external monotonic trust anchor.

## Validation scope

A new core integration test exercises two actual TCP Nodes using the authenticated P2P transport, multi-chunk transfer, Founder-sender binding, follower replica apply and application ACK. Product-mode startup/HTTP runtime tests and three-physical-device acceptance tests remain required before release.
