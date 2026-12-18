# AWENET Native Core API Contract v1

# AWENET Native Core API Contract v1 / Native Core API պայմանագիր

Status: incremental implementation; only commands marked implemented below are callable.
Last reviewed: 2026-12-19
Target: Tauri 2 commands/events, Rust core, React/TypeScript frontend.

## Implemented surface

- `get_core_status()` returns `{ name, version, runtime, modules }`.
- `identity_create()` creates an Ed25519 signing identity if absent and stores its 32-byte secret in the operating system credential store. It returns only the algorithm and public key. Calling it again returns the existing identity; it never silently replaces it.
- `identity_public()` returns the existing Ed25519 public key and algorithm. It fails if no identity exists or the OS credential store is unavailable.
- Identity module status is `ready | not initialized | unavailable`; it does not expose secret material.
- Internal Ed25519 peer-challenge signing and verification helpers use a domain-separated transcript and enforce a 1–256 byte challenge. They are not yet connected to a network handshake and do not establish peer trust by themselves.
- Desktop startup initializes a versioned SQLite database under the Tauri application data directory. The schema includes peer metadata, encrypted-message-envelope slots and file-transfer metadata. Message storage accepts ciphertext envelopes only by contract; no message-send API is exposed yet.
- The SQLite database enables foreign keys, WAL and secure-delete; on Unix the database file is restricted to mode 0600. Startup refuses to overwrite a schema version newer than the binary supports and verifies SQLite integrity before reporting storage ready. SQLite metadata is not SQLCipher-encrypted; private identity keys remain in the OS credential store.
- Browser preview returns static unavailable/not-initialized statuses from `src/lib/tauri.ts`. Native identity and local database initialization are not available in browser preview.
- Initial network commands are implemented: network_start, network_status, peer_connect and peer_list. The transport uses libp2p TCP + Noise + Yamux, Identify and Ping. DHT, NAT traversal, relay, automatic reconnect, messaging, file transfer, wallet and remote storage remain unimplemented.

## Contract rules

1. The Rust core is authoritative. The frontend must not infer connectivity, identity, delivery, or balances.
2. Commands return typed results or structured errors; no success-shaped fallback for unavailable features.
3. Peer IDs and public keys are identifiers, never proof of an authenticated connection.
4. Network events are emitted only after the corresponding state transition has occurred.
5. Secrets and plaintext message/file contents must never appear in status responses or logs.
6. Browser preview must clearly report native capabilities as unavailable; it must not simulate them.
7. All potentially long operations are asynchronous and cancellable where practical. Enforce payload and resource limits.
8. Identity secrets are held by the OS credential store, never returned to the frontend or written to repository files.
9. The local SQLite database is metadata storage, not a claim of encrypted-at-rest message storage or remote replication.

## Implemented P2P command surface

- network_start(listen_address?): starts a TCP listener; default is /ip4/0.0.0.0/tcp/0.
- network_status(): returns actual listener addresses, established peer IDs and last transport error.
- peer_connect(address): initiates a dial only when the multiaddress includes /p2p/<expected-peer-id>. The response confirms dial initiation, not successful connection.
- peer_list(): returns peers with established transport connections only.

Noise authenticates the remote libp2p identity. This transport encryption is not an application-level messaging encryption protocol. Identify and Ping are enabled, but no DHT or automatic peer discovery is present.

## Planned command surface (not yet implemented)

| Command | Input | Output / guarantee |
|---|---|---|
| `network_start` | listen addresses, optional bootstrap peers | Actual listener startup result |
| `network_status` | none | Listener addresses, connected peer count and health |
| `peer_connect` | multiaddr and expected peer fingerprint | Result only after authenticated connection and explicit trust validation |
| `peer_list` | none | Currently connected peers only |
| `message_send` | peer ID, message ID, encrypted envelope | Accepted/persisted/enqueued state; delivery is a separate state |
| `message_list` | peer ID, cursor, bounded limit | Persisted encrypted envelopes for that peer |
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

Frontend may call only commands marked implemented in the current status document. The current frontend bridge has not yet been updated to expose native identity commands or storage state; coordinate with Agent 1 before changing shared TypeScript/UI files.

## Security and acceptance gates

- Peer-connected requires authenticated transport plus verification against an expected/trusted peer key; self-signed identity proof alone is insufficient.
- Message-delivered requires a peer acknowledgement tied to the message ID.
- File integrity requires a locally computed cryptographic hash checked after transfer.
- Identity creation uses OS-backed credential storage and Ed25519. Availability depends on a functioning OS credential service; no plaintext-file fallback is permitted.
- Every command must validate input sizes, paths, identifiers and permissions.
- Unit tests cover public metadata, challenge bounds, challenge signature binding, and SQLite schema initialization. Rust compilation and platform runtime tests have not yet been verified in CI.
