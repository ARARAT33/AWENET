# AWENET Open Protocol Specification — v1.0.0

## 1. Scope & Interoperability Guarantee
AWENET Protocol v1.0 defines an open, language-agnostic wire contract over HTTPS (`application/json`, UTF-8) and WebSocket (`/ws`). Independent clients written in Rust, Python, Go, Java, Kotlin, Swift, C/C++, or JavaScript/TypeScript can authenticate, negotiate capabilities, search real network content, publish knowledge, access storage, message peers, and interact with ONECOIN using the exact same contract as the official PWA, Desktop, and Mobile shells.

## 2. Identity Specification
- **Algorithms**: `Ed25519` (OKP/Ed25519) or `ECDSA-P256` (EC/P-256, IEEE P1363 raw `r||s`).
- **Canonical Public JWK**: Sort top-level JWK keys lexicographically and serialize as compact JSON with no extra whitespace.
- **AWE-ID Derivation**: `awe_` + first 24 lowercase hex characters of `SHA-256(canonicalPublicJwk)`.
- **Fingerprint**: First 16 lowercase hex characters of the same digest formatted as `xxxx:xxxx:xxxx:xxxx`.
- **Immutability Rule**: `awe_id`, `fingerprint`, `public_key_jwk`, `algorithm`, `node_id`, `file.id`, `file.cid`, `account.id`, `journal_entries`, `journal_lines`, `knowledge_entries.id/author_id`, and `knowledge_revisions` are permanently immutable (enforced by SQLite triggers). Only the user's unique 8–10 lowercase alphanumeric `uid` handle is editable.
- **Private Keys**: Never transmitted to the server. Any JWK containing `"d"` is rejected.

## 3. Handshake & Version Negotiation
Endpoint: `POST /api/protocol/v1/negotiate`
Request:
```json
{
  "clientName": "my-client",
  "clientLanguage": "python3",
  "versions": ["1.0.0"],
  "algorithms": ["Ed25519"],
  "capabilities": ["identity", "search", "knowledge", "sites"]
}
```
Response (`200 OK`): returns `compatible: true`, `sessionId`, `negotiatedVersion`, `negotiatedAlgorithms`, `agreedCapabilities`, `serverTimestamp`, `maxPacketSkewMs` (`300000`). Unsupported versions return `426 unsupported_protocol_version`.

## 4. Challenge-Response Authentication Transcripts
- Register: `AWENET/AUTH/REGISTER/V1|<aweId>|<nonce>`
- Login: `AWENET/AUTH/LOGIN/V1|<aweId>|<nonce>`
- Challenges are single-use (`consumed_at`) and expire automatically.

## 5. Signed Packet Wire Format & Replay Protection
Endpoint: `POST /api/protocol/v1/packet/verify`
Transcript:
```
AWENET/PKT/V1|<version>|<type>|<senderAweId>|<timestampMs>|<nonce>|<payloadSha256Hex>
```
Rules enforced server-side:
1. Timestamp must be within ±5 minutes (`300000 ms`) of server clock (`timestamp_out_of_window`).
2. `senderAweId` must match derived JWK digest (`awe_id_mismatch`).
3. Suspended/revoked identities are rejected (`identity_revoked_or_suspended`).
4. Detached signature must verify (`invalid_signature`).
5. `(senderAweId, nonce)` is persisted in SQLite `protocol_nonces`; duplicates return `409 replay_detected`.

## 6. Exclusive Single-Admin & User Rights Policy
- Only the single locked Founder (`role = 'founder'` matching `system_config.founder_lock`) may invoke `/api/admin/*`.
- Delegated staff and secondary admin registration are permanently disabled.
- No admin can confiscate, freeze, or deduct any user's personal ONECOIN wallet balance.

## 7. Real Ecosystem Endpoints
- **Manifest / Features / Test Vectors**: `GET /api/protocol/v1/{manifest,features,test-vectors}`
- **Universal Search**: `GET /api/search?q=<query>&scope=all|sites|knowledge|apps|files|nodes|tasks`
- **Knowledge Network**: `GET|POST /api/knowledge`, `GET|PUT /api/knowledge/:id`, `GET /api/knowledge/:id/verify`
- **Websites & Analytics**: `GET|POST /api/sites`, `POST /api/sites/:domain/visit`, `GET /api/sites/:domain/{analytics,verify-ownership}`
- **Security & Reputation**: `GET /api/security/threat-model`, `GET /api/security/audit/integrity`, `GET /api/security/reputation`, `POST /api/security/reputation/report`
- **Storage / Messaging / Nodes / Wallet / Apps**: see `server.ts`, `server/extras.ts`, and `server/ecosystem.ts`.

## 8. Consensus Transparency
ONECOIN currently operates as a **single-node atomic SQLite ACID double-entry, SHA-256 hash-chained ledger** (`journal_entries` / `journal_lines`). Multi-node BFT consensus finality is NOT yet implemented and is never misrepresented as distributed consensus.
