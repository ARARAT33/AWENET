# Implementation Status / Իրականացման վիճակ

Last updated: 2026-12-18. Latest commit: `f25708f36f64df46dd7170bde6ffd3b5e4dd12fab150ef9a5f6973261ea989ee`.

A source module or build workflow existing does not mean its end-to-end feature works. The native API contract is documented in [NETWORK_API_CONTRACT.md](NETWORK_API_CONTRACT.md). Only explicitly implemented commands below may be called by the frontend.

| Area | Current state | Required proof / Հաստատման պահանջ |
|---|---|---|
| React UI | Existing UI retained; Agent 1 owns frontend integration | UI regression, responsive and accessibility checks |
| PWA | Manifest, app icon and Workbox service-worker integration added | Successful HTTPS deployment and install test on Android/iOS/desktop |
| Tauri desktop | Desktop shell and native packaging enabled | Successful clean build and install/uninstall on each OS |
| Build automation | GitHub Actions for web plus Windows/Linux/macOS desktop builds; added `.github/workflows/native-rust.yml` for Rust check/tests on all three OS families | Green Actions runs and downloadable artifacts |
| Rust Core | Status command plus native Ed25519 identity commands | Clean Rust build and command-level tests |
| Identity | Implemented: Ed25519 keypair creation; private key stored using OS credential store; public metadata only exposed | Verify Windows Credential Manager, macOS Keychain, Linux Secret Service; persistence/restart and error-path tests |
| P2P | Adapter placeholder; no live transport | Two physical devices, discovery, authenticated session, reconnect |
| DHT / NAT / relay | Not implemented | Multi-network NAT and relay tests |
| Browser | External-browser handoff | Embedded navigation, history, downloads, permissions |
| Messenger | Not implemented | E2E private/group delivery and offline queue |
| Voice/video | Not implemented | WebRTC and TURN fallback tests |
| Storage | Adapter placeholder; no SQLite persistence or replication | Encrypted local persistence, migrations and content replication |
| ONECOIN | Not implemented | Chain choice, audited contract, signing, testnet validation |
| Resource market | Not implemented | Verifiable jobs, abuse prevention, accounting |
| App Store | Not implemented | Signed packages, sandbox, permissions, update/rollback |
| Admin | Not implemented | RBAC, audit trail, key isolation |
| Updater | Not implemented | Signed update and rollback validation |

## Identity implementation notes

- Native commands: `identity_create` and `identity_public`.
- Algorithm: Ed25519.
- Secret storage: operating-system credential store through the `keyring` crate. No plaintext-file fallback.
- Repeated create calls return the existing identity and do not replace it.
- Frontend bridge is intentionally unchanged pending Agent 1 coordination.
- Rust compilation, platform keyring behavior and runtime tests have NOT yet been verified in this session. The new native Rust workflow is committed, but no run result is visible yet.

## Release gate

Do not call a release production-ready until a clean machine can install/update/uninstall it; claimed network features pass multi-device tests; security review covers keys, messaging, storage and package execution; wallet uses a selected chain and verified contracts; and failure/recovery/data-loss scenarios are tested.

## Important distinction

The current PWA can package and cache the user interface, but it does not yet provide decentralized networking, messaging, wallet transactions, or remote file storage. The native identity implementation is an initial building block, not a complete account, device-approval, recovery, or synchronization system. Desktop workflows are configured, but no successful installer artifact has been verified yet.
