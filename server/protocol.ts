import crypto from "node:crypto";
import type { Express, RequestHandler } from "express";
import { z } from "zod";
import {
  computeAweIdFromJwk,
  isValidPublicJwk,
  sha256Hex,
  verifyDetachedSignature,
  type KeyAlgorithm
} from "./crypto.ts";
import type { AwenetDatabase } from "./db.ts";

export const PROTOCOL_VERSION = "1.0.0";
export const SUPPORTED_PROTOCOL_VERSIONS = ["1.0.0", "1.0"];
export const MAX_PACKET_SKEW_MS = 5 * 60 * 1000; // 5 minutes

export type FeatureStatus =
  | "IMPLEMENTED_AND_VERIFIED"
  | "IMPLEMENTED_BUT_NOT_VERIFIED"
  | "PARTIALLY_IMPLEMENTED"
  | "NOT_IMPLEMENTED"
  | "BLOCKED";

export interface FeatureRegistryEntry {
  id: string;
  domain: string;
  title: string;
  status: FeatureStatus;
  platforms: Array<"pwa" | "desktop" | "mobile" | "sdk">;
  apiContract: string[];
  securityRequirements: string[];
  dependencies: string[];
  testEvidence: string;
  notes?: string;
}

export const FEATURE_REGISTRY: FeatureRegistryEntry[] = [
  {
    id: "identity.awe_id",
    domain: "Identity",
    title: "Self-sovereign AWE-ID (Ed25519 / ECDSA-P256), immutable IDs & UID handle",
    status: "IMPLEMENTED_AND_VERIFIED",
    platforms: ["pwa", "desktop", "mobile", "sdk"],
    apiContract: ["POST /api/auth/challenge", "POST /api/auth/register", "POST /api/auth/login", "PATCH /api/identities/uid"],
    securityRequirements: ["Domain-separated signature transcript", "Private keys never leave client", "SQLite immutability triggers"],
    dependencies: ["core.sqlite", "core.crypto"],
    testEvidence: "tests/api.test.ts (test 1, 2, 3)"
  },
  {
    id: "identity.auth_factors",
    domain: "Identity",
    title: ".netskl encrypted backup, scrypt Passcode login & WebAuthn Passkeys",
    status: "IMPLEMENTED_AND_VERIFIED",
    platforms: ["pwa", "desktop", "mobile"],
    apiContract: ["POST /api/auth/passcode/login", "PUT /api/auth/passcode", "POST /api/auth/passkeys"],
    securityRequirements: ["Salted scrypt hashing", "Brute-force lockout", "AES-256-GCM .netskl export"],
    dependencies: ["identity.awe_id"],
    testEvidence: "tests/api.test.ts + Playwright live flow"
  },
  {
    id: "protocol.gateway_v1",
    domain: "Interoperability",
    title: "Open Protocol v1.0 Manifest, Version Negotiation & Signed Packet Verifier",
    status: "IMPLEMENTED_AND_VERIFIED",
    platforms: ["pwa", "desktop", "mobile", "sdk"],
    apiContract: [
      "GET /api/protocol/v1/manifest",
      "GET /api/protocol/v1/features",
      "GET /api/protocol/v1/test-vectors",
      "POST /api/protocol/v1/negotiate",
      "POST /api/protocol/v1/packet/verify"
    ],
    securityRequirements: ["Replay nonce tracking in SQLite", "±5m timestamp skew bound", "Revoked/suspended account rejection"],
    dependencies: ["identity.awe_id", "core.sqlite"],
    testEvidence: "tests/protocol.test.ts"
  },
  {
    id: "sdk.js_ts",
    domain: "Interoperability",
    title: "Zero-dependency JavaScript/TypeScript Universal Client SDK",
    status: "IMPLEMENTED_AND_VERIFIED",
    platforms: ["sdk", "pwa", "desktop"],
    apiContract: ["sdk/js/awenet-client.ts"],
    securityRequirements: ["Uses standard Ed25519/ECDSA WebCrypto/node:crypto", "No hardcoded keys or UI coupling"],
    dependencies: ["protocol.gateway_v1"],
    testEvidence: "tests/protocol.test.ts (JS SDK E2E)"
  },
  {
    id: "sdk.python",
    domain: "Interoperability",
    title: "Python 3 Stdlib Universal Client SDK",
    status: "IMPLEMENTED_AND_VERIFIED",
    platforms: ["sdk"],
    apiContract: ["sdk/python/awenet_client.py"],
    securityRequirements: ["Canonical JWK sorting & SHA-256 derivation parity"],
    dependencies: ["protocol.gateway_v1"],
    testEvidence: "tests/protocol.test.ts (live python3 cross-language test)"
  },
  {
    id: "sdk.rust",
    domain: "Interoperability",
    title: "Rust Protocol Client Reference Crate (source skeleton)",
    status: "BLOCKED",
    platforms: ["sdk", "desktop"],
    apiContract: ["sdk/rust/src/lib.rs"],
    securityRequirements: ["Requires ed25519-dalek + sha2 verification"],
    dependencies: ["protocol.gateway_v1"],
    testEvidence: "Blocked: rustc/cargo not installed in container environment",
    notes: "Container lacks rustc/cargo; target repo ARARAT33/AWENET-rust-newt is not cloned in this workspace."
  },
  {
    id: "web.hosting_tlds",
    domain: "Universal Web",
    title: "Decentralized .awe/.netx site hosting, file-bundle publish, analytics & ownership proof",
    status: "IMPLEMENTED_AND_VERIFIED",
    platforms: ["pwa", "desktop", "mobile", "sdk"],
    apiContract: ["GET /api/sites", "POST /api/sites", "POST /api/sites/:domain/visit", "GET /api/sites/:domain/analytics", "GET /api/sites/:domain/verify-ownership"],
    securityRequirements: ["AWENET-only TLD enforcement", "Immutable domain/owner triggers", "SHA-256 CID verification"],
    dependencies: ["storage.multi_server"],
    testEvidence: "tests/api.test.ts + tests/protocol.test.ts"
  },
  {
    id: "search.universal",
    domain: "Search & Knowledge",
    title: "Real Cross-Ecosystem Search Engine (Sites, Knowledge, Apps, Files, Nodes, Tasks)",
    status: "IMPLEMENTED_AND_VERIFIED",
    platforms: ["pwa", "desktop", "mobile", "sdk"],
    apiContract: ["GET /api/search"],
    securityRequirements: ["Parameterized SQL queries", "Zero fake/seeded results", "Returns verifiable CIDs & owner IDs"],
    dependencies: ["web.hosting_tlds", "knowledge.network"],
    testEvidence: "tests/protocol.test.ts"
  },
  {
    id: "knowledge.network",
    domain: "Search & Knowledge",
    title: "Decentralized Knowledge Network (Encyclopedia, Science, Education, Datasets, Revision History)",
    status: "IMPLEMENTED_AND_VERIFIED",
    platforms: ["pwa", "desktop", "mobile", "sdk"],
    apiContract: ["GET /api/knowledge", "POST /api/knowledge", "PUT /api/knowledge/:id", "GET /api/knowledge/:id/verify"],
    securityRequirements: ["SHA-256 CID integrity", "Append-only revision triggers", "Immutable author/ID triggers"],
    dependencies: ["identity.awe_id", "core.sqlite"],
    testEvidence: "tests/protocol.test.ts"
  },
  {
    id: "communication.messenger",
    domain: "Communication",
    title: "Signed Direct & Group Messaging by UID with WebSocket real-time sync",
    status: "IMPLEMENTED_AND_VERIFIED",
    platforms: ["pwa", "desktop", "mobile", "sdk"],
    apiContract: ["GET /api/channels", "POST /api/channels/:id/messages", "WS /ws"],
    securityRequirements: ["Detached message signatures verified server-side", "Reactions, edit, soft delete"],
    dependencies: ["identity.awe_id"],
    testEvidence: "tests/api.test.ts"
  },
  {
    id: "communication.voice_video",
    domain: "Communication",
    title: "Native Voice/Video Calls & Screen Sharing with TURN relay fallback",
    status: "NOT_IMPLEMENTED",
    platforms: ["pwa", "desktop", "mobile"],
    apiContract: [],
    securityRequirements: ["SRTP/WebRTC E2E media encryption", "TURN server credentials on backend"],
    dependencies: ["communication.messenger"],
    testEvidence: "Requires external STUN/TURN infrastructure"
  },
  {
    id: "storage.multi_server",
    domain: "Storage",
    title: "Multi-Server Sharded Files Vault with Failover, Self-Healing & SHA-256 CID Verification",
    status: "IMPLEMENTED_AND_VERIFIED",
    platforms: ["pwa", "desktop", "mobile", "sdk"],
    apiContract: ["GET /api/files", "POST /api/files", "GET /api/files/:id/verify", "POST /api/files/:id/heal"],
    securityRequirements: ["Path confinement check", "Chunk SHA-256 verification", "Immutable file ID/CID triggers"],
    dependencies: ["core.sqlite"],
    testEvidence: "tests/officeAndShards.test.ts"
  },
  {
    id: "office.awework",
    domain: "Knowledge & Productivity",
    title: "Built-in Office Suite (Documents, Slides, Spreadsheets with formulas & Task Board)",
    status: "IMPLEMENTED_AND_VERIFIED",
    platforms: ["pwa", "desktop", "mobile"],
    apiContract: ["GET /api/work/docs", "PUT /api/work/docs/:id", "DELETE /api/work/docs/:id"],
    securityRequirements: ["Safe HTML sanitization", "No eval() formula evaluation"],
    dependencies: ["identity.awe_id"],
    testEvidence: "tests/officeAndShards.test.ts"
  },
  {
    id: "compute.mesh_cloud",
    domain: "Computing & Cloud",
    title: "2NODE Registration, Proof-of-Work Compute Epochs, Clusters (DC/DGroup/Center) & Cloud Metering",
    status: "IMPLEMENTED_AND_VERIFIED",
    platforms: ["pwa", "desktop", "mobile", "sdk"],
    apiContract: ["POST /api/nodes/register", "POST /api/nodes/proof", "POST /api/cloud/instances"],
    securityRequirements: ["Deterministic hash proof verification", "Consent-based resource sharing", "No untrusted arbitrary code execution"],
    dependencies: ["economy.onecoin"],
    testEvidence: "tests/api.test.ts"
  },
  {
    id: "compute.sandboxed_arbitrary_jobs",
    domain: "Computing & Cloud",
    title: "Sandboxed Arbitrary WASM/Container Remote Job Execution",
    status: "NOT_IMPLEMENTED",
    platforms: ["desktop", "sdk"],
    apiContract: [],
    securityRequirements: ["Hardware/WASM isolation, cgroup limits, owner consent"],
    dependencies: ["compute.mesh_cloud"],
    testEvidence: "Not implemented in web container runtime"
  },
  {
    id: "compute.verifiable_jobs",
    domain: "Computing & Cloud",
    title: "Verifiable Deterministic Compute Job Scheduler with ONECOIN Escrow (PoW Batch, Merkle Tree, Text Stats, Matrix)",
    status: "IMPLEMENTED_AND_VERIFIED",
    platforms: ["pwa", "desktop", "mobile", "sdk"],
    apiContract: ["GET /api/compute/jobs", "POST /api/compute/jobs", "POST /api/compute/jobs/:id/execute", "POST /api/compute/jobs/:id/verify"],
    securityRequirements: ["Zero eval/shell execution", "Server-side deterministic proof recomputation", "Atomic ONECOIN escrow payout"],
    dependencies: ["compute.mesh_cloud", "economy.onecoin"],
    testEvidence: "tests/ecosystemExpansion.test.ts"
  },
  {
    id: "communication.social_forums",
    domain: "Communication",
    title: "Social Graph, Community Posts, Public Discussion Forums, Threaded Comments & Creators Leaderboard",
    status: "IMPLEMENTED_AND_VERIFIED",
    platforms: ["pwa", "desktop", "mobile", "sdk"],
    apiContract: ["GET /api/social/posts", "POST /api/social/posts", "POST /api/social/posts/:id/comments", "POST /api/social/follow/:aweId"],
    securityRequirements: ["Immutable post/comment IDs & author triggers", "Single vote per identity", "Safe React bindings"],
    dependencies: ["identity.awe_id", "search.universal"],
    testEvidence: "tests/ecosystemExpansion.test.ts"
  },
  {
    id: "web.versioning_dns_backups",
    domain: "Universal Web",
    title: "Decentralized DNS Resolution, Immutable Site Version Snapshots, Rollback, Backups & Subscriptions",
    status: "IMPLEMENTED_AND_VERIFIED",
    platforms: ["pwa", "desktop", "mobile", "sdk"],
    apiContract: ["GET /api/dns/resolve/:domain", "POST /api/sites/:domain/versions", "POST /api/sites/:domain/versions/:version/rollback", "POST /api/sites/import"],
    securityRequirements: ["Append-only site_versions triggers", "Owner authorization checks", "Strict .awe/.netx TLD validation"],
    dependencies: ["web.hosting_tlds"],
    testEvidence: "tests/ecosystemExpansion.test.ts"
  },
  {
    id: "economy.onecoin",
    domain: "Digital Economy",
    title: "ONECOIN Double-Entry Hash-Chained Ledger, ONEBANK Fees, Marketplace, WORKS Escrow & Rates",
    status: "IMPLEMENTED_AND_VERIFIED",
    platforms: ["pwa", "desktop", "mobile", "sdk"],
    apiContract: ["GET /api/wallet", "POST /api/wallet/transfer", "GET /api/economy/overview", "POST /api/market/orders"],
    securityRequirements: ["Append-only journal triggers", "Single-node atomic ACID transactions", "Balance confiscation impossible"],
    dependencies: ["identity.awe_id", "core.sqlite"],
    testEvidence: "tests/api.test.ts",
    notes: "Local ACID double-entry ledger with hash chaining; not yet a multi-node BFT consensus blockchain."
  },
  {
    id: "apps.store",
    domain: "Applications",
    title: "AWE App Store, Developer Publishing, Ratings, Reports & Team Management",
    status: "IMPLEMENTED_AND_VERIFIED",
    platforms: ["pwa", "desktop", "mobile", "sdk"],
    apiContract: ["GET /api/apps", "POST /api/apps", "POST /api/apps/:id/install"],
    securityRequirements: ["Immutable app ID/slug/author triggers", "Permission declarations"],
    dependencies: ["identity.awe_id", "economy.onecoin"],
    testEvidence: "tests/api.test.ts"
  },
  {
    id: "ai.founder_assistant",
    domain: "AI Ecosystem",
    title: "Founder Private AI Assistant (Server-Side Gemini API)",
    status: "IMPLEMENTED_BUT_NOT_VERIFIED",
    platforms: ["pwa", "desktop"],
    apiContract: ["POST /api/admin/ai", "GET /api/admin/ai/history"],
    securityRequirements: ["Founder-only RBAC", "API key strictly server-side process.env.GEMINI_API_KEY"],
    dependencies: ["security.single_admin"],
    testEvidence: "RBAC tested; live model call depends on configured GEMINI_API_KEY secret"
  },
  {
    id: "security.single_admin",
    domain: "Security",
    title: "Exclusive Single-Founder Admin Lock & SQLite Trigger Enforcement",
    status: "IMPLEMENTED_AND_VERIFIED",
    platforms: ["pwa", "desktop", "mobile"],
    apiContract: ["GET /api/admin/status", "POST /api/admin/claim-founder", "GET /api/admin/command-center"],
    securityRequirements: ["Single founder DB triggers", "Staff delegation permanently disabled", "Live DB row check in requireFounder"],
    dependencies: ["identity.awe_id", "core.sqlite"],
    testEvidence: "tests/api.test.ts (test 2, 3) + Playwright live verification"
  },
  {
    id: "security.reputation",
    domain: "Security",
    title: "Peer Reputation Scoring & Signed Abuse Reporting",
    status: "IMPLEMENTED_AND_VERIFIED",
    platforms: ["pwa", "desktop", "mobile", "sdk"],
    apiContract: ["GET /api/security/reputation", "POST /api/security/reputation/report", "GET /api/security/threat-model"],
    securityRequirements: ["Rate-limited reporting", "Self-report abuse protection", "Immutable audit trail"],
    dependencies: ["identity.awe_id", "core.sqlite"],
    testEvidence: "tests/protocol.test.ts"
  },
  {
    id: "platform.pwa",
    domain: "Multiplatform",
    title: "Installable Progressive Web App (Manifest, Workbox SW, Offline Banner)",
    status: "IMPLEMENTED_AND_VERIFIED",
    platforms: ["pwa", "mobile", "desktop"],
    apiContract: ["vite.config.ts (VitePWA)"],
    securityRequirements: ["API and WS routes excluded from SW navigate fallback"],
    dependencies: ["core.sqlite"],
    testEvidence: "vite build succeeds cleanly with SW generation"
  },
  {
    id: "platform.desktop_tauri",
    domain: "Multiplatform",
    title: "Tauri v2 Desktop Shell (Windows/Linux/macOS source config)",
    status: "PARTIALLY_IMPLEMENTED",
    platforms: ["desktop"],
    apiContract: ["src-tauri/tauri.conf.json", "src-tauri/Cargo.toml"],
    securityRequirements: ["OS credential store intended for private keys"],
    dependencies: ["platform.pwa"],
    testEvidence: "Blocked: rustc/cargo unavailable in container for native desktop binary compilation"
  },
  {
    id: "networking.native_libp2p_dht",
    domain: "Networking",
    title: "Native libp2p DHT / NAT Traversal / Multi-Region Relay",
    status: "BLOCKED",
    platforms: ["desktop", "mobile"],
    apiContract: ["src-tauri/src/lib.rs"],
    securityRequirements: ["Noise authenticated encryption + PeerId pinning"],
    dependencies: ["sdk.rust"],
    testEvidence: "Blocked: requires native Rust toolchain and two-device WAN testbed"
  },
  {
    id: "security.pqc_hybrid",
    domain: "Security",
    title: "Standardized Post-Quantum Crypto (ML-KEM-768, ML-DSA-65, SLH-DSA-SHA2-128s) & Hybrid Ed25519+ML-DSA-65",
    status: "IMPLEMENTED_AND_VERIFIED",
    platforms: ["pwa", "desktop", "mobile", "sdk"],
    apiContract: ["GET /api/pqc/registry", "POST /api/pqc/self-test", "POST /api/pqc/hybrid/verify"],
    securityRequirements: ["Uses audited @noble/post-quantum v0.8.0", "No custom crypto math", "Tamper rejection tested"],
    dependencies: ["core.crypto"],
    testEvidence: "tests/securityAndPayments.test.ts (real FIPS 203/204/205 round-trips)",
    notes: "Hardware OS keystore isolation and independent external audit of full envelope remain pending."
  },
  {
    id: "security.genesis_authority",
    domain: "Security",
    title: "Independent Genesis Authority Manifest & Hybrid-Signed Network Rules",
    status: "IMPLEMENTED_AND_VERIFIED",
    platforms: ["pwa", "desktop", "sdk"],
    apiContract: ["GET /api/genesis/manifest", "POST /api/genesis/anchor", "POST /api/genesis/verify", "POST /api/admin/rules/sign"],
    securityRequirements: ["Decoupled from active Node", "Immutable SQLite triggers", "Dual Ed25519+ML-DSA-65 verification"],
    dependencies: ["security.pqc_hybrid", "security.single_admin"],
    testEvidence: "tests/securityAndPayments.test.ts"
  },
  {
    id: "security.recovery_qr",
    domain: "Identity",
    title: "Security Center: Scrypt Recovery Codes, QR Device Pairing, Key Rotation/Revocation & Remote Session Logout",
    status: "IMPLEMENTED_AND_VERIFIED",
    platforms: ["pwa", "desktop", "mobile"],
    apiContract: [
      "GET /api/security/overview",
      "POST /api/security/recovery-codes/generate",
      "POST /api/auth/recovery-login",
      "POST /api/auth/qr/challenge",
      "POST /api/auth/qr/approve",
      "GET /api/auth/qr/poll/:code",
      "POST /api/security/keys/rotate",
      "POST /api/security/keys/:id/revoke",
      "DELETE /api/security/sessions/:tokenPrefix"
    ],
    securityRequirements: ["Single-use scrypt recovery codes", "AES-256-GCM encrypted QR pairing tokens", "Immediate session kill"],
    dependencies: ["identity.awe_id", "security.pqc_hybrid"],
    testEvidence: "tests/securityAndPayments.test.ts"
  },
  {
    id: "payments.onecoin_module",
    domain: "Economy & Payments",
    title: "Reusable ONECOIN Payment Module, Merchant API, Transparent 1–5% ONEBANK Fees, Refunds, Disputes & HMAC Webhooks",
    status: "IMPLEMENTED_AND_VERIFIED",
    platforms: ["pwa", "desktop", "mobile", "sdk"],
    apiContract: [
      "GET /api/payments/fee-schedule",
      "PUT /api/admin/payments/fee-schedule",
      "POST /api/payments/merchants",
      "POST /api/payments/intents",
      "POST /api/payments/intents/:id/pay",
      "POST /api/payments/intents/:id/verify",
      "POST /api/payments/intents/:id/refund",
      "POST /api/payments/disputes",
      "POST /api/admin/payments/disputes/:id/resolve",
      "sdk/js/awenet-pay.ts"
    ],
    securityRequirements: [
      "1-5% fee enforced in DB CHECK constraint",
      "Separate acct_fees ledger line",
      "Honest locally_verified finality label",
      "Daily spending limit enforcement",
      "SSRF-safe webhook validation & HMAC-SHA256 signing"
    ],
    dependencies: ["economy.onecoin", "core.sqlite"],
    testEvidence: "tests/securityAndPayments.test.ts"
  }
];

