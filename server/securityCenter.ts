import crypto from "node:crypto";
import type { Express, RequestHandler } from "express";
import { z } from "zod";
import { hashPassword, randomToken, sha256Hex, verifyPassword } from "./crypto.ts";
import type { AwenetDatabase } from "./db.ts";
import {
  generateHybridKeyPair,
  hybridSign,
  hybridVerify,
  mlDsa65Keygen,
  mlKem768Keygen,
  PQC_ALGORITHM_REGISTRY,
  runPqcSelfTest,
  slhDsaKeygen,
  type HybridSignatureEnvelope
} from "./pqc.ts";

// Ephemeral AES-256-GCM key protecting short-lived QR pairing tokens in SQLite
const QR_ENC_KEY = process.env.AWENET_QR_KEY
  ? crypto.createHash("sha256").update(process.env.AWENET_QR_KEY).digest()
  : crypto.randomBytes(32);

function encryptQrToken(token: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", QR_ENC_KEY, iv);
  const enc = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64")}.${tag.toString("base64")}.${enc.toString("base64")}`;
}

function decryptQrToken(payload: string): string | null {
  try {
    const [ivB64, tagB64, dataB64] = payload.split(".");
    if (!ivB64 || !tagB64 || !dataB64) return null;
    const decipher = crypto.createDecipheriv("aes-256-gcm", QR_ENC_KEY, Buffer.from(ivB64, "base64"));
    decipher.setAuthTag(Buffer.from(tagB64, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(dataB64, "base64")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export interface IssueSessionFn {
  (aweId: string, deviceId: string | null): { token: string; expiresAt: number };
}

export function registerSecurityCenter(
  app: Express,
  store: AwenetDatabase,
  requireAuth: RequestHandler,
  requireFounder: RequestHandler,
  issueSession: IssueSessionFn
) {
  // Simple in-memory rate limit for recovery code & QR login attempts
  const recoveryAttempts = new Map<string, { count: number; resetAt: number }>();
  const checkRateLimit = (key: string, max: number, windowMs: number): boolean => {
    const now = Date.now();
    const cur = recoveryAttempts.get(key);
    if (!cur || now > cur.resetAt) {
      recoveryAttempts.set(key, { count: 1, resetAt: now + windowMs });
      return true;
    }
    if (cur.count >= max) return false;
    cur.count += 1;
    return true;
  };

  // =========================================================================
  // 1. Post-Quantum Crypto-Agility Registry & Live Self-Test
  // =========================================================================
  app.get("/api/pqc/registry", (_req, res) => {
    res.json({
      algorithms: PQC_ALGORITHM_REGISTRY,
      hybridDefault: "Hybrid-Ed25519+ML-DSA-65",
      library: "@noble/post-quantum@0.8.0",
      honestNotice:
        "ML-KEM-768 (FIPS 203), ML-DSA-65 (FIPS 204), and SLH-DSA-SHA2-128s (FIPS 205) run natively via audited pure-JS implementations. Full OS hardware keystore isolation and independent external audit remain pending."
    });
  });

  app.post("/api/pqc/self-test", requireAuth, (_req, res) => {
    const report = runPqcSelfTest();
    res.json(report);
  });

  app.post("/api/pqc/hybrid/verify", requireAuth, (req, res) => {
    const parsed = z
      .object({
        message: z.string().min(1).max(16000),
        envelope: z.object({
          algorithm: z.literal("Hybrid-Ed25519+ML-DSA-65"),
          messageHash: z.string().length(64),
          ed25519SignatureB64: z.string().min(10),
          mlDsa65SignatureB64: z.string().min(10),
          signedAt: z.number()
        }),
        ed25519PublicJwk: z.record(z.string(), z.unknown()),
        mlDsa65PublicKeyB64: z.string().min(20)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const result = hybridVerify(
      parsed.data.message,
      parsed.data.envelope as HybridSignatureEnvelope,
      parsed.data.ed25519PublicJwk as JsonWebKey,
      parsed.data.mlDsa65PublicKeyB64
    );
    res.json(result);
  });

  // =========================================================================
  // 2. Independent Genesis Authority Manifest & Signed Network Rules
  // =========================================================================
  app.get("/api/genesis/manifest", (_req, res) => {
    const row = store.db.prepare("SELECT * FROM genesis_authority WHERE id = 'genesis_root'").get() as
      | Record<string, unknown>
      | undefined;
    const latestRule = store.db
      .prepare("SELECT * FROM signed_network_rules ORDER BY version DESC LIMIT 1")
      .get() as Record<string, unknown> | undefined;

    if (!row) {
      res.json({
        anchored: false,
        manifest: null,
        latestSignedRules: latestRule ? JSON.parse(String(latestRule.rules_json)) : null
      });
      return;
    }
    res.json({
      anchored: true,
      rootAweId: String(row.root_awe_id),
      algorithm: String(row.algorithm),
      rootPublicKey: JSON.parse(String(row.root_public_key_json)),
      pqcPublicKeyB64: String(row.pqc_public_key_b64),
      manifest: JSON.parse(String(row.manifest_json)),
      manifestHash: String(row.manifest_hash),
      classicalSignature: String(row.classical_signature),
      pqcSignature: String(row.pqc_signature),
      createdAt: Number(row.created_at),
      latestSignedRules: latestRule
        ? {
            id: String(latestRule.id),
            version: Number(latestRule.version),
            rulesHash: String(latestRule.rules_hash),
            signerAweId: String(latestRule.signer_awe_id),
            rules: JSON.parse(String(latestRule.rules_json)),
            createdAt: Number(latestRule.created_at)
          }
        : null
    });
  });

  app.post("/api/genesis/anchor", requireAuth, requireFounder, (req, res) => {
    const existing = store.db.prepare("SELECT id FROM genesis_authority WHERE id = 'genesis_root'").get();
    if (existing) {
      res.status(409).json({
        error: "genesis_already_anchored",
        message: "Genesis Authority manifest is already anchored and permanently immutable."
      });
      return;
    }
    const parsed = z
      .object({
        networkName: z.string().trim().min(2).max(60).default("AWENET Mainnet v1.0"),
        statement: z
          .string()
          .trim()
          .max(400)
          .default("Independent Founder Root of Trust decoupled from any single active node.")
      })
      .safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }

    const keys = generateHybridKeyPair();
    const createdAt = Date.now();
    const manifestObj = {
      schema: "AWENET/GENESIS/V1",
      networkName: parsed.data.networkName,
      rootAweId: req.authUser!.aweId,
      algorithm: keys.algorithm,
      combinedFingerprint: keys.combinedFingerprint,
      statement: parsed.data.statement,
      createdAt,
      nodeIndependence: true,
      singleFounderPolicy: true
    };
    const manifestJson = JSON.stringify(manifestObj);
    const manifestHash = sha256Hex(manifestJson);
    const sigEnv = hybridSign(manifestJson, keys.ed25519PrivateJwk, keys.mlDsa65SecretKeyB64);

    store.db
      .prepare(
        `INSERT INTO genesis_authority(
           id, root_awe_id, algorithm, root_public_key_json, pqc_public_key_b64,
           manifest_json, manifest_hash, classical_signature, pqc_signature, created_at
         ) VALUES('genesis_root', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        req.authUser!.aweId,
        keys.algorithm,
        JSON.stringify(keys.ed25519PublicJwk),
        keys.mlDsa65PublicKeyB64,
        manifestJson,
        manifestHash,
        sigEnv.ed25519SignatureB64,
        sigEnv.mlDsa65SignatureB64,
        createdAt
      );

    // Record public operational key entry (no private key ever persisted in DB)
    const opKeyId = `opk_${crypto.randomBytes(6).toString("hex")}`;
    store.db
      .prepare(
        `INSERT INTO operational_keys(id, awe_id, purpose, algorithm, public_key_b64, fingerprint, status, created_at)
         VALUES(?, ?, 'admin_ops', ?, ?, ?, 'active', ?)`
      )
      .run(opKeyId, req.authUser!.aweId, keys.algorithm, keys.mlDsa65PublicKeyB64, keys.combinedFingerprint, createdAt);

    store.audit(req.authUser!.aweId, "genesis.anchored", "genesis_authority", "genesis_root", {
      algorithm: keys.algorithm,
      manifestHash,
      combinedFingerprint: keys.combinedFingerprint
    });

    res.status(201).json({
      ok: true,
      manifest: manifestObj,
      manifestHash,
      algorithm: keys.algorithm,
      combinedFingerprint: keys.combinedFingerprint,
      offlineRootBackup: {
        warning: "Save these private keys offline once. The server never stores Genesis private keys.",
        ed25519PrivateJwk: keys.ed25519PrivateJwk,
        mlDsa65SecretKeyB64: keys.mlDsa65SecretKeyB64
      }
    });
  });

  app.post("/api/genesis/verify", (_req, res) => {
    const row = store.db.prepare("SELECT * FROM genesis_authority WHERE id = 'genesis_root'").get() as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      res.status(404).json({ error: "genesis_not_anchored", verified: false });
      return;
    }
    const manifestJson = String(row.manifest_json);
    const recomputedHash = sha256Hex(manifestJson);
    const storedHash = String(row.manifest_hash);
    const hybrid = hybridVerify(
      manifestJson,
      {
        algorithm: "Hybrid-Ed25519+ML-DSA-65",
        messageHash: storedHash,
        ed25519SignatureB64: String(row.classical_signature),
        mlDsa65SignatureB64: String(row.pqc_signature),
        signedAt: Number(row.created_at)
      },
      JSON.parse(String(row.root_public_key_json)) as JsonWebKey,
      String(row.pqc_public_key_b64)
    );
    res.json({
      verified: recomputedHash === storedHash && hybrid.valid,
      hashMatch: recomputedHash === storedHash,
      ed25519Valid: hybrid.ed25519Valid,
      mlDsa65Valid: hybrid.mlDsa65Valid,
      algorithm: String(row.algorithm),
      rootAweId: String(row.root_awe_id),
      manifestHash: storedHash
    });
  });

  app.post("/api/admin/rules/sign", requireAuth, requireFounder, (_req, res) => {
    const rules = store.db
      .prepare("SELECT id, title, body, category, updated_at FROM network_rules WHERE active = 1 ORDER BY id ASC")
      .all() as Array<Record<string, unknown>>;
    const last = store.db
      .prepare("SELECT MAX(version) AS v FROM signed_network_rules")
      .get() as { v: number | null };
    const version = (last?.v || 0) + 1;
    const keys = generateHybridKeyPair();
    const rulesJson = JSON.stringify({ version, rules, signedAt: Date.now() });
    const rulesHash = sha256Hex(rulesJson);
    const env = hybridSign(rulesJson, keys.ed25519PrivateJwk, keys.mlDsa65SecretKeyB64);
    const id = `srule_v${version}_${crypto.randomBytes(4).toString("hex")}`;
    store.db
      .prepare(
        `INSERT INTO signed_network_rules(
           id, version, rules_json, rules_hash, classical_signature, pqc_signature, signer_awe_id, created_at
         ) VALUES(?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, version, rulesJson, rulesHash, env.ed25519SignatureB64, env.mlDsa65SignatureB64, _req.authUser!.aweId, Date.now());
    store.audit(_req.authUser!.aweId, "rules.signed", "signed_network_rules", id, { version, rulesHash });
    res.status(201).json({
      ok: true,
      id,
      version,
      rulesHash,
      ruleCount: rules.length,
      algorithm: keys.algorithm
    });
  });

  // =========================================================================
  // 3. Security Center Overview, Key Rotation & Revocation, Session Control
  // =========================================================================
  app.get("/api/security/overview", requireAuth, (req, res) => {
    const aweId = req.authUser!.aweId;
    const now = Date.now();
    const currentHash = req.headers.authorization?.startsWith("Bearer ")
      ? sha256Hex(req.headers.authorization.slice(7).trim())
      : "";

    const idRow = store.db
      .prepare("SELECT algorithm, passcode_hash, netskl_issued_at, role FROM identities WHERE awe_id = ?")
      .get(aweId) as { algorithm: string; passcode_hash: string | null; netskl_issued_at: number | null; role: string };

    const passkeyCount = Number(
      (store.db.prepare("SELECT COUNT(*) AS c FROM passkeys WHERE awe_id = ?").get(aweId) as { c: number }).c
    );
    const unusedRecoveryCount = Number(
      (
        store.db
          .prepare("SELECT COUNT(*) AS c FROM recovery_codes WHERE awe_id = ? AND used_at IS NULL")
          .get(aweId) as { c: number }
      ).c
    );

    const sessions = store.db
      .prepare(
        `SELECT s.token_hash, s.device_id, s.created_at, s.expires_at, d.label, d.platform
         FROM sessions s LEFT JOIN devices d ON d.id = s.device_id
         WHERE s.awe_id = ? AND s.revoked_at IS NULL AND s.expires_at > ?
         ORDER BY s.created_at DESC`
      )
      .all(aweId, now) as Array<Record<string, unknown>>;

    const opKeys = store.db
      .prepare(
        "SELECT id, purpose, algorithm, fingerprint, status, replaces_key_id, created_at, revoked_at FROM operational_keys WHERE awe_id = ? ORDER BY created_at DESC LIMIT 30"
      )
      .all(aweId) as Array<Record<string, unknown>>;

    const revoked = store.db
      .prepare("SELECT key_fingerprint, reason, revoked_by, revoked_at FROM revoked_keys WHERE awe_id = ? ORDER BY revoked_at DESC LIMIT 30")
      .all(aweId) as Array<Record<string, unknown>>;

    const limitRow = store.db
      .prepare("SELECT daily_limit_minor, updated_at FROM user_security_limits WHERE awe_id = ?")
      .get(aweId) as { daily_limit_minor: number; updated_at: number } | undefined;

    const events = store.db
      .prepare("SELECT id, action, target_type, target_id, created_at FROM audit_logs WHERE actor_id = ? ORDER BY created_at DESC LIMIT 20")
      .all(aweId) as Array<Record<string, unknown>>;

    const activePqcKey = opKeys.some(k => String(k.status) === "active" && String(k.algorithm).includes("ML-"));
    const checks = [
      { id: "passcode", label: "Passcode protection enabled", passed: Boolean(idRow?.passcode_hash), weight: 20 },
      { id: "netskl", label: ".netskl encrypted backup exported", passed: Boolean(idRow?.netskl_issued_at), weight: 20 },
      { id: "recovery", label: "Unused recovery codes stored", passed: unusedRecoveryCount > 0, weight: 20 },
      { id: "pqc_key", label: "Post-quantum operational key active", passed: activePqcKey, weight: 20 },
      { id: "passkey", label: "WebAuthn passkey or custom daily limit", passed: passkeyCount > 0 || Boolean(limitRow), weight: 20 }
    ];
    const score = checks.reduce((sum, c) => sum + (c.passed ? c.weight : 0), 0);

    res.json({
      score,
      checks,
      algorithm: idRow?.algorithm || "Ed25519",
      role: idRow?.role || "user",
      unusedRecoveryCodes: unusedRecoveryCount,
      passkeyCount,
      dailyLimitOnecoin: (limitRow?.daily_limit_minor ?? 10000000) / 1000,
      sessions: sessions.map(s => ({
        tokenPrefix: String(s.token_hash).slice(0, 12),
        deviceId: s.device_id ? String(s.device_id) : null,
        deviceLabel: s.label ? String(s.label) : "Unlabeled session",
        platform: s.platform ? String(s.platform) : "Web / API",
        createdAt: Number(s.created_at),
        expiresAt: Number(s.expires_at),
        current: String(s.token_hash) === currentHash
      })),
      operationalKeys: opKeys.map(k => ({
        id: String(k.id),
        purpose: String(k.purpose),
        algorithm: String(k.algorithm),
        fingerprint: String(k.fingerprint),
        status: String(k.status),
        replacesKeyId: k.replaces_key_id ? String(k.replaces_key_id) : null,
        createdAt: Number(k.created_at),
        revokedAt: k.revoked_at ? Number(k.revoked_at) : null
      })),
      revokedKeys: revoked.map(r => ({
        fingerprint: String(r.key_fingerprint),
        reason: String(r.reason),
        revokedBy: String(r.revoked_by),
        revokedAt: Number(r.revoked_at)
      })),
      recentEvents: events.map(e => ({
        id: String(e.id),
        action: String(e.action),
        targetType: String(e.target_type),
        targetId: String(e.target_id),
        createdAt: Number(e.created_at)
      }))
    });
  });

  app.post("/api/security/keys/rotate", requireAuth, (req, res) => {
    const parsed = z
      .object({
        purpose: z.enum(["signing", "encryption", "kem", "recovery"]).default("signing"),
        algorithm: z.enum(["ML-DSA-65", "ML-KEM-768", "SLH-DSA-SHA2-128s"]).default("ML-DSA-65")
      })
      .safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }

    const generated =
      parsed.data.algorithm === "ML-KEM-768"
        ? mlKem768Keygen()
        : parsed.data.algorithm === "SLH-DSA-SHA2-128s"
          ? slhDsaKeygen()
          : mlDsa65Keygen();

    const prev = store.db
      .prepare("SELECT id FROM operational_keys WHERE awe_id = ? AND purpose = ? AND status = 'active' LIMIT 1")
      .get(req.authUser!.aweId, parsed.data.purpose) as { id: string } | undefined;

    const now = Date.now();
    const id = `opk_${crypto.randomBytes(6).toString("hex")}`;
    if (prev) {
      store.db.prepare("UPDATE operational_keys SET status = 'rotated' WHERE id = ?").run(prev.id);
    }
    store.db
      .prepare(
        `INSERT INTO operational_keys(id, awe_id, purpose, algorithm, public_key_b64, fingerprint, status, replaces_key_id, created_at)
         VALUES(?, ?, ?, ?, ?, ?, 'active', ?, ?)`
      )
      .run(
        id,
        req.authUser!.aweId,
        parsed.data.purpose,
        parsed.data.algorithm,
        generated.publicKeyB64,
        generated.fingerprint,
        prev?.id || null,
        now
      );

    store.audit(req.authUser!.aweId, "security.key_rotated", "operational_key", id, {
      algorithm: parsed.data.algorithm,
      purpose: parsed.data.purpose,
      replaces: prev?.id || null
    });

    res.status(201).json({
      ok: true,
      id,
      algorithm: parsed.data.algorithm,
      purpose: parsed.data.purpose,
      fingerprint: generated.fingerprint,
      publicKeyB64: generated.publicKeyB64,
      oneTimeSecretKeyB64: generated.secretKeyB64,
      warning: "Store the secret key offline immediately. It is not stored on the server."
    });
  });

  app.post("/api/security/keys/:id/revoke", requireAuth, (req, res) => {
    const keyId = String(req.params.id);
    const parsed = z.object({ reason: z.string().trim().min(3).max(200).default("Manual rotation/revocation") }).safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const row = store.db
      .prepare("SELECT id, awe_id, fingerprint, status FROM operational_keys WHERE id = ?")
      .get(keyId) as { id: string; awe_id: string; fingerprint: string; status: string } | undefined;
    if (!row) {
      res.status(404).json({ error: "key_not_found" });
      return;
    }
    if (row.awe_id !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const now = Date.now();
    store.db.prepare("UPDATE operational_keys SET status = 'revoked', revoked_at = ? WHERE id = ?").run(now, keyId);
    store.db
      .prepare(
        "INSERT OR IGNORE INTO revoked_keys(key_fingerprint, awe_id, reason, revoked_by, revoked_at) VALUES(?, ?, ?, ?, ?)"
      )
      .run(row.fingerprint, row.awe_id, parsed.data.reason, req.authUser!.aweId, now);
    store.audit(req.authUser!.aweId, "security.key_revoked", "operational_key", keyId, { reason: parsed.data.reason });
    res.json({ ok: true, id: keyId, fingerprint: row.fingerprint });
  });

  app.delete("/api/security/sessions/:tokenPrefix", requireAuth, (req, res) => {
    const prefix = String(req.params.tokenPrefix).trim();
    if (!/^[a-f0-9]{8,24}$/i.test(prefix)) {
      res.status(400).json({ error: "invalid_token_prefix" });
      return;
    }
    const info = store.db
      .prepare("UPDATE sessions SET revoked_at = ? WHERE awe_id = ? AND token_hash LIKE ? AND revoked_at IS NULL")
      .run(Date.now(), req.authUser!.aweId, `${prefix}%`);
    if (!info.changes) {
      res.status(404).json({ error: "session_not_found" });
      return;
    }
    store.audit(req.authUser!.aweId, "security.session_revoked", "session", prefix, {});
    res.json({ ok: true, revoked: info.changes });
  });

  app.post("/api/security/sessions/revoke-others", requireAuth, (req, res) => {
    const currentHash = req.headers.authorization?.startsWith("Bearer ")
      ? sha256Hex(req.headers.authorization.slice(7).trim())
      : "";
    const info = store.db
      .prepare("UPDATE sessions SET revoked_at = ? WHERE awe_id = ? AND token_hash != ? AND revoked_at IS NULL")
      .run(Date.now(), req.authUser!.aweId, currentHash);
    store.audit(req.authUser!.aweId, "security.other_sessions_revoked", "identity", req.authUser!.aweId, {
      count: info.changes
    });
    res.json({ ok: true, revokedCount: info.changes });
  });

  app.put("/api/security/limits", requireAuth, (req, res) => {
    const parsed = z.object({ dailyLimitOnecoin: z.number().min(1).max(1000000) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", message: "Daily limit must be between 1 and 1,000,000 ONECOIN." });
      return;
    }
    const minor = Math.round(parsed.data.dailyLimitOnecoin * 1000);
    store.db
      .prepare(
        `INSERT INTO user_security_limits(awe_id, daily_limit_minor, updated_at) VALUES(?, ?, ?)
         ON CONFLICT(awe_id) DO UPDATE SET daily_limit_minor = excluded.daily_limit_minor, updated_at = excluded.updated_at`
      )
      .run(req.authUser!.aweId, minor, Date.now());
    store.audit(req.authUser!.aweId, "security.limit_updated", "identity", req.authUser!.aweId, {
      dailyLimitOnecoin: parsed.data.dailyLimitOnecoin
    });
    res.json({ ok: true, dailyLimitOnecoin: minor / 1000 });
  });

  // =========================================================================
  // 4. One-Time Scrypt-Hashed Recovery Codes & Emergency Sign-In
  // =========================================================================
  app.post("/api/security/recovery-codes/generate", requireAuth, (req, res) => {
    const aweId = req.authUser!.aweId;
    const now = Date.now();
    // Invalidate old unused codes
    store.db.prepare("DELETE FROM recovery_codes WHERE awe_id = ? AND used_at IS NULL").run(aweId);
    const plainCodes: string[] = [];
    const insert = store.db.prepare(
      "INSERT INTO recovery_codes(id, awe_id, code_hash, hint, created_at) VALUES(?, ?, ?, ?, ?)"
    );
    for (let i = 0; i < 8; i++) {
      const partA = crypto.randomBytes(2).toString("hex").toUpperCase();
      const partB = crypto.randomBytes(2).toString("hex").toUpperCase();
      const partC = crypto.randomBytes(2).toString("hex").toUpperCase();
      const code = `AWE-${partA}-${partB}-${partC}`;
      plainCodes.push(code);
      insert.run(`rc_${crypto.randomBytes(6).toString("hex")}`, aweId, hashPassword(code), `••••-${partC}`, now);
    }
    store.audit(aweId, "security.recovery_codes_generated", "identity", aweId, { count: plainCodes.length });
    res.status(201).json({
      ok: true,
      codes: plainCodes,
      warning: "Save these 8 one-time recovery codes safely. Each code works exactly once and will never be shown again."
    });
  });

  app.post("/api/auth/recovery-login", (req, res) => {
    const ip = String(req.ip || "local");
    if (!checkRateLimit(`rec:${ip}`, 8, 10 * 60 * 1000)) {
      res.status(429).json({ error: "rate_limited", message: "Too many recovery attempts. Wait 10 minutes." });
      return;
    }
    const parsed = z
      .object({
        identifier: z.string().trim().min(3).max(80), // awe_id or uid
        recoveryCode: z.string().trim().min(8).max(40),
        deviceLabel: z.string().trim().min(1).max(80).default("Recovery Device"),
        platform: z.string().trim().min(1).max(64).default("Web")
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }

    const user = store.db
      .prepare("SELECT awe_id, alias, role, status FROM identities WHERE awe_id = ? OR lower(uid) = lower(?) LIMIT 1")
      .get(parsed.data.identifier, parsed.data.identifier) as
      | { awe_id: string; alias: string; role: string; status: string }
      | undefined;
    if (!user || user.status !== "active") {
      res.status(401).json({ error: "invalid_credentials", message: "Account not found or suspended." });
      return;
    }

    const unused = store.db
      .prepare("SELECT id, code_hash FROM recovery_codes WHERE awe_id = ? AND used_at IS NULL")
      .all(user.awe_id) as Array<{ id: string; code_hash: string }>;

    const matched = unused.find(rc => verifyPassword(parsed.data.recoveryCode.toUpperCase(), rc.code_hash));
    if (!matched) {
      res.status(401).json({ error: "invalid_recovery_code", message: "Invalid or already used recovery code." });
      return;
    }

    // Consume atomically (single-use guarantee)
    const upd = store.db
      .prepare("UPDATE recovery_codes SET used_at = ? WHERE id = ? AND used_at IS NULL")
      .run(Date.now(), matched.id);
    if (!upd.changes) {
      res.status(409).json({ error: "code_already_used" });
      return;
    }

    const deviceId = `dev_${crypto.randomBytes(6).toString("hex")}`;
    const now = Date.now();
    store.db
      .prepare("INSERT INTO devices(id, awe_id, label, platform, created_at, last_seen_at) VALUES(?, ?, ?, ?, ?, ?)")
      .run(deviceId, user.awe_id, parsed.data.deviceLabel, parsed.data.platform, now, now);
    const session = issueSession(user.awe_id, deviceId);
    store.audit(user.awe_id, "auth.recovery_login", "device", deviceId, { recoveryCodeId: matched.id });

    res.json({
      ok: true,
      token: session.token,
      expiresAt: session.expiresAt,
      aweId: user.awe_id,
      alias: user.alias,
      role: user.role
    });
  });

  // =========================================================================
  // 5. QR Device Pairing Login (Passwordless New-Device Authorization)
  // =========================================================================
  app.post("/api/auth/qr/challenge", (req, res) => {
    const parsed = z
      .object({
        deviceLabel: z.string().trim().min(1).max(80).default("New Browser/Mobile"),
        platform: z.string().trim().min(1).max(64).default("PWA")
      })
      .safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const code = randomToken(18);
    const now = Date.now();
    const expiresAt = now + 3 * 60 * 1000;
    store.db
      .prepare(
        "INSERT INTO qr_login_challenges(code, device_label, platform, status, created_at, expires_at) VALUES(?, ?, ?, 'pending', ?, ?)"
      )
      .run(code, parsed.data.deviceLabel, parsed.data.platform, now, expiresAt);
    res.status(201).json({
      code,
      qrPayload: `awenet://pair?code=${code}`,
      expiresAt
    });
  });

  app.post("/api/auth/qr/approve", requireAuth, (req, res) => {
    const parsed = z.object({ code: z.string().trim().min(10).max(80) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const row = store.db
      .prepare("SELECT code, device_label, platform, status, expires_at FROM qr_login_challenges WHERE code = ?")
      .get(parsed.data.code) as Record<string, unknown> | undefined;
    if (!row || String(row.status) !== "pending" || Number(row.expires_at) < Date.now()) {
      res.status(404).json({ error: "challenge_invalid_or_expired", message: "QR pairing code expired or already used." });
      return;
    }

    const deviceId = `dev_${crypto.randomBytes(6).toString("hex")}`;
    const now = Date.now();
    store.db
      .prepare("INSERT INTO devices(id, awe_id, label, platform, created_at, last_seen_at) VALUES(?, ?, ?, ?, ?, ?)")
      .run(deviceId, req.authUser!.aweId, String(row.device_label), String(row.platform), now, now);
    const session = issueSession(req.authUser!.aweId, deviceId);
    const enc = encryptQrToken(session.token);

    const upd = store.db
      .prepare(
        "UPDATE qr_login_challenges SET status = 'approved', approved_by_awe_id = ?, session_token_enc = ? WHERE code = ? AND status = 'pending'"
      )
      .run(req.authUser!.aweId, enc, parsed.data.code);
    if (!upd.changes) {
      res.status(409).json({ error: "already_approved" });
      return;
    }
    store.audit(req.authUser!.aweId, "auth.qr_approved", "device", deviceId, { label: String(row.device_label) });
    res.json({ ok: true, approvedDevice: String(row.device_label) });
  });

  app.get("/api/auth/qr/poll/:code", (req, res) => {
    const code = String(req.params.code);
    const row = store.db
      .prepare("SELECT * FROM qr_login_challenges WHERE code = ?")
      .get(code) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (Number(row.expires_at) < Date.now() && String(row.status) === "pending") {
      store.db.prepare("UPDATE qr_login_challenges SET status = 'expired' WHERE code = ?").run(code);
      res.json({ status: "expired" });
      return;
    }
    if (String(row.status) === "pending") {
      res.json({ status: "pending", expiresAt: Number(row.expires_at) });
      return;
    }
    if (String(row.status) === "consumed") {
      res.status(409).json({ error: "already_consumed", status: "consumed" });
      return;
    }
    if (String(row.status) === "approved" && row.session_token_enc) {
      const token = decryptQrToken(String(row.session_token_enc));
      const upd = store.db
        .prepare("UPDATE qr_login_challenges SET status = 'consumed', session_token_enc = NULL, consumed_at = ? WHERE code = ? AND status = 'approved'")
        .run(Date.now(), code);
      if (!upd.changes || !token) {
        res.status(409).json({ error: "already_consumed" });
        return;
      }
      res.json({
        status: "approved",
        token,
        aweId: String(row.approved_by_awe_id)
      });
      return;
    }
    res.json({ status: String(row.status) });
  });
}
