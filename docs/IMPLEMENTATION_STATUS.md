# Implementation Status / Իրականացման վիճակ

Last verified: 2026-12-18 against `main` commit `38f9cf90667152a8faaf625f53a41c9603494c8b5e70242c824b2373b0a93e54`.

A source module or build workflow existing does not mean its end-to-end feature works. The native API coordination contract is documented in [NETWORK_API_CONTRACT.md](NETWORK_API_CONTRACT.md); its planned commands are not implemented until this table says otherwise.

| Area | Current state | Required proof / Հաստատման պահանջ |
|---|---|---|
| React UI | Armenian navigation and status screens | UI regression, responsive and accessibility checks |
| PWA | Manifest, app icon and Workbox service-worker integration added | Successful HTTPS deployment and install test on Android/iOS/desktop |
| Tauri desktop | Desktop shell and native packaging enabled | Successful clean build and install/uninstall on each OS |
| Build automation | GitHub Actions for web plus Windows/Linux/macOS desktop builds | Green Actions runs and downloadable artifacts |
| Rust Core | Status command only | Unit/integration tests |
| Identity | Adapter placeholder | Key creation, encrypted/OS secure storage, recovery, device approval |
| P2P | Adapter placeholder | Two physical devices, discovery, authenticated session, reconnect |
| DHT / NAT / relay | Not implemented | Multi-network NAT and relay tests |
| Browser | External-browser handoff | Embedded navigation, history, downloads, permissions |
| Messenger | Not implemented | E2E private/group delivery and offline queue |
| Voice/video | Not implemented | WebRTC and TURN fallback tests |
| Storage | Not implemented | Encrypted local storage, remote retrieval, replication |
| ONECOIN | Not implemented | Chain choice, audited contract, signing, testnet validation |
| Resource market | Not implemented | Verifiable jobs, abuse prevention, accounting |
| App Store | Not implemented | Signed packages, sandbox, permissions, update/rollback |
| Admin | Not implemented | RBAC, audit trail, key isolation |
| Updater | Not implemented | Signed update and rollback validation |

## Release gate

Do not call a release production-ready until a clean machine can install/update/uninstall it; claimed network features pass multi-device tests; security review covers keys, messaging, storage and package execution; wallet uses a selected chain and verified contracts; and failure/recovery/data-loss scenarios are tested.

## Important distinction

The current PWA can package and cache the user interface, but it does not yet provide decentralized networking, messaging, wallet transactions, or remote file storage. Desktop workflows are configured, but no successful installer artifact has been verified yet.
