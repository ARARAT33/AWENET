# AWENET — Implementation Status / Իրականացման վիճակ

Last updated: 2026-12-23  
Runtime verified: Node.js v22, Express 5, SQLite WAL (`node:sqlite`, **Schema v14**), React 19, Vite 6, TypeScript 5.7, `@noble/post-quantum` v0.8.0.

> **Engineering truth rule:** A UI screen, source module, or CI workflow does not prove end-to-end production readiness. Only items marked `implemented` below have working UI + API + SQLite persistence + passing automated tests in this environment.

## Reality Map (Module-by-Module)

| Area | Status | UI | API | Persistence | Real Native/WAN Integration | Test Proof |
|---|---|---|---|---|---|---|
| Package scripts & CI alignment | `implemented` | n/a | n/a | n/a | Aligned (`npm test` runs all 15 files) | `npm run typecheck && npm run lint && npm test` (`28/28` pass) |
| Identity & AWE-ID Auth (Web/Node) | `implemented` | Yes | Yes | SQLite WAL + `.netskl` | Browser Web Crypto only (no OS keychain in web) | `tests/api.test.ts`, `tests/localAccountVault.test.ts`, `tests/securityAndPayments.test.ts` |
| Auth Shield (TOTP 2FA, policies, panic lock) | `implemented` | Yes | Yes | SQLite WAL (AES-256-GCM secrets) | Server-side RFC 6238 | `tests/authShieldAndPlatforms.test.ts` |
| Admin Anchor (Founder lock + optional Firebase) | `implemented` | Yes | Yes | SQLite + write-once disk seals + optional Firestore | **Firebase is strictly confined to Admin Anchor only** | `tests/adminAnchor.test.ts` |
| WORKS Network Treasury Authority | `implemented` | Yes | Yes | SQLite + append-only ledger + proof table | Detached Ed25519 signature + optional `AWENET_PINNED_FOUNDER_PUBKEY_X` | `tests/worksTreasuryAuthority.test.ts` |
| ONECOIN Local Ledger & Payments | `implemented` (local only) | Yes | Yes | SQLite append-only double-entry hash chain | **No external blockchain / audited contract** (`locally_verified` only) | `tests/api.test.ts`, `tests/securityAndPayments.test.ts` |
| Messenger & Bots (Web/Node) | `partial` | Yes | Yes | SQLite WAL | Real WS delivery & server bot runtime; **no audited Signal/MLS E2E yet** | `tests/messengerAndDev.test.ts`, `tests/messengerBotsAndManager.test.ts` |
| WebRTC Calls & Mesh ICE | `partial` | Yes | Yes (`/api/webrtc/ice-servers`) | Signaling only | **Zero external STUN defaults** (`local_lan_only` unless `AWENET_STUN_URL`/`TURN_URL` set); multi-network NAT/TURN unverified | `tests/cliAndFederation.test.ts` |
| Multi-Server File Shards & Office | `implemented` (single host) | Yes | Yes | SQLite + disk shard dirs | Local multi-directory shard failover; **not cross-host distributed replication** | `tests/officeAndShards.test.ts` |
| Node Groups, Sharing Splits & Backend Services | `implemented` (node-local) | Yes | Yes | SQLite WAL | Local Express dispatch (`/api/backend/:slug`) + CLI parity | `tests/networkFabricAndBackends.test.ts` |
| Powerful API Hub & Telemetry | `implemented` | Yes | Yes | SQLite telemetry | HMAC webhooks + SSRF guard + batch/graph | `tests/networkFabricAndBackends.test.ts` |
| Federation Sync (HTTP/HTTPS) | `partial` | Yes | Yes | SQLite peers | Two-server HTTP sync tested in-process; **no BFT consensus or WAN mesh** | `tests/cliAndFederation.test.ts` |
| Browser Module | `partial` | Yes | Yes (probe) | SQLite bookmarks/sites | System WebView / external preview + AWENET site adapter (**not a custom browser engine**) | `tests/api.test.ts` |
| PWA Packaging | `partial` | Yes | n/a | Workbox app-shell cache | Caches UI shell; does **not** make backend features fully offline | `npm run build` |
| Tauri 2 Desktop & Native Rust Core | `blocked` / `unverified` | Bridge stub (`src/lib/tauri.ts`) | Commands declared in Rust | Rust SQLite init (source present) | `rustc`/`cargo` not installed in this container; no verified installer artifact | Source uncompiled here |
| libp2p DHT / NAT Traversal / Relay | `planned` / `blocked` | No | No | No | Requires Rust toolchain + multi-host WAN testbed | Not tested |
| App Store Sandboxed Runtime (WASM) | `planned` | Catalog UI | Metadata API | SQLite catalog | No Wasmtime execution sandbox or signed OS rollback | Metadata only |
| External Blockchain / Real Money ONECOIN | `planned` | No | No | No | Chain selection, audited contracts, testnet/mainnet pending | Not implemented |

