# AWENET Native Core API Contract v1

# AWENET Native Core API Contract v1 / Native Core API պայմանագիր

Status: incremental implementation; only commands marked implemented below are callable.
Last reviewed: 2026-12-18
Target: Tauri 2 commands/events, Rust core, React/TypeScript frontend.

## Implemented surface

- `get_core_status()` returns `{ name, version, runtime, modules }`.
- `identity_create()` creates an Ed25519 signing identity if absent and stores its 32-byte secret in the operating system credential store. It returns only the algorithm and public key. Calling it again returns the existing identity; it never silently replaces it.
- `identity_public()` returns the existing Ed25519 public key and algorithm. It fails if no identity exists or the OS credential store is unavailable.
- Identity module status is `ready | not initialized | unavailable`; it does not expose secret material.
- Browser preview returns static unavailable/not-initialized statuses from `src/lib/tauri.ts`. Native identity commands are not available in browser preview.
- Network, messaging, file transfer, wallet and remote storage operations are not implemented.

## Contract rules

1. The Rust core is authoritative. The frontend must not infer connectivity, identity, delivery, or balances.
2. Commands return typed results or structured errors; no success-shaped fallback for unavailable features.
3. Peer IDs and public keys are identifiers, never proof of an authenticated connection.
4. Network events are emitted only after the corresponding state transition has occurred.
5. Secrets and plaintext message/file contents must never appear in status responses or logs.
6. Browser preview must clearly report native capabilities as unavailable; it must not simulate them.
7. All potentially long operations are asynchronous and cancellable where practical. Enforce payload and resource limits.
8. Identity secrets are held by the OS credential store, never returned to the frontend or written to repository files.

## Planned command surface (not yet implemented)

| Command | Input | Output / guarantee |
|---|---|---|
| `network_start` | listen addresses, optional bootstrap peers | Actual listener startup result |
| `network_status` | none | Listener addresses, connected peer count and health |
| `peer_connect` | multiaddr | Result only after authenticated connection establishment |
| `peer_list` | none | Currently connected peers only |
| `message_send` | peer ID, message ID, plaintext payload | Accepted/persisted/enqueued state; delivery is a separate state |
| `message_list` | peer ID, cursor, bounded limit | Persisted messages for that peer |
| `file_offer` | peer ID, file metadata and local file handle | Transfer offer ID after local validation |
| `file_accept` | offer ID, destination choice | Accepted transfer state |
| `file_transfer_status` | transfer ID | Actual byte counts and terminal state |

## Planned events (not yet implemented)

- `network://peer-connected`: emitted after authenticated session establishment.
- `network://peer-disconnected`: emitted after connection closure.
- `messenger://message-state`: `queued | sent | delivered | read | failed`; each state requires evidence.
- `files://transfer-progress`: bounded progress updates; never include file contents.

## Type conventions

- IDs are opaque strings; timestamps are UTC RFC 3339.
- Byte counts are unsigned integers.
- Errors use stable codes plus safe human-readable messages.
- Lists are paginated and bounded. Never return unbounded peer, message, or file collections.
- Public identity metadata is distinct from secret key material.

## Agent 1 integration boundary

Frontend may call only commands marked implemented in the current status document. The current frontend bridge has not yet been updated to expose native identity commands; coordinate with Agent 1 before changing shared TypeScript/UI files.

## Security and acceptance gates

- Peer-connected requires cryptographic authentication, not merely a TCP socket.
- Message-delivered requires a peer acknowledgement tied to the message ID.
- File integrity requires a locally computed cryptographic hash checked after transfer.
- Identity creation uses OS-backed credential storage and Ed25519. Availability depends on a functioning OS credential service; no plaintext-file fallback is permitted.
- Every command must validate input sizes, paths, identifiers and permissions.
- Identity code has a focused public-metadata unit test, but Rust compilation and runtime keyring tests have not yet been verified in CI.
