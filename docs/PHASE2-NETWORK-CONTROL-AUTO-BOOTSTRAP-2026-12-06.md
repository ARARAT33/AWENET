# Phase 2 — Network Control automatic follower bootstrap (2026-12-06)

## Scope

A follower configured with an out-of-band pinned Founder public key can start without a local
`network-control.json`. It waits for the already-admitted Founder to deliver the signed Network
Control snapshot over the existing authenticated P2P stream 204.

This removes manual snapshot-file provisioning. It does **not** automatically admit unknown Nodes:
the Founder must already have admitted the follower's AWEID/public key in its authoritative
Network Control topology, and the follower still needs a bootstrap endpoint from its federation
configuration or an explicit connection operation.

## Trust and readiness

- The follower derives the expected Founder AWEID from
  `AWE_NETWORK_FOUNDER_PUBLIC_KEY`; the key embedded in a received file is never used as a
  trust root.
- While waiting, the provisional in-memory control plane authorizes only the pinned Founder.
- The provisional topology is not exposed through the topology API. Network Control, AWEID,
  user, admin and site API routes return HTTP 503 with
  `network_control_bootstrap_pending`.
- After the signed snapshot is verified and durably applied, the readiness flag is published.
  User Registry-dependent routes remain separately gated until the User Registry snapshot is
  also verified and durably applied.
- The Founder continues to push snapshots only to peers that are admitted in its own topology.
  The follower acknowledges application only after local persistence succeeds.

## Durable first-snapshot application

The follower validates the Founder signature, snapshot sequence and digest, then persists:

1. A local Node-signed bootstrap marker.
2. The exact Founder-signed snapshot envelope.
3. A local Node-signed checkpoint.

The live in-memory topology is replaced only after the durable writes succeed. A marker-only
state can recover a missing checkpoint when the incoming Founder snapshot matches or advances
the signed high-water value. Legacy marker v1 files without a checkpoint cannot establish a
high-water value and fail closed.

A checkpoint-only state is also validated and can be paired with a newly written marker when a
valid Founder snapshot arrives. Corrupt or wrong-Node anchors are not reset.

## Recovery limits

The two local anchors prevent replay of an older signed snapshot when at least one valid local
anchor survives. They do not prevent an attacker or full-disk rollback from restoring the
snapshot and both local anchors together. Production deployments still need protected backups
or an external monotonic trust anchor.

## Bounded Founder snapshot reads

The Founder sender uses `network_control::read_snapshot_bytes()` rather than an unbounded
filesystem read. It checks file metadata, caps the actual read at the persisted 64 MiB limit
plus one byte, and rejects concurrent file growth before signature verification or chunking.
This is separate from the stricter 16 MiB Network Control transport limit: a valid local
snapshot that exceeds the transport limit remains non-transferable and is not partially sent.

## Runtime verification

The two-Node product smoke test now starts the follower without either
`network-control.json` or `users.json`, connects it to the Founder, and verifies:

- Topology and registry-dependent APIs fail closed while Network Control is pending.
- The Founder delivers a signed snapshot over authenticated P2P stream 204.
- The follower persists the snapshot, checkpoint and bootstrap marker.
- The restored snapshot proves the follower's admitted AWEID/public key.
- The follower's topology API becomes available only after the first snapshot is durable.
- The existing User Registry bootstrap, user mutation replication and application ACK checks
  continue after Network Control readiness.

## Operational requirements

- Set `AWE_REQUIRE_ADMITTED_PEERS=1`.
- Set `AWE_NETWORK_FOUNDER_PUBLIC_KEY` to the trusted 32-byte Founder public key in hex.
- Configure at least one reachable Founder bootstrap endpoint in the federation configuration
  or connect through the local peer-connect API.
- The Founder must have an active `AdmitNode` record for the follower's AWEID/public key.
- Keep the Founder snapshot sync stream 204 enabled in the local network policy.

The one-time `AWE_NETWORK_ALLOW_CHECKPOINT_BOOTSTRAP=1` flag remains only for explicitly
bootstrapping an already-present, pinned Founder snapshot from disk. It is not required for the
new authenticated P2P enrollment path.