## Important Architectural Distinctions

- **Local SQLite ledger ≠ blockchain.** `ONECOIN` balances are enforced by an ACID double-entry hash-chained SQLite ledger (`locally_verified`). No external blockchain or BFT quorum exists.
- **Standalone SQLite nodes ≠ consensus cluster.** Three Docker Compose containers run independent SQLite databases; there is no automatic leader election or distributed consensus.
- **Transport TLS ≠ application-level E2E encryption.** Messenger messages currently rely on authenticated server storage/WS transport encryption; audited client-side E2E (Signal/MLS/X3DH) with device-to-device key ratchet is planned for Phase 2.
- **PWA cache ≠ full offline ecosystem.** Workbox caches the UI shell, and selected actions queue locally; network services require reachable AWENET servers.
- **Browser module ≠ browser engine.** External websites rely on system WebView / iframe preview and `.awe`/`.netx` rendering uses an internal site adapter.
- **Zero external non-admin defaults.** Firebase is used exclusively for the optional Admin Anchor (`src/core/firebaseAdminAnchor.ts`). Hardcoded Google STUN servers (`stun.l.google.com`) and hardcoded preview hub URLs have been removed; WebRTC defaults to `local_lan_only` until the operator configures `AWENET_STUN_URL` or `TURN_URL` on AWENET's own servers. Note: `index.html` still contains optional Google Fonts `<link>` tags for web typography.

## Contradictions Resolved in Phase 0 (2026-12-23)

1. **`package.json` vs CI:** `"test"` previously ran only `tests/api.test.ts` (1 of 15 files); now aligned with CI (`tsx --test --test-force-exit tests/*.test.ts`). Added `"typecheck": "tsc --noEmit"` and `"lint": "eslint firestore.rules"`.
2. **External STUN leak:** Removed hardcoded `stun.l.google.com` defaults from `server/networkSync.ts`, `src/components/messenger/MessengerCallOverlay.tsx`, and `src/core/mesh.ts`. Added explicit `mode: "local_lan_only" | "stun_assisted" | "turn_relay"` reporting.
3. **Hardcoded preview hub URL:** Removed default Cloud Run preview URL from `server/treasuryAuthority.ts`; `AWENET_CANONICAL_HUB_URL` is now operator-configured only.
4. **Stale version in browser fallback:** Updated `src/lib/tauri.ts` browser preview version from `0.1.0` to `1.0.0`.
5. **Stale status docs:** Replaced outdated 2026-12-19 stub-only status and 2026-12-21 Schema v10 count with the verified Schema v14 / 15-file / 28-test reality.

## Verification Proof (This Session)

- `npm run typecheck` (`tsc --noEmit`) — exit 0
- `npm run lint` (`eslint firestore.rules`) — exit 0 (note: ESLint config currently covers `firestore.rules` only, not TypeScript sources)
- `npm test` (`tsx --test --test-force-exit tests/*.test.ts`) — **28/28 passed** across 15 test files
- `npm run build` — verified cleanly via applet build check
- **Not verified in this container:** Rust/Tauri compilation (`cargo`), native desktop/Android installers, multi-device LAN/WAN WebRTC calls with real TURN relay, external hardware keystore/TPM, third-party security audit.
