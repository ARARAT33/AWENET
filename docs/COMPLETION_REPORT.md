# AWENET v1.0 (Schema v14) — Honest Engineering Completion Report

Date: 2026-12-23  
Environment: Node.js v22, SQLite WAL (`node:sqlite`, Schema v14), React 19, Vite 6, Express 5, TypeScript 5.7, `@noble/post-quantum` v0.8.0

## Classification Matrix

### IMPLEMENTED AND TESTED (Web / Node / SQLite Single-Node Server)
- **Self-Sovereign AWE-ID & Auth**: Ed25519/ECDSA-P256 identity keys generated client-side, immutable IDs/keys (only `uid` editable), `.netskl` encrypted backup, scrypt Passcode, WebAuthn Passkeys, device list/revoke.
- **Auth Shield (`server/authSecurity.ts`)**: Pure RFC 6238 TOTP 2FA with AES-256-GCM encrypted secret storage and replay protection, security policies, trusted devices registry, emergency panic lock.
- **Exclusive Single-Founder Admin Anchor (`server/adminAnchor.ts`)**: SQLite triggers + write-once disk seals + optional **Admin-only** Firebase Firestore anchor receipt (`src/core/firebaseAdminAnchor.ts`). Non-admin features do not depend on Firebase.
- **WORKS Network Treasury Authority (`server/treasuryAuthority.ts`, `server/ledger.ts`, `WorksModule.tsx`)**: Detached Ed25519/ECDSA-P256 Founder signature verification, single-use replay-proof nonces, ledger-level `acct_treasury` debit lock, optional `AWENET_PINNED_FOUNDER_PUBKEY_X` fork defense, and `Verify Proof` UI.
- **Standardized PQC & Genesis (`server/pqc.ts`, `server/securityCenter.ts`)**: `@noble/post-quantum` v0.8.0 (`ML-KEM-768`, `ML-DSA-65`, `SLH-DSA-SHA2-128s`, hybrid dual signatures), genesis manifest anchor, recovery codes, QR pairing, key rotation/revocation.
- **Local ONECOIN Ledger & Payments (`server/ledger.ts`, `server/payments.ts`)**: Append-only double-entry hash-chained SQLite ledger (`finality_status: "locally_verified"`), idempotency keys, 1–5% ONEBANK fees (`acct_fees`), refunds, disputes, HMAC webhook signing with SSRF checks.
- **Network Fabric, API Hub & CLI (`server/networkEngine.ts`, `server/powerfulApi.ts`, `cli/awenet.ts`)**: Node groups, 100/50/0% resource-sharing entitlements, site↔node bindings, declarative backend services + KV, rolling SQLite telemetry, batch/graph APIs.
- **Phase 0 Alignment & Zero External Non-Admin Defaults**:
  - `package.json`: `"test"` now runs all 15 test files (`tests/*.test.ts`), matching CI; added `"typecheck"` and `"lint"` (`eslint firestore.rules`).
  - Removed hardcoded external Google STUN (`stun.l.google.com`) defaults from `server/networkSync.ts`, `src/components/messenger/MessengerCallOverlay.tsx`, and `src/core/mesh.ts`.
  - Removed hardcoded Cloud Run preview URL from `server/treasuryAuthority.ts`.
- **Automated Verification**: `npm run typecheck && npm run lint && npm test` — **28/28 passed** across 15 test files.

### PARTIALLY IMPLEMENTED / NOT FULLY VERIFIED
- **Messenger E2E Security**: WS real-time messaging, bots, moderation, channels, and replicas work against AWENET SQLite servers, **but** messages are not yet protected by an audited client-side E2E protocol (e.g., Signal/MLS).
- **WebRTC Audio/Video Calls & Mesh**: Signaling works over authenticated `/ws` and defaults to `local_lan_only` with zero external STUN servers; cross-network TURN calls depend on operator-configured `AWENET_STUN_URL`/`TURN_URL` and have **not** been tested across real NAT devices.
- **HTTP Federation Sync**: Two-server sync is tested in-process with SSRF protection, but lacks conflict resolution and distributed consensus.
- **Founder Private AI Assistant (`POST /api/admin/ai`)**: RBAC tested; live model output depends on optional `GEMINI_API_KEY`.
- **Typography CDN**: `index.html` still links optional Google Fonts stylesheets for UI styling.

### NOT IMPLEMENTED / PLANNED
- **Audited E2E Messenger protocol (Phase 2)** with verified `sent`/`delivered`/`read` cryptographic receipts.
- **Multi-node BFT consensus / distributed replication cluster (Phase 4/6)**.
- **External blockchain / audited smart contracts / real-money ONECOIN (Phase 6)**.
- **Sandboxed WASM App Store execution runtime with signed rollback (Phase 5)**.
- **TypeScript ESLint ruleset** (`npm run lint` currently validates `firestore.rules` only).

### BLOCKED (Container Toolchain Limitations)
- **Tauri 2 Desktop Binaries & Native Rust Core (`src-tauri/`)**: `rustc`/`cargo` unavailable in this container.
- **libp2p DHT / NAT Traversal / WAN Multi-Device Mesh**: Requires Rust toolchain and multi-host WAN testbed.
- **Android / iOS Native Installers**: Mobile SDKs unavailable (installable PWA build is available).
- **OS Hardware Keystore / TPM Certification & External Security Audit**: Cannot be certified in this environment.

See [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md) for the full module-by-module reality map.
