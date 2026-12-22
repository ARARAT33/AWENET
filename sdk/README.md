# AWENET Universal Client SDKs (Protocol v1.0)

Any developer can build an independent AWENET-compatible client in **any programming language** using the open HTTPS + WebSocket gateway (`/api/protocol/v1/*`, `/api/*`, `/ws`). No official frontend or proprietary lock-in is required.

| Language | Path | Status in This Environment |
|---|---|---|
| TypeScript / JavaScript | `sdk/js/awenet-client.ts` | **IMPLEMENTED AND VERIFIED** (`tests/protocol.test.ts`) |
| Python 3 (stdlib) | `sdk/python/awenet_client.py` | **IMPLEMENTED AND VERIFIED** (live `python3` cross-language test) |
| Rust | `sdk/rust/src/lib.rs` | **BLOCKED** (`rustc`/`cargo` not installed in container) |
| Go / Java / Kotlin / Swift / C / C++ | Implement via `docs/PROTOCOL_SPEC_V1.md` + `/api/protocol/v1/test-vectors` | Specification & test vectors ready |

## Quick Bootstrap (Any Language)

1. `GET /api/protocol/v1/manifest` — discover supported protocol versions, algorithms (`Ed25519`, `ECDSA-P256`), wire encoding, transcripts, and error codes.
2. `POST /api/protocol/v1/negotiate` — negotiate version and capabilities before sending authenticated requests.
3. `GET /api/protocol/v1/test-vectors` — verify your canonical JWK sorting, SHA-256 `awe_...` ID derivation, and packet transcripts byte-for-byte.
4. `POST /api/auth/challenge` → sign transcript → `POST /api/auth/register` or `POST /api/auth/login` → receive Bearer session token.
5. `POST /api/protocol/v1/packet/verify` — test replay-protected signed envelopes.
