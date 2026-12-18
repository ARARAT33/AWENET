# Implementation Status / Իրականացման վիճակ

A source module or build workflow existing does not mean its end-to-end feature works.

| Area | Current state | Required proof / Հաստատման պահանջ |
|---|---|---|
| React UI | Armenian navigation, identity and settings screens | UI regression, responsive and accessibility checks |
| PWA | Manifest, app icon and Workbox service-worker integration added | Successful HTTPS deployment and install test on Android/iOS/desktop |
| Tauri desktop | Desktop shell, icons and native packaging enabled | Successful clean build and install/uninstall on each OS |
| Build automation | GitHub Actions for web plus Windows/Linux/macOS desktop builds; PR commits and Rust tests included | Green Actions runs and downloadable artifacts |
| Rust Core | Status, Ed25519 identity and SQLite settings commands; 7 unit tests pass | Unit/integration tests and clean desktop build on each OS |
| Identity | Ed25519 generation, OS keyring adapter, signing and verification implemented | On-device keyring test on each OS; recovery and device approval remain pending |
| P2P | Adapter placeholder | Two physical devices, discovery, authenticated session, reconnect |
| DHT / NAT / relay | Not implemented | Multi-network NAT and relay tests |
| Browser | External-browser handoff | Embedded navigation, history, downloads, permissions |
| Messenger | Not implemented | E2E private/group delivery and offline queue |
| Voice/video | Not implemented | WebRTC and TURN fallback tests |
| Storage | SQLite settings persistence implemented | Encrypted local files, remote retrieval and replication |
| ONECOIN | Not implemented | Chain choice, audited contract, signing, testnet validation |
| Resource market | Not implemented | Verifiable jobs, abuse prevention, accounting |
| App Store | Not implemented | Signed packages, sandbox, permissions, update/rollback |
| Admin | Not implemented | RBAC, audit trail, key isolation |
| Updater | Not implemented | Signed update and rollback validation |

## Release gate

Do not call a release production-ready until a clean machine can install/update/uninstall it; claimed network features pass multi-device tests; security review covers keys, messaging, storage and package execution; wallet uses a selected chain and verified contracts; and failure/recovery/data-loss scenarios are tested.

## Important distinction

The current PWA can package and cache the user interface, but it does not yet provide decentralized networking, messaging, wallet transactions, or remote file storage. Local identity and settings are implemented, but identity unit tests use an in-memory secret store and do not prove that a particular OS credential store is available. Linux desktop bundles were built locally; Windows and macOS installers remain unverified.
