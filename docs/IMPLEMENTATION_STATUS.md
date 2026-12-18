# Implementation Status / Իրականացման վիճակ

A source module existing does not mean its end-to-end feature works.

| Area | Current state | Required proof |
|---|---|---|
| Tauri desktop | Initial scaffold | Clean Windows build and installer |
| React UI | Navigation and status screens | UI regression and accessibility checks |
| Rust Core | Status command only | Unit/integration tests |
| Identity | Adapter placeholder | Key creation, secure storage, recovery, device approval |
| P2P | Adapter placeholder | Two devices, discovery, authenticated session, reconnect |
| DHT / NAT / relay | Not implemented | Multi-network NAT and relay tests |
| Browser | External-browser handoff | Embedded navigation, history, downloads, permissions |
| Messenger | Not implemented | E2E private/group delivery and offline queue |
| Voice/video | Not implemented | WebRTC and TURN fallback tests |
| Storage | Not implemented | Encrypted local storage, remote retrieval, replication |
| ONECOIN | Not implemented | Chain choice, audited contract, signing, testnet validation |
| Resource market | Not implemented | Verifiable jobs, abuse prevention, accounting |
| App Store | Not implemented | Signed packages, sandbox, permissions, update/rollback |
| Admin | Not implemented | RBAC, audit trail, key isolation |
| Installer/updater | Not configured | Signed installer and update validation |

## Release gate
Do not call a release production-ready until a clean machine can install/update/uninstall it; claimed network features pass multi-device tests; security review covers keys, messaging, storage and package execution; wallet uses a selected chain and verified contracts; and failure/recovery/data-loss scenarios are tested.
