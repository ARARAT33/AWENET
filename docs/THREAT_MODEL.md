# AWENET Formal Threat Model (Defense in Depth)

AWENET enforces layered safeguards at the cryptographic, API middleware, and SQLite database trigger levels to make impersonation, replay, privilege escalation, and tampering difficult and detectable. It does **not** claim security bypass is mathematically impossible.

| ID | Threat | Attack Vector | Defense Implemented | Residual Risk / Boundary |
|---|---|---|---|---|
| TM-01 | Identity impersonation | Forged `aweId` or spoofed packet | Canonical JWK SHA-256 derivation + Ed25519/ECDSA-P256 verification; private keys never stored on server | Client device compromise exposes local keyfile unless encrypted with strong `.netskl` passphrase |
| TM-02 | Replay attacks | Re-submitting captured auth or packet signature | Single-use `auth_challenges`, ±5m timestamp skew, persistent SQLite `protocol_nonces` uniqueness | Clock skew beyond 5 min rejects legitimate packets |
| TM-03 | Privilege escalation | Secondary admin signup, staff delegation, forged `role` field | Registration rejects `role`, `requireFounder` validates live DB row + `founder_lock`, SQLite triggers block second founder & staff inserts | Compromise of Founder's passcode + `.netskl` keyfile compromises admin account |
| TM-04 | Data & ID tampering | Mutating `awe_id`, `cid`, ledger entries, or knowledge history | SQLite `BEFORE UPDATE`/`BEFORE DELETE` triggers across 20+ tables + append-only `journal_entries`, `journal_lines`, `knowledge_revisions` | Direct OS root access modifying raw disk file outside SQLite |
| TM-05 | Web & API injection | SQLi, path traversal, SSRF, XSS | Parameterized SQL queries, `path.resolve` trailing-`path.sep` confinement, private/loopback IP blocking on browser probe, React safe text bindings + Office HTML sanitization | Third-party external websites opened outside sandbox |
| TM-06 | Revoked/suspended peer abuse | Reusing expired token or suspended identity | Server validates active session + `identities.status === 'active'` on auth and packet verification | External cached tokens only valid until DB revocation check |
| TM-07 | Sybil / spam flooding | Bulk account or reputation spam | Per-route rate limiters, brute-force passcode lockout, unique alias/UID/fingerprint indexes, self-report blocking | Production WAN deployment should add PoW/network-edge rate limiting |
| TM-08 | Consensus misrepresentation | Mistaking local ACID ledger for global BFT | Explicitly documented as single-node double-entry hash-chained SQLite ledger (`NOT_IMPLEMENTED` for BFT) | Multi-node BFT consensus requires distributed validator network |
