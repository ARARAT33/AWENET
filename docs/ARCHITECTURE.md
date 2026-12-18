# AWENET Architecture / Ճարտարապետություն

AWENET is one desktop product with a shared Rust core and React UI. Modules communicate through typed commands/events and must not access each other's private state.

## Stack
- Desktop: Tauri 2; WebView2 on Windows.
- UI: React + TypeScript + Vite.
- Core: Rust.
- Local persistence: SQLite, with migrations and encryption before secrets are stored.
- P2P: rust-libp2p (Kademlia, QUIC/TCP, relay, AutoNAT).
- Content: IPFS/Kubo adapter; pinning and availability policy required.
- Communication: end-to-end encrypted messaging; WebRTC calls with STUN/TURN where required.
- Wallet: external EVM-compatible chain; no custom blockchain.
- Apps: signed manifests, explicit permissions, sandboxed execution.
- Observability: structured tracing without private content.

## Module ownership
- Identity: key lifecycle, device approval, recovery, signing.
- Network: peer discovery, authenticated sessions, relay selection.
- Storage: encrypted local files, content IDs, replication.
- Messenger: consumes Identity, Network and Storage; does not invent cryptography.
- Browser: system WebView; AWENET address resolution is a separate adapter.
- Wallet: transaction construction and signing; rewards require verifiable work receipts.
- Store: package signature and permission verification.
- Admin: RBAC and audit trail; never reads user private keys.

## Constraints
- Support Windows 10 and low-resource hardware.
- No mandatory paid backend or single central service.
- Bootstrap and relay services may be optional, replaceable and independently operated.
- No custom cryptographic primitives or transport protocol.
- A UI screen or source module is not proof of end-to-end functionality.
