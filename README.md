# AWENET

AWENET is an incremental, cross-device digital ecosystem project built on mature, existing technologies (React + TypeScript + Vite, Express 5 + SQLite WAL, WebSocket, PWA, and a Tauri 2 + Rust desktop shell). The repository and passing tests are the source of truth for status—see [docs/IMPLEMENTATION_STATUS.md](docs/IMPLEMENTATION_STATUS.md) and [docs/COMPLETION_REPORT.md](docs/COMPLETION_REPORT.md).

## Engineering rules
- Reuse established libraries; do not invent cryptography, browser engines, transport protocols, or blockchains.
- Distinguish local SQLite double-entry ledgers from blockchains, standalone nodes from consensus clusters, transport TLS from client-side E2E encryption, and PWA app-shell caching from full offline operation.
- Never log or expose private keys, recovery phrases, or plaintext secrets. Admin APIs never receive user private keys.
- Outside the optional **Admin-only** Firebase Anchor (`src/core/firebaseAdminAnchor.ts`), AWENET features rely on AWENET's own servers with zero hardcoded external STUN or preview hub defaults.

## What is implemented & verified today (Web / Node / SQLite Schema v14)
- **Identity & Security**: Ed25519/ECDSA-P256 AWE-ID authentication, `.netskl` encrypted backups, Auth Shield (RFC 6238 TOTP 2FA, trusted devices, panic lock), single-Founder Admin lock, PQC primitives (`@noble/post-quantum`).
- **WORKS Treasury Authority**: Network-funded `WORKS` tasks and `acct_treasury` payouts require detached Founder cryptographic signatures, single-use nonces, immutable ledger links, and optional `AWENET_PINNED_FOUNDER_PUBKEY_X` fork defense.
- **Core Server Modules**: Messenger + WS + server bots, local multi-directory shard file storage, Office tools, node groups/sharing splits, declarative backend services + KV, API Hub telemetry, local double-entry `ONECOIN` ledger & payment intents (`locally_verified`).
- **WebRTC ICE Defaults**: `/api/webrtc/ice-servers` defaults to `local_lan_only` (`iceServers: []`) with zero external Google STUN servers; operators can configure `AWENET_STUN_URL`, `TURN_URL`, `TURN_USERNAME`, and `TURN_CREDENTIAL`.

## What is partial, planned, or blocked
- **Native Desktop (Tauri 2 / Rust) & libp2p WAN P2P**: Source files and CI workflows exist, but `rustc`/`cargo` builds, installers, DHT, NAT traversal, and relay are **not verified** in this container.
- **Messenger E2E Protocol**: Messages currently use authenticated server transport/storage, not an audited client-side Signal/MLS E2E ratchet.
- **Browser Module**: System WebView / external preview and an AWENET site adapter—not a custom browser engine.
- **ONECOIN**: Local SQLite hash-chained ledger only—not real money and not connected to an audited external blockchain.
- **Cluster / Consensus**: Independent SQLite nodes with HTTP federation sync—not BFT consensus or automatic multi-node replication.

## Development & verification

```sh
npm install
npm run dev          # Express + Vite dev server on port 3000
npm run typecheck    # TypeScript check (tsc --noEmit)
npm run lint         # ESLint on firestore.rules (TS lint rules not yet configured)
npm test             # Full Node test runner suite (tests/*.test.ts — matches CI)
npm run build        # Production build (tsc -b && vite build)
```

Optional environment variables are documented in `.env.example` (never commit real secrets).

## Desktop & Mobile packaging
- **PWA**: Run `npm run build` and serve over HTTPS via `npm run start` (port 3000). Install from supported browsers. Caches app shell only.
- **Desktop (Tauri 2)**: Requires Rust stable and OS prerequisites; run `npm run tauri build` or trigger GitHub Actions workflows (verify green run & signed artifacts before distribution).

## License
License decision pending. Do not assume open-source licensing until a license file is added.