export const DETERMINISTIC_TEST_VECTORS = {
  vectorVersion: "1.0.0",
  jwkCanonicalization: {
    description: "Sort top-level JWK object keys lexicographically, serialize with compact JSON (no spaces), compute lowercase SHA-256 hex digest. aweId = 'awe_' + digest[0..24]; fingerprint = 4x4 colon-separated groups of digest[0..16].",
    inputJwk: {
      x: "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo",
      crv: "Ed25519",
      kty: "OKP"
    },
    canonicalJson: '{"crv":"Ed25519","kty":"OKP","x":"11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo"}',
    sha256Hex: sha256Hex('{"crv":"Ed25519","kty":"OKP","x":"11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo"}'),
    expectedAweId: computeAweIdFromJwk({
      crv: "Ed25519",
      kty: "OKP",
      x: "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo"
    }).aweId,
    expectedFingerprint: computeAweIdFromJwk({
      crv: "Ed25519",
      kty: "OKP",
      x: "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo"
    }).fingerprint
  },
  authTranscripts: {
    registerFormat: "AWENET/AUTH/REGISTER/V1|<aweId>|<nonce>",
    loginFormat: "AWENET/AUTH/LOGIN/V1|<aweId>|<nonce>",
    packetFormat: "AWENET/PKT/V1|<version>|<type>|<senderAweId>|<timestampMs>|<nonce>|<payloadSha256Hex>",
    examplePacketDigest: sha256Hex('{"hello":"awenet"}'),
    examplePacketTranscript:
      `AWENET/PKT/V1|1.0.0|ping|${computeAweIdFromJwk({ crv: "Ed25519", kty: "OKP", x: "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo" }).aweId}|1700000000000|nonce_vec_001|${sha256Hex('{"hello":"awenet"}')}`
  }
};

