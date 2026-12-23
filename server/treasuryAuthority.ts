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
import { ensureMultiLocationFounderSeals } from "./adminAnchor.ts";
import type { AwenetDatabase } from "./db.ts";

function readFounderLock(store: AwenetDatabase): { founderAweId?: string } | null {
  const row = store.db
    .prepare("SELECT value_json FROM system_config WHERE key = 'founder_lock'")
    .get() as { value_json: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.value_json) as { founderAweId?: string };
  } catch {
    return null;
  }
}

export const DEFAULT_CANONICAL_AWENET_HUB =
  "https://ais-pre-xthvaueufzdiw34rbb5hng-405440468201.europe-west2.run.app";

export const MAX_SIGNATURE_DRIFT_MS = 5 * 60_000;

export function getCanonicalHubUrl(): string {
  return (process.env.AWENET_CANONICAL_HUB_URL || DEFAULT_CANONICAL_AWENET_HUB).replace(/\/+$/, "");
}

export function buildWorksCreateTranscript(
  aweId: string,
  rewardMinor: number,
  title: string,
  timestamp: number,
  nonce: string
): string {
  return `WORKS_NET_CREATE|v1|${aweId}|${rewardMinor}|${sha256Hex(title.trim())}|${timestamp}|${nonce}`;
}

export function buildWorksApproveTranscript(
  aweId: string,
  taskId: string,
  workerId: string,
  rewardMinor: number,
  timestamp: number,
  nonce: string
): string {
  return `WORKS_NET_APPROVE|v1|${aweId}|${taskId}|${workerId}|${rewardMinor}|${timestamp}|${nonce}`;
}

export function buildWorksCancelTranscript(
  aweId: string,
  taskId: string,
  timestamp: number,
  nonce: string
): string {
  return `WORKS_NET_CANCEL|v1|${aweId}|${taskId}|${timestamp}|${nonce}`;
}

