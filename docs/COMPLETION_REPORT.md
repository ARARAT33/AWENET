# AWENET v1.0 (Schema v10) — Honest Engineering Completion Report

Date: 2026-12-21  
Environment: Node.js v22, SQLite WAL (`node:sqlite`), React 19, Vite, Express 5, `@noble/post-quantum` v0.8.0

## Classification Matrix

### IMPLEMENTED AND TESTED
- **Self-Sovereign AWE-ID & Auth**: Ed25519/ECDSA-P256, immutable IDs/keys (only `uid` editable), `.netskl` backup, scrypt Passcode, WebAuthn Passkeys.
- **Standardized Post-Quantum & Hybrid Cryptography (`server/pqc.ts`)**: Real NIST FIPS 203 (`ML-KEM-768`), NIST FIPS 204 (`ML-DSA-65`), NIST FIPS 205 (`SLH-DSA-SHA2-128s`), and `Hybrid-Ed25519+ML-DSA-65` dual signatures via audited `@noble/post-quantum` v0.8.0. Tamper rejection verified in `tests/securityAndPayments.test.ts`.
- **Independent Genesis Authority & Signed Rules (`server/securityCenter.ts`)**: Immutable single-row `genesis_authority` table anchored with Hybrid Ed25519 + ML-DSA-65, decoupled from any single active Node, independent `POST /api/genesis/verify`, append-only `signed_network_rules`.
- **Security Center (`SecurityCenterModule.tsx`)**: Security score, live PQC self-test, 8 one-time scrypt recovery codes (`POST /api/auth/recovery-login`), QR device pairing (`awenet://pair?code=...`), key rotation & permanent revocation (`revoked_keys`), remote session logout, daily spending limit, `hy`/`en`/`ru` UI switcher.
- **Reusable ONECOIN Payment Module (`server/payments.ts`, `PaymentsModule.tsx`, `sdk/js/awenet-pay.ts`)**: Sandbox & Production merchants (hashed API keys), idempotent payment intents, transparent **1–5% ONEBANK fees** (`CHECK(fee_bps BETWEEN 100 AND 500)`) with separate `acct_fees` double-entry ledger line, daily spending limit enforcement, honest `finality_status: "locally_verified"`, atomic refunds, buyer disputes & Founder resolution, recurring subscriptions, HMAC-SHA256 webhook logs with SSRF host blocking.
- **Core Ecosystem (v1–v9)**: Open Protocol v1.0 Gateway, JS/TS + Python 3 SDKs, Decentralized `.awe`/`.netx` Sites & Versioning/DNS, Universal Search, Knowledge Network, Social & Forums, Verifiable Compute Jobs with Escrow, Multi-server Shard Storage, Office & Docs, Messenger, Cloud, Admin Command Center with Exclusive Single-Founder Lock.
- **Automated Verification**: `12/12` automated tests pass (`npx tsc --noEmit && npx --yes tsx --test tests/*.test.ts`).

### IMPLEMENTED BUT NOT FULLY VERIFIED
- **Founder Private AI Assistant (`POST /api/admin/ai`)**: RBAC tested; live model responses depend on configuring `GEMINI_API_KEY` on the server.
- **Live Outbound Webhook Dispatch**: HMAC-SHA256 signing and SSRF validation are implemented and logged safely; external HTTP delivery retry worker is deferred for production deployments.

### PARTIALLY IMPLEMENTED
- **Tauri v2 Desktop Shell (`src-tauri/`)**: Source configuration present; native binary build requires Rust toolchain.
- **Internationalization (`hy`/`en`/`ru`)**: Implemented cleanly in Security Center and Payment Module; remaining legacy modules still primarily English.

### NOT IMPLEMENTED
- **Multi-node BFT Consensus Finality**: Ledger is atomic local SQLite double-entry hash-chained (`locally_verified`); multi-node quorum confirmation (`network_confirmed`) is not yet implemented.
- **Native Voice/Video Calls & TURN Relay**.
- **Sandboxed WASM Distributed Compute Runtime**.

### BLOCKED (Container Toolchain Limitations)
- **Rust SDK (`sdk/rust`) & Native Tauri Desktop Binaries**: `rustc` / `cargo` not installed.
- **Native libp2p DHT / NAT Traversal / WAN Multi-Device Mesh**: Requires Rust toolchain and multi-host WAN testbed.
- **Android / iOS Native Packages**: Mobile SDKs not installed (use installable PWA).
- **Hardware OS Keystore Isolation & Third-Party Audit**: Cannot certify hardware TPM/Secure Enclave or independent external audit in this environment.

## Quick Runbooks
1. **PWA**: Run `npm run build` and serve via `npm run start` (port 3000); install from browser menu.
2. **Desktop (Tauri)**: On a machine with Rust (`rustup`) installed, run `npm run tauri build`.
3. **Mobile**: Open over HTTPS and tap "Add to Home Screen" / Install PWA.
4. **First Node / First User**: Open app → Register (generates local Ed25519 key + `.netskl` backup) → Claim single Founder lock once via Admin Dash.
5. **Genesis Verification**: Open `Security` → `Anchor Genesis Manifest` (Founder only, one-time) → click `Verify Signature`.
6. **External Website Payment**: Open `Payments` → create Merchant (`sandbox` or `production`) → save one-time `X-AWENET-API-KEY` and webhook secret → use `sdk/js/awenet-pay.ts` (`createOnecoinCheckout`, `verifyOnecoinPayment`, `verifyOnecoinWebhookSignature`).