export const THREAT_MODEL_SUMMARY = [
  {
    id: "TM-01",
    threat: "Identity Impersonation & Spoofed Packets",
    mitigation: "Every identity derives its permanent AWE-ID from SHA-256 of canonical public JWK. Auth challenges and protocol packets require Ed25519/ECDSA-P256 detached signatures verified server-side.",
    status: "enforced"
  },
  {
    id: "TM-02",
    threat: "Replay Attacks on Signed Messages / Packets",
    mitigation: "Auth challenges are single-use (consumed_at). Protocol v1 packets enforce ±5 minute timestamp skew and persist seen nonces in SQLite protocol_nonces table to reject replays even across restarts.",
    status: "enforced"
  },
  {
    id: "TM-03",
    threat: "Privilege Escalation & Secondary Admin Takeover",
    mitigation: "Exclusive Single-Founder lock enforced in both Express middleware (requireFounder checks live DB row + founder_lock) and SQLite triggers preventing second founders, founder demotion, lock edits, or staff delegation.",
    status: "enforced"
  },
  {
    id: "TM-04",
    threat: "Mutation of System IDs, Ledger History, or Knowledge Revisions",
    mitigation: "SQLite BEFORE UPDATE/DELETE triggers lock AWE-ID, fingerprint, node_id, file id/cid, account IDs, journal_entries/lines, and knowledge_revisions permanently. Only user-chosen uid is editable.",
    status: "enforced"
  },
  {
    id: "TM-05",
    threat: "SQL Injection, Path Traversal, SSRF & XSS",
    mitigation: "100% parameterized SQLite prepared statements, path.resolve trailing-separator confinement for uploads/backups, blocked private/loopback IP ranges on browser probe, safe React bindings and HTML sanitization in Office docs.",
    status: "enforced"
  },
  {
    id: "TM-06",
    threat: "Revoked Devices & Suspended Identities",
    mitigation: "Session revocation and account suspension immediately reject Bearer tokens and signed protocol packets.",
    status: "enforced"
  },
  {
    id: "TM-07",
    threat: "Single-Node Consensus Boundary",
    mitigation: "ONECOIN currently runs on an atomic SQLite ACID double-entry hash-chained ledger. Multi-node BFT consensus finality is explicitly documented as NOT_IMPLEMENTED rather than falsely claimed.",
    status: "documented"
  }
];

