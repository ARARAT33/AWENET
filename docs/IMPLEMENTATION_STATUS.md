# Implementation Status / Իրականացման վիճակ

Last updated: 2026-12-19. Latest implementation commit: `06b77d35d85da268ea9f1efdf084cbeac2d345c83e3016e2af46af1eede52308` (libp2p Ed25519 feature enabled).

A source module or build workflow existing does not mean its end-to-end feature works. The native API contract is documented in [NETWORK_API_CONTRACT.md](NETWORK_API_CONTRACT.md). Only explicitly implemented commands below may be called by the frontend.

| Area | Current state | Required proof / Հաստատման պահանջ |
|---|---|---|
| React UI | Existing UI retained; Agent 1 owns frontend integration | UI regression, responsive and accessibility checks |
| PWA | Manifest, app icon and Workbox service-worker integration added | Successful HTTPS deployment and install test on Android/iOS/desktop |
| Tauri desktop | Desktop shell; startup now initializes local app database | Successful clean build and install/uninstall on each OS |
| Build automation | GitHub Actions for web plus Windows/Linux/macOS desktop builds; `.github/workflows/native-rust.yml` adds Rust check/tests on all three OS families | Green Actions runs and downloadable artifacts |
| Rust Core | Status command plus native Ed25519 identity commands and SQLite initialization | Clean Rust build and command-level tests |
| Identity | Ed25519 keypair; private key stored in OS credential store; public metadata only exposed; bounded domain-separated peer challenge sign/verify primitives | Verify Windows Credential Manager, macOS Keychain, Linux Secret Service; persistence/restart and trust-pinning tests |
| P2P | Initial libp2p TCP + Noise + Yamux transport, Identify/Ping, listener, local PeerId reporting, explicit PeerId dial and live peer list; no DHT/NAT/relay/reconnect | CI build and two-device LAN/internet tests |
| DHT / NAT / relay | Not implemented | Multi-network NAT and relay tests |
| Local Storage | Versioned SQLite database initializes at desktop startup; peer metadata, encrypted-envelope slots and file-transfer metadata schema | Migration, backup/restore, filesystem permission and data recovery tests; SQLCipher not enabled |
| Messenger | Not implemented; no message API or encryption protocol | E2E private/group delivery and offline queue |
| Voice/video | Not implemented | WebRTC and TURN fallback tests |
| ONECOIN | Not implemented | Chain choice, audited contract, signing, testnet validation |
| Resource market | Not implemented | Verifiable jobs, abuse prevention, accounting |
| App Store | Not implemented | Signed packages, sandbox, permissions, update/rollback |
| Admin | Not implemented | RBAC, audit trail, key isolation |
| Updater | Not implemented | Signed update and rollback validation |

## Implemented native foundation

- Initial P2P transport: libp2p TCP, Noise authenticated encryption, Yamux multiplexing, Identify and Ping. A dial requires an explicit /p2p/ PeerId and is listed only after a live transport connection. This is not DHT discovery, NAT traversal, relay, automatic reconnect or application-level messaging.

- Tauri commands: identity_create, identity_public, get_core_status, network_start, network_status, peer_connect, peer_list.
- Identity algorithm: Ed25519. Secret material stays in the OS credential store.
- Internal challenge-proof helpers use a domain-separated signature transcript and bounded input. They are not a peer connection protocol or a trust decision.
- SQLite schema initializes under Tauri's app data directory. WAL, foreign keys and secure-delete are enabled; Unix database file permissions are set to 0600. Startup refuses schema versions newer than the binary supports and runs `PRAGMA integrity_check` before marking storage ready.
- Storage tests cover repeat initialization, schema version preservation on a newer-version refusal, SQLite integrity verification, peer foreign-key enforcement, and encrypted-envelope size/non-empty constraints.
- SQLite currently stores metadata and has a slot for encrypted message envelopes; no plaintext-message API is implemented. The database itself is not SQLCipher-encrypted.
- Frontend bridge remains unchanged pending Agent 1 coordination.

## Verification status

The latest observed native Rust Actions runs failed during actions/checkout on all matrix operating systems, before Rust setup or cargo commands. The P2P source is therefore not yet build-verified. Frontend workflow success does not validate Rust. Unit tests were added for identity public metadata, peer challenge binding/bounds/malformed-input rejection, and SQLite schema initialization. Rust compilation and tests have NOT been run successfully in this session. Do not treat this as a verified build.

## Release gate

Do not call a release production-ready until a clean machine can install/update/uninstall it; claimed network features pass multi-device tests; security review covers keys, messaging, storage and package execution; wallet uses a selected chain and verified contracts; and failure/recovery/data-loss scenarios are tested.

## Important distinction

The current PWA can package and cache the user interface, but it does not yet provide decentralized networking, messaging, wallet transactions, or remote file storage. The native identity and local database are foundations, not a complete AWENET ecosystem. Desktop workflows are configured, but no successful installer artifact has been verified yet.