export function ensureTreasuryAuthoritySchema(store: AwenetDatabase) {
  store.db.exec(`
    CREATE TABLE IF NOT EXISTS works_authority_nonces (
      nonce TEXT PRIMARY KEY NOT NULL,
      awe_id TEXT NOT NULL,
      action TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS works_payout_proofs (
      task_id TEXT PRIMARY KEY NOT NULL,
      action TEXT NOT NULL,
      founder_awe_id TEXT NOT NULL,
      founder_fingerprint TEXT NOT NULL,
      founder_algorithm TEXT NOT NULL,
      transcript TEXT NOT NULL,
      signature TEXT NOT NULL,
      nonce TEXT NOT NULL,
      signed_at INTEGER NOT NULL,
      anchor_checksum TEXT,
      ledger_entry_id TEXT,
      entry_hash TEXT,
      worker_id TEXT,
      reward_minor INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);
}

export interface FounderSignatureInput {
  founderSignature?: string;
  founderTimestamp?: number;
  founderNonce?: string;
}

export interface VerifyFounderActionResult {
  ok: boolean;
  error?: string;
  message?: string;
  founderAweId?: string;
  founderFingerprint?: string;
  founderAlgorithm?: KeyAlgorithm;
  transcript?: string;
  signature?: string;
  nonce?: string;
  signedAt?: number;
  anchorChecksum?: string | null;
}

/**
 * Cryptographically verifies that an action was signed by the REAL Founder Admin's
 * private Ed25519 / ECDSA-P256 key. Even if an attacker forks the open-source code
 * and modifies `role = 'founder'` in SQLite, they cannot forge this signature.
 */
export function verifyFounderNetworkSignature(
  store: AwenetDatabase,
  params: {
    actorAweId: string;
    actorRole: string;
    action: "create" | "approve" | "cancel";
    transcript: string;
    input: FounderSignatureInput;
  }
): VerifyFounderActionResult {
  ensureTreasuryAuthoritySchema(store);

  if (params.actorRole !== "founder") {
    return {
      ok: false,
      error: "forbidden_non_founder",
      message: "Only the Founder Admin can authorize network-funded WORKS treasury actions."
    };
  }

  // Enforce locked Founder identity & optional env-pinned public key (anti-fork!)
  const lock = readFounderLock(store);
  const pinnedAweId = process.env.AWENET_PINNED_FOUNDER_AWE_ID?.trim() || "";
  const pinnedPubX = process.env.AWENET_PINNED_FOUNDER_PUBKEY_X?.trim() || "";

  if (lock && lock.founderAweId !== params.actorAweId) {
    return {
      ok: false,
      error: "founder_lock_mismatch",
      message: "Caller does not match the permanently locked Founder AWE-ID."
    };
  }
  if (pinnedAweId && pinnedAweId !== params.actorAweId) {
    return {
      ok: false,
      error: "pinned_founder_mismatch",
      message: "Caller does not match the pinned canonical AWENET Root Founder AWE-ID."
    };
  }

  const sig = (params.input.founderSignature || "").trim();
  const ts = Number(params.input.founderTimestamp || 0);
  const nonce = (params.input.founderNonce || "").trim();

  if (!sig || !nonce || nonce.length < 12 || nonce.length > 128 || !Number.isFinite(ts) || ts <= 0) {
    return {
      ok: false,
      error: "founder_signature_required",
      message: "A live cryptographic Founder signature is required for network-funded WORKS treasury actions."
    };
  }

  const now = Date.now();
  if (Math.abs(now - ts) > MAX_SIGNATURE_DRIFT_MS) {
    return {
      ok: false,
      error: "signature_expired",
      message: "Founder authorization signature expired. Please retry signing."
    };
  }

  const usedNonce = store.db.prepare("SELECT nonce FROM works_authority_nonces WHERE nonce = ?").get(nonce);
  if (usedNonce) {
    return {
      ok: false,
      error: "signature_replayed",
      message: "This Founder authorization nonce was already used."
    };
  }

  // Load Founder public key from identities table (and verify against immutable anchor!)
  const ident = store.db
    .prepare("SELECT awe_id, algorithm, public_key_jwk, fingerprint FROM identities WHERE awe_id = ?")
    .get(params.actorAweId) as { awe_id: string; algorithm: string; public_key_jwk: string; fingerprint: string } | undefined;
  if (!ident) {
    return { ok: false, error: "founder_identity_missing", message: "Founder cryptographic key not found." };
  }

  let pubJwk: JsonWebKey;
  try {
    pubJwk = JSON.parse(ident.public_key_jwk) as JsonWebKey;
  } catch {
    return { ok: false, error: "invalid_founder_key", message: "Stored Founder public key is corrupted." };
  }

  const algorithm: KeyAlgorithm = ident.algorithm === "ECDSA-P256" ? "ECDSA-P256" : "Ed25519";
  if (!isValidPublicJwk(pubJwk, algorithm)) {
    return { ok: false, error: "invalid_founder_key", message: "Stored Founder public key failed validation." };
  }

  // Verify AWE-ID mathematically derives from this exact public key
  const derived = computeAweIdFromJwk(pubJwk);
  if (derived.aweId !== params.actorAweId) {
    return {
      ok: false,
      error: "key_identity_tampered",
      message: "Public key does not cryptographically match the Founder AWE-ID."
    };
  }

  // If immutable anchor exists, ensure public key X matches the sealed anchor
  const anchorReport = ensureMultiLocationFounderSeals(store);
  if (anchorReport.sealed && anchorReport.anchor) {
    if (!anchorReport.integrityOk) {
      return {
        ok: false,
        error: "anchor_integrity_failed",
        message: "Founder immutable anchor integrity check failed. Treasury minting halted."
      };
    }
    const pubX = String((pubJwk as Record<string, unknown>).x || "");
    if (anchorReport.anchor.publicKeySummary.x && pubX !== anchorReport.anchor.publicKeySummary.x) {
      return {
        ok: false,
        error: "anchor_pubkey_mismatch",
        message: "Public key does not match the sealed Founder anchor. Forgery blocked."
      };
    }
  }

  if (pinnedPubX && String((pubJwk as Record<string, unknown>).x || "") !== pinnedPubX) {
    return {
      ok: false,
      error: "pinned_pubkey_mismatch",
      message: "Public key does not match the pinned canonical AWENET Founder key."
    };
  }

  const valid = verifyDetachedSignature(params.transcript, sig, pubJwk, algorithm);
  if (!valid) {
    store.audit(params.actorAweId, "works.forged_signature_blocked", "works", params.action, {
      reason: "invalid_cryptographic_signature"
    });
    return {
      ok: false,
      error: "invalid_founder_signature",
      message: "Cryptographic Founder signature verification failed. Forged request blocked."
    };
  }

  // Consume nonce atomically so this exact signature can never be replayed
  store.db
    .prepare("INSERT INTO works_authority_nonces(nonce, awe_id, action, created_at) VALUES(?, ?, ?, ?)")
    .run(nonce, params.actorAweId, params.action, now);

  return {
    ok: true,
    founderAweId: params.actorAweId,
    founderFingerprint: derived.fingerprint,
    founderAlgorithm: algorithm,
    transcript: params.transcript,
    signature: sig,
    nonce,
    signedAt: ts,
    anchorChecksum: anchorReport.anchor?.sealChecksum ?? null
  };
}

export function recordWorksPayoutProof(
  store: AwenetDatabase,
  taskId: string,
  authResult: VerifyFounderActionResult,
  meta: { action: string; workerId?: string | null; rewardMinor: number; ledgerEntryId?: string | null; entryHash?: string | null }
) {
  ensureTreasuryAuthoritySchema(store);
  store.db
    .prepare(
      `INSERT OR REPLACE INTO works_payout_proofs(
         task_id, action, founder_awe_id, founder_fingerprint, founder_algorithm,
         transcript, signature, nonce, signed_at, anchor_checksum,
         ledger_entry_id, entry_hash, worker_id, reward_minor, created_at
       ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      taskId,
      meta.action,
      authResult.founderAweId || "",
      authResult.founderFingerprint || "",
      authResult.founderAlgorithm || "Ed25519",
      authResult.transcript || "",
      authResult.signature || "",
      authResult.nonce || "",
      authResult.signedAt || Date.now(),
      authResult.anchorChecksum ?? null,
      meta.ledgerEntryId ?? null,
      meta.entryHash ?? null,
      meta.workerId ?? null,
      meta.rewardMinor,
      Date.now()
    );
}

export function verifyStoredWorksProof(store: AwenetDatabase, taskId: string) {
  ensureTreasuryAuthoritySchema(store);
  const proof = store.db
    .prepare("SELECT * FROM works_payout_proofs WHERE task_id = ?")
    .get(taskId) as Record<string, unknown> | undefined;
  if (!proof) {
    return {
      authentic: false,
      verdict: "REJECTED_MISSING_PROOF" as const,
      reason: "No cryptographic Founder signature proof exists for this network task."
    };
  }

  const founderAweId = String(proof.founder_awe_id);
  const ident = store.db
    .prepare("SELECT algorithm, public_key_jwk FROM identities WHERE awe_id = ?")
    .get(founderAweId) as { algorithm: string; public_key_jwk: string } | undefined;
  if (!ident) {
    return {
      authentic: false,
      verdict: "REJECTED_UNKNOWN_FOUNDER" as const,
      reason: "Founder identity not present on this server."
    };
  }

  let pubJwk: JsonWebKey;
  try {
    pubJwk = JSON.parse(ident.public_key_jwk) as JsonWebKey;
  } catch {
    return {
      authentic: false,
      verdict: "REJECTED_CORRUPT_KEY" as const,
      reason: "Founder public key cannot be parsed."
    };
  }

  const alg: KeyAlgorithm = ident.algorithm === "ECDSA-P256" ? "ECDSA-P256" : "Ed25519";
  const sigOk = verifyDetachedSignature(String(proof.transcript), String(proof.signature), pubJwk, alg);
  const derived = computeAweIdFromJwk(pubJwk);
  const anchorReport = ensureMultiLocationFounderSeals(store);
  const lockMatches = !anchorReport.sealed || (anchorReport.integrityOk && anchorReport.anchor?.founderAweId === founderAweId);
  const pinnedX = process.env.AWENET_PINNED_FOUNDER_PUBKEY_X?.trim() || "";
  const pinnedOk = !pinnedX || String((pubJwk as Record<string, unknown>).x || "") === pinnedX;

  let ledgerLinked = false;
  if (proof.ledger_entry_id) {
    const je = store.db
      .prepare("SELECT entry_hash, signature FROM journal_entries WHERE id = ?")
      .get(String(proof.ledger_entry_id)) as { entry_hash: string; signature: string | null } | undefined;
    ledgerLinked = Boolean(je && je.entry_hash === String(proof.entry_hash) && je.signature === String(proof.signature));
  } else {
    ledgerLinked = proof.action === "create";
  }

  const authentic = sigOk && derived.aweId === founderAweId && lockMatches && pinnedOk && ledgerLinked;
  return {
    authentic,
    verdict: authentic ? ("AUTHENTIC_AWENET_PAYOUT" as const) : ("REJECTED_FORGED_OR_FORK" as const),
    checks: {
      signatureValid: sigOk,
      identityDerivedFromKey: derived.aweId === founderAweId,
      anchorMatches: lockMatches,
      pinnedKeyMatches: pinnedOk,
      ledgerHashLinked: ledgerLinked
    },
    proof: {
      taskId: String(proof.task_id),
      action: String(proof.action),
      founderAweId,
      founderFingerprint: String(proof.founder_fingerprint),
      founderAlgorithm: String(proof.founder_algorithm),
      workerId: proof.worker_id ? String(proof.worker_id) : null,
      rewardMinor: Number(proof.reward_minor),
      ledgerEntryId: proof.ledger_entry_id ? String(proof.ledger_entry_id) : null,
      entryHash: proof.entry_hash ? String(proof.entry_hash) : null,
      anchorChecksum: proof.anchor_checksum ? String(proof.anchor_checksum) : null,
      signaturePreview: String(proof.signature).slice(0, 24) + "…",
      signedAt: Number(proof.signed_at)
    }
  };
}

export function registerTreasuryAuthorityRoutes(
  app: Express,
  store: AwenetDatabase,
  requireAuth: RequestHandler
) {
  ensureTreasuryAuthoritySchema(store);

  app.get("/api/works/authority-status", (_req, res) => {
    const anchor = ensureMultiLocationFounderSeals(store);
    const signedProofsCount = Number(
      (store.db.prepare("SELECT COUNT(*) AS c FROM works_payout_proofs").get() as { c: number }).c
    );
    const blockedAttemptsCount = Number(
      (
        store.db
          .prepare("SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'works.forged_signature_blocked'")
          .get() as { c: number }
      ).c
    );
    res.json({
      canonicalHubUrl: getCanonicalHubUrl(),
      envKeyPinned: Boolean(process.env.AWENET_PINNED_FOUNDER_PUBKEY_X?.trim()),
      founderSealed: anchor.sealed,
      anchorIntegrityOk: anchor.integrityOk,
      founderAweId: anchor.anchor?.founderAweId ?? null,
      founderFingerprint: anchor.anchor?.founderFingerprint ?? null,
      signedProofsCount,
      blockedAttemptsCount,
      enforcement: "ed25519_detached_signature_plus_ledger_mint_lock",
      summary: "Every network-funded WORKS task and ONECOIN treasury payout requires a live cryptographic signature from the real Founder private key and is bound to the immutable ledger hash chain."
    });
  });

  app.get("/api/works/:id/proof", requireAuth, (req, res) => {
    const taskId = String(req.params.id);
    const result = verifyStoredWorksProof(store, taskId);
    res.status(result.authentic ? 200 : 404).json({
      ...result,
      canonicalHubUrl: getCanonicalHubUrl()
    });
  });

  app.post("/api/works/:id/verify-proof", (req, res) => {
    const parsed = z.object({ checkCanonical: z.boolean().optional().default(false) }).safeParse(req.body || {});
    const taskId = String(req.params.id);
    const result = verifyStoredWorksProof(store, taskId);
    res.status(result.authentic ? 200 : 400).json({
      ...result,
      canonicalHubUrl: getCanonicalHubUrl(),
      checkedCanonicalRequested: parsed.success ? parsed.data.checkCanonical : false,
      noncePreview: crypto.randomBytes(4).toString("hex")
    });
  });
}