export function buildPacketTranscript(parts: {
  version: string;
  type: string;
  senderAweId: string;
  timestampMs: number;
  nonce: string;
  payloadSha256: string;
}): string {
  return `AWENET/PKT/V1|${parts.version}|${parts.type}|${parts.senderAweId}|${parts.timestampMs}|${parts.nonce}|${parts.payloadSha256}`;
}

export function registerProtocolGateway(
  app: Express,
  store: AwenetDatabase,
  requireAuth: RequestHandler
) {
  // Prune expired replay nonces safely
  const pruneExpiredNonces = () => {
    try {
      store.db.prepare("DELETE FROM protocol_nonces WHERE expires_at < ?").run(Date.now());
    } catch {
      // non-fatal
    }
  };

  // Public open protocol manifest — zero auth required so any third-party client can bootstrap
  app.get("/api/protocol/v1/manifest", (_req, res) => {
    res.json({
      protocol: "AWENET",
      version: PROTOCOL_VERSION,
      supportedVersions: SUPPORTED_PROTOCOL_VERSIONS,
      wireEncoding: "utf-8/json",
      identityScheme: {
        algorithms: ["Ed25519", "ECDSA-P256"],
        canonicalization: "sorted-keys-compact-json",
        aweIdDerivation: "awe_ + sha256(canonicalPublicJwkHex)[0..24]",
        fingerprintDerivation: "4x4 colon-separated sha256(canonicalPublicJwkHex)[0..16]",
        immutableSystemIds: true,
        editableUserHandle: "uid (8-10 lowercase alphanumeric chars)"
      },
      transports: {
        httpsRest: "/api",
        websocket: "/ws",
        protocolGateway: "/api/protocol/v1",
        nativeLibp2p: "planned_external_rust_repo"
      },
      securityPolicy: {
        singleFounderExclusive: true,
        replayProtectionWindowMs: MAX_PACKET_SKEW_MS,
        balanceConfiscationImpossible: true,
        mandatoryAuthForMutations: true,
        appendOnlyLedger: true
      },
      transcripts: {
        register: "AWENET/AUTH/REGISTER/V1|<aweId>|<nonce>",
        login: "AWENET/AUTH/LOGIN/V1|<aweId>|<nonce>",
        packet: "AWENET/PKT/V1|<version>|<type>|<senderAweId>|<timestampMs>|<nonce>|<payloadSha256Hex>"
      },
      errorCodes: [
        "unsupported_protocol_version",
        "unsupported_algorithm",
        "malformed_packet",
        "timestamp_out_of_window",
        "replay_detected",
        "invalid_signature",
        "identity_revoked_or_suspended",
        "awe_id_mismatch",
        "immutable_id",
        "single_admin_only"
      ],
      sdks: [
        { language: "TypeScript/JavaScript", path: "sdk/js/awenet-client.ts", status: "verified" },
        { language: "Python 3", path: "sdk/python/awenet_client.py", status: "verified" },
        { language: "Rust", path: "sdk/rust/src/lib.rs", status: "source_skeleton_blocked_no_rustc" }
      ],
      timestamp: Date.now()
    });
  });

  // Machine-readable Feature Registry
  app.get("/api/protocol/v1/features", (req, res) => {
    const statusFilter = typeof req.query.status === "string" ? req.query.status : "";
    const filtered = statusFilter ? FEATURE_REGISTRY.filter(f => f.status === statusFilter) : FEATURE_REGISTRY;
    const summary: Record<string, number> = {
      IMPLEMENTED_AND_VERIFIED: 0,
      IMPLEMENTED_BUT_NOT_VERIFIED: 0,
      PARTIALLY_IMPLEMENTED: 0,
      NOT_IMPLEMENTED: 0,
      BLOCKED: 0
    };
    for (const f of FEATURE_REGISTRY) summary[f.status] = (summary[f.status] || 0) + 1;
    res.json({
      protocolVersion: PROTOCOL_VERSION,
      total: FEATURE_REGISTRY.length,
      summary,
      features: filtered
    });
  });

  // Deterministic cross-language conformance vectors
  app.get("/api/protocol/v1/test-vectors", (_req, res) => {
    res.json(DETERMINISTIC_TEST_VECTORS);
  });

  // Protocol Version & Capability Negotiation
  app.post("/api/protocol/v1/negotiate", (req, res) => {
    const parsed = z
      .object({
        clientName: z.string().trim().min(1).max(80).default("external-client"),
        clientLanguage: z.string().trim().min(1).max(40).default("unknown"),
        versions: z.array(z.string().min(1).max(16)).min(1).max(10),
        algorithms: z.array(z.string().min(1).max(32)).min(1).max(6),
        capabilities: z.array(z.string().max(48)).max(24).optional().default([])
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "malformed_packet", details: parsed.error.flatten() });
      return;
    }

    const negotiatedVersion = parsed.data.versions.find(v => SUPPORTED_PROTOCOL_VERSIONS.includes(v));
    if (!negotiatedVersion) {
      res.status(426).json({
        error: "unsupported_protocol_version",
        supportedVersions: SUPPORTED_PROTOCOL_VERSIONS,
        message: "None of the requested AWENET protocol versions are supported by this gateway."
      });
      return;
    }

    const supportedAlgs = ["Ed25519", "ECDSA-P256"];
    const negotiatedAlgorithms = parsed.data.algorithms.filter(a => supportedAlgs.includes(a));
    if (negotiatedAlgorithms.length === 0) {
      res.status(400).json({
        error: "unsupported_algorithm",
        supportedAlgorithms: supportedAlgs,
        message: "Client must support Ed25519 or ECDSA-P256."
      });
      return;
    }

    const serverCaps = ["identity", "search", "knowledge", "sites", "storage", "messaging", "nodes", "wallet", "apps", "reputation"];
    const agreedCaps =
      parsed.data.capabilities.length > 0
        ? parsed.data.capabilities.filter(c => serverCaps.includes(c))
        : serverCaps;

    res.json({
      compatible: true,
      sessionId: `neg_${crypto.randomBytes(8).toString("hex")}`,
      protocolVersion: PROTOCOL_VERSION,
      negotiatedVersion,
      negotiatedAlgorithms,
      agreedCapabilities: agreedCaps,
      serverTimestamp: Date.now(),
      maxPacketSkewMs: MAX_PACKET_SKEW_MS
    });
  });

  // Stateless Protocol v1 Signed Packet Verification with Replay Protection
  app.post("/api/protocol/v1/packet/verify", (req, res) => {
    const parsed = z
      .object({
        version: z.string().min(1).max(16),
        type: z.string().trim().min(1).max(48).regex(/^[a-z0-9._-]+$/i),
        senderAweId: z.string().trim().min(8).max(64),
        algorithm: z.enum(["Ed25519", "ECDSA-P256"]),
        publicKeyJwk: z.record(z.string(), z.unknown()).optional(),
        timestampMs: z.number().int().positive(),
        nonce: z.string().trim().min(8).max(128),
        payload: z.unknown(),
        signature: z.string().min(20).max(1024)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "malformed_packet", details: parsed.error.flatten() });
      return;
    }

    const pkt = parsed.data;
    if (!SUPPORTED_PROTOCOL_VERSIONS.includes(pkt.version)) {
      res.status(426).json({ error: "unsupported_protocol_version", supportedVersions: SUPPORTED_PROTOCOL_VERSIONS });
      return;
    }

    const now = Date.now();
    if (Math.abs(now - pkt.timestampMs) > MAX_PACKET_SKEW_MS) {
      res.status(400).json({
        error: "timestamp_out_of_window",
        message: "Packet timestamp exceeds ±5 minute replay protection window.",
        serverTimestamp: now
      });
      return;
    }

    pruneExpiredNonces();

    // Check DB identity status if registered (reject suspended/revoked accounts!)
    const dbUser = store.db
      .prepare("SELECT public_key_jwk, algorithm, status FROM identities WHERE awe_id = ?")
      .get(pkt.senderAweId) as { public_key_jwk: string; algorithm: string; status: string } | undefined;

    if (dbUser && dbUser.status !== "active") {
      res.status(403).json({
        error: "identity_revoked_or_suspended",
        message: "Sender identity is suspended or revoked by network policy."
      });
      return;
    }

    let jwk: JsonWebKey | null = null;
    let alg: KeyAlgorithm = pkt.algorithm;
    if (dbUser) {
      jwk = JSON.parse(dbUser.public_key_jwk) as JsonWebKey;
      alg = dbUser.algorithm === "ECDSA-P256" ? "ECDSA-P256" : "Ed25519";
      if (pkt.publicKeyJwk) {
        if (!isValidPublicJwk(pkt.publicKeyJwk, pkt.algorithm)) {
          res.status(400).json({ error: "malformed_packet", message: "Invalid or private JWK rejected." });
          return;
        }
        const supplied = computeAweIdFromJwk(pkt.publicKeyJwk);
        if (supplied.aweId !== pkt.senderAweId) {
          res.status(401).json({ error: "awe_id_mismatch", message: "Supplied public key does not match senderAweId." });
          return;
        }
      }
    } else if (pkt.publicKeyJwk) {
      if (!isValidPublicJwk(pkt.publicKeyJwk, pkt.algorithm)) {
        res.status(400).json({ error: "malformed_packet", message: "Invalid or private JWK rejected." });
        return;
      }
      const derived = computeAweIdFromJwk(pkt.publicKeyJwk);
      if (derived.aweId !== pkt.senderAweId) {
        res.status(401).json({ error: "awe_id_mismatch", message: "Public key does not derive claimed senderAweId." });
        return;
      }
      jwk = pkt.publicKeyJwk;
    } else {
      res.status(404).json({ error: "unknown_sender_key", message: "Include publicKeyJwk for unregistered conformance packets." });
      return;
    }

    const payloadJson = JSON.stringify(pkt.payload ?? null);
    if (payloadJson.length > 64_000) {
      res.status(413).json({ error: "payload_too_large", message: "Protocol packet payload exceeds 64 KB limit." });
      return;
    }
    const payloadSha256 = sha256Hex(payloadJson);
    const transcript = buildPacketTranscript({
      version: pkt.version,
      type: pkt.type,
      senderAweId: pkt.senderAweId,
      timestampMs: pkt.timestampMs,
      nonce: pkt.nonce,
      payloadSha256
    });

    const verified = verifyDetachedSignature(transcript, pkt.signature, jwk, alg);
    if (!verified) {
      res.status(401).json({ error: "invalid_signature", message: "Detached signature verification failed." });
      return;
    }

    // Atomic replay-nonce insertion
    try {
      store.db
        .prepare("INSERT INTO protocol_nonces(nonce, sender_id, expires_at, created_at) VALUES(?, ?, ?, ?)")
        .run(`${pkt.senderAweId}:${pkt.nonce}`, pkt.senderAweId, now + MAX_PACKET_SKEW_MS * 2, now);
    } catch {
      res.status(409).json({ error: "replay_detected", message: "Duplicate packet nonce rejected (replay protection)." });
      return;
    }

    res.json({
      verified: true,
      registeredIdentity: Boolean(dbUser),
      senderAweId: pkt.senderAweId,
      payloadSha256,
      transcript,
      acceptedAt: now
    });
  });

  // Public Security Threat Model & Conformance Check Endpoint
  app.get("/api/security/threat-model", (_req, res) => {
    res.json({
      protocolVersion: PROTOCOL_VERSION,
      defenseInDepth: true,
      note: "AWENET makes unauthorized access and tampering difficult and detectable; it does not claim mathematical impossibility.",
      threats: THREAT_MODEL_SUMMARY
    });
  });

  // Integrity verification of local DB & immutability triggers (authenticated)
  app.get("/api/security/audit/integrity", requireAuth, (_req, res) => {
    const pragma = store.db.prepare("PRAGMA integrity_check").get() as { integrity_check?: string } | undefined;
    const triggers = store.db
      .prepare("SELECT name, tbl_name FROM sqlite_master WHERE type = 'trigger' ORDER BY tbl_name, name")
      .all() as Array<{ name: string; tbl_name: string }>;
    const founderCount = Number(
      (store.db.prepare("SELECT COUNT(*) AS c FROM identities WHERE role = 'founder'").get() as { c: number }).c
    );
    const lockRow = store.db.prepare("SELECT 1 FROM system_config WHERE key = 'founder_lock'").get();
    res.json({
      sqliteIntegrityOk: pragma?.integrity_check === "ok",
      schemaVersion: store.schemaVersion,
      activeTriggersCount: triggers.length,
      triggers,
      founderCount,
      founderLocked: Boolean(lockRow),
      singleAdminGuaranteed: founderCount <= 1
    });
  });
}
