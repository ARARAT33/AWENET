# AWENET

AWENET is a unified desktop application built on existing technologies. The repository is the source of truth for the product.

## Product direction

A single installable application with Browser, Messenger, App Store, ONECOIN wallet, Files, P2P networking, resource sharing, identity, and founder administration.

**Engineering rule:** reuse mature, maintained technologies. Do not invent a browser engine, cryptographic algorithms, transport protocols, programming language, or blockchain.

## Current implementation status

This repository was initialized as a clean project scaffold. A module existing in the source tree does not mean its end-to-end feature is complete. See [IMPLEMENTATION_STATUS.md](docs/IMPLEMENTATION_STATUS.md) for the explicit status of every subsystem.

## Technology baseline

- Desktop shell: Tauri 2
- Native core: Rust
- UI: React + TypeScript + Vite
- Local persistence: SQLite
- P2P integration target: rust-libp2p (Kademlia, QUIC/TCP, relay, AutoNAT)
- Browser: system WebView (WebView2 on Windows)
- Calls: WebRTC
- Distributed content: IPFS/Kubo adapter
- Identity: Ed25519 and X25519 through established libraries
- Wallet: external EVM-compatible network integration; no custom blockchain
- Sandboxed app execution: WebAssembly / Wasmtime

## Development

Requirements: Rust stable, Node.js LTS, npm, and the platform prerequisites for Tauri 2.

```sh
npm install
npm run tauri dev
```

Build:

```sh
npm run build
npm run tauri build
```

## Project structure

- `src/`: React application
- `src-tauri/`: Tauri application and Rust core
- `docs/`: architecture, security, roadmap, and acceptance criteria

## Security

Never upload private keys, recovery phrases, wallet secrets, or unencrypted user content. All privileged operations must be permission-gated and auditable. Do not present demo balances or simulated resource rewards as real money.

## Languages

User-facing interface and documentation should support Armenian and English. New architecture and security decisions must be documented in both languages where practical.

## License

License decision pending. Do not assume that the project is open-source licensed until a license file is added.
