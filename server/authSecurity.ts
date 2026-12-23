import crypto from "node:crypto";
import type { Express, RequestHandler } from "express";
import { z } from "zod";
import type { AwenetDatabase } from "./db.ts";
import type { RealtimeHub } from "./ws.ts";

// Base32 (RFC 4648) encode/decode with zero external dependencies
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return out;
}

export function base32Decode(str: string): Buffer {
  const clean = str.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/**
 * Pure RFC 6238 TOTP (HMAC-SHA1, 6 digits, 30s period).
 */
export function computeTotpCode(secretBase32: string, step: number): string {
  const key = base32Decode(secretBase32);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.max(0, Math.floor(step))));
  const hmac = crypto.createHmac("sha1", key).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, "0");
}

export function verifyTotpWindow(
  secretBase32: string,
  token: string,
  nowMs = Date.now(),
  lastUsedStep = -1,
  windowSteps = 1
): { valid: boolean; matchedStep: number | null; replayed: boolean } {
  const code = token.trim().replace(/\s+/g, "");
  if (!/^\d{6}$/.test(code)) return { valid: false, matchedStep: null, replayed: false };
  const currentStep = Math.floor(nowMs / 30_000);
  for (let delta = -windowSteps; delta <= windowSteps; delta++) {
    const step = currentStep + delta;
    const expected = computeTotpCode(secretBase32, step);
    const a = Buffer.from(code, "utf8");
    const b = Buffer.from(expected, "utf8");
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      if (step <= lastUsedStep) {
        return { valid: false, matchedStep: step, replayed: true };
      }
      return { valid: true, matchedStep: step, replayed: false };
    }
  }
  return { valid: false, matchedStep: null, replayed: false };
}

// Server-side AES-256-GCM encryption for stored TOTP secrets
const EPHEMERAL_FALLBACK_KEY = crypto.randomBytes(32);

function getTotpEncryptionKey(): Buffer {
  const envVal = process.env.AWENET_TOTP_KEY;
  if (envVal && envVal.trim().length >= 16) {
    return crypto.createHash("sha256").update(envVal.trim()).digest();
  }
  return EPHEMERAL_FALLBACK_KEY;
}

function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getTotpEncryptionKey(), iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64")}:${tag.toString("base64")}:${ct.toString("base64")}`;
}

function decryptSecret(encoded: string): string | null {
  try {
    const parts = encoded.split(":");
    if (parts.length !== 3) return null;
    const iv = Buffer.from(parts[0], "base64");
    const tag = Buffer.from(parts[1], "base64");
    const ct = Buffer.from(parts[2], "base64");
    const decipher = crypto.createDecipheriv("aes-256-gcm", getTotpEncryptionKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

function ensureAuthSecuritySchema(store: AwenetDatabase) {
  store.db.exec(`
    CREATE TABLE IF NOT EXISTS auth_totp (
      awe_id TEXT PRIMARY KEY NOT NULL,
      secret_enc TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 0,
      last_used_step INTEGER NOT NULL DEFAULT -1,
      confirmed_at INTEGER,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS auth_security_policies (
      awe_id TEXT PRIMARY KEY NOT NULL,
      require_2fa_transfers INTEGER NOT NULL DEFAULT 1,
      require_2fa_admin INTEGER NOT NULL DEFAULT 1,
      session_ttl_hours INTEGER NOT NULL DEFAULT 168,
      idle_lock_minutes INTEGER NOT NULL DEFAULT 30,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS auth_trusted_devices (
      id TEXT PRIMARY KEY NOT NULL,
      awe_id TEXT NOT NULL,
      label TEXT NOT NULL,
      platform TEXT NOT NULL DEFAULT 'Web',
      fingerprint_hash TEXT NOT NULL,
      last_seen_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_auth_trusted_owner ON auth_trusted_devices(awe_id);
  `);
}

function getPolicyRow(store: AwenetDatabase, aweId: string) {
  const row = store.db
    .prepare("SELECT * FROM auth_security_policies WHERE awe_id = ?")
    .get(aweId) as Record<string, unknown> | undefined;
  if (!row) {
    return {
      require2faForTransfers: true,
      require2faForAdmin: true,
      sessionTtlHours: 168,
      idleLockMinutes: 30,
      updatedAt: null as number | null
    };
  }
  return {
    require2faForTransfers: Number(row.require_2fa_transfers) === 1,
    require2faForAdmin: Number(row.require_2fa_admin) === 1,
    sessionTtlHours: Number(row.session_ttl_hours || 168),
    idleLockMinutes: Number(row.idle_lock_minutes || 30),
    updatedAt: Number(row.updated_at || 0)
  };
}

export function registerAdvancedAuthSecurity(
  app: Express,
  store: AwenetDatabase,
  hub: RealtimeHub,
  requireAuth: RequestHandler
) {
  ensureAuthSecuritySchema(store);

  app.get("/api/security/auth-shield", requireAuth, (req, res) => {
    const aweId = req.authUser!.aweId;
    const totpRow = store.db
      .prepare("SELECT enabled, confirmed_at, updated_at FROM auth_totp WHERE awe_id = ?")
      .get(aweId) as { enabled: number; confirmed_at: number | null; updated_at: number } | undefined;
    const devices = store.db
      .prepare("SELECT id, label, platform, fingerprint_hash, last_seen_at, created_at FROM auth_trusted_devices WHERE awe_id = ? ORDER BY last_seen_at DESC")
      .all(aweId) as Array<Record<string, unknown>>;
    const activeSessionsCount = Number(
      (store.db.prepare("SELECT COUNT(*) AS c FROM sessions WHERE awe_id = ? AND revoked_at IS NULL").get(aweId) as { c: number }).c
    );
    const policy = getPolicyRow(store, aweId);
    const totpEnabled = Boolean(totpRow && totpRow.enabled === 1);
    const shieldLevel =
      totpEnabled && policy.require2faForTransfers && policy.require2faForAdmin
        ? "Maximum"
        : totpEnabled
          ? "Strong"
          : "Standard";

    res.json({
      version: "AWENET Versia net",
      totp: {
        enabled: totpEnabled,
        pendingSetup: Boolean(totpRow && totpRow.enabled === 0),
        confirmedAt: totpRow?.confirmed_at ?? null
      },
      policy,
      trustedDevices: devices.map(d => ({
        id: String(d.id),
        label: String(d.label),
        platform: String(d.platform),
        fingerprintPrefix: String(d.fingerprint_hash).slice(0, 12),
        lastSeenAt: Number(d.last_seen_at),
        createdAt: Number(d.created_at)
      })),
      activeSessionsCount,
      shieldLevel
    });
  });

  // Start RFC 6238 TOTP 2FA setup
  app.post("/api/security/totp/setup", requireAuth, (req, res) => {
    const aweId = req.authUser!.aweId;
    const secretBytes = crypto.randomBytes(20);
    const secretBase32 = base32Encode(secretBytes);
    const secretEnc = encryptSecret(secretBase32);
    const now = Date.now();
    store.db
      .prepare(
        `INSERT INTO auth_totp(awe_id, secret_enc, enabled, last_used_step, confirmed_at, updated_at)
         VALUES(?, ?, 0, -1, NULL, ?)
         ON CONFLICT(awe_id) DO UPDATE SET secret_enc = excluded.secret_enc, enabled = 0, last_used_step = -1, confirmed_at = NULL, updated_at = excluded.updated_at`
      )
      .run(aweId, secretEnc, now);
    const accountLabel = encodeURIComponent(req.authUser!.alias || aweId.slice(0, 12));
    const issuer = encodeURIComponent("AWENET Versia net");
    const otpauthUri = `otpauth://totp/${issuer}:${accountLabel}?secret=${secretBase32}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
    store.audit(aweId, "security.totp_setup_started", "identity", aweId, {});
    res.json({
      ok: true,
      secretBase32,
      otpauthUri,
      digits: 6,
      periodSeconds: 30
    });
  });

  // Confirm 6-digit TOTP code to activate 2FA
  app.post("/api/security/totp/confirm", requireAuth, (req, res) => {
    const parsed = z.object({ code: z.string().trim().regex(/^\d{6}$/) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", message: "Enter a 6-digit authenticator code." });
      return;
    }
    const aweId = req.authUser!.aweId;
    const row = store.db
      .prepare("SELECT secret_enc, last_used_step FROM auth_totp WHERE awe_id = ?")
      .get(aweId) as { secret_enc: string; last_used_step: number } | undefined;
    if (!row) {
      res.status(404).json({ error: "totp_not_initialized", message: "Start 2FA setup first." });
      return;
    }
    const secret = decryptSecret(row.secret_enc);
    if (!secret) {
      res.status(500).json({ error: "secret_unavailable", message: "Server key changed; restart 2FA setup." });
      return;
    }
    const check = verifyTotpWindow(secret, parsed.data.code, Date.now(), Number(row.last_used_step));
    if (!check.valid || check.matchedStep === null) {
      res.status(400).json({
        error: check.replayed ? "code_replayed" : "invalid_totp_code",
        message: check.replayed ? "That code was already used. Wait for the next 30s code." : "Invalid 6-digit code."
      });
      return;
    }
    const now = Date.now();
    store.db
      .prepare("UPDATE auth_totp SET enabled = 1, last_used_step = ?, confirmed_at = ?, updated_at = ? WHERE awe_id = ?")
      .run(check.matchedStep, now, now, aweId);
    store.audit(aweId, "security.totp_enabled", "identity", aweId, {});
    res.json({ ok: true, enabled: true, confirmedAt: now });
  });

  // Step-up verification using current TOTP code
  app.post("/api/security/totp/verify", requireAuth, (req, res) => {
    const parsed = z.object({ code: z.string().trim().regex(/^\d{6}$/) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", message: "Enter a 6-digit code." });
      return;
    }
    const aweId = req.authUser!.aweId;
    const row = store.db
      .prepare("SELECT secret_enc, enabled, last_used_step FROM auth_totp WHERE awe_id = ?")
      .get(aweId) as { secret_enc: string; enabled: number; last_used_step: number } | undefined;
    if (!row || row.enabled !== 1) {
      res.status(404).json({ error: "totp_not_enabled", message: "2FA is not enabled on this account." });
      return;
    }
    const secret = decryptSecret(row.secret_enc);
    if (!secret) {
      res.status(500).json({ error: "secret_unavailable" });
      return;
    }
    const check = verifyTotpWindow(secret, parsed.data.code, Date.now(), Number(row.last_used_step));
    if (!check.valid || check.matchedStep === null) {
      res.status(400).json({
        error: check.replayed ? "code_replayed" : "invalid_totp_code",
        message: check.replayed ? "Code already used." : "Invalid 6-digit code."
      });
      return;
    }
    store.db
      .prepare("UPDATE auth_totp SET last_used_step = ?, updated_at = ? WHERE awe_id = ?")
      .run(check.matchedStep, Date.now(), aweId);
    const receipt = crypto
      .createHash("sha256")
      .update(`${aweId}:${check.matchedStep}:${Date.now()}`)
      .digest("hex")
      .slice(0, 24);
    store.audit(aweId, "security.totp_verified", "identity", aweId, { receipt });
    res.json({ ok: true, verified: true, receipt, validUntil: Date.now() + 5 * 60_000 });
  });

  // Disable TOTP (requires valid current 6-digit code)
  app.post("/api/security/totp/disable", requireAuth, (req, res) => {
    const parsed = z.object({ code: z.string().trim().regex(/^\d{6}$/) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", message: "Enter your current 6-digit code to disable 2FA." });
      return;
    }
    const aweId = req.authUser!.aweId;
    const row = store.db
      .prepare("SELECT secret_enc, enabled, last_used_step FROM auth_totp WHERE awe_id = ?")
      .get(aweId) as { secret_enc: string; enabled: number; last_used_step: number } | undefined;
    if (!row || row.enabled !== 1) {
      res.status(404).json({ error: "totp_not_enabled" });
      return;
    }
    const secret = decryptSecret(row.secret_enc);
    if (!secret) {
      res.status(500).json({ error: "secret_unavailable" });
      return;
    }
    const check = verifyTotpWindow(secret, parsed.data.code, Date.now(), Number(row.last_used_step));
    if (!check.valid) {
      res.status(400).json({ error: "invalid_totp_code", message: "Invalid 6-digit code." });
      return;
    }
    store.db.prepare("DELETE FROM auth_totp WHERE awe_id = ?").run(aweId);
    store.audit(aweId, "security.totp_disabled", "identity", aweId, {});
    res.json({ ok: true, enabled: false });
  });

  // Update security policy
  app.put("/api/security/policy", requireAuth, (req, res) => {
    const parsed = z
      .object({
        require2faForTransfers: z.boolean().optional(),
        require2faForAdmin: z.boolean().optional(),
        sessionTtlHours: z.number().int().min(1).max(720).optional(),
        idleLockMinutes: z.number().int().min(1).max(240).optional()
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const aweId = req.authUser!.aweId;
    const cur = getPolicyRow(store, aweId);
    const next = {
      require2faForTransfers: parsed.data.require2faForTransfers ?? cur.require2faForTransfers,
      require2faForAdmin: parsed.data.require2faForAdmin ?? cur.require2faForAdmin,
      sessionTtlHours: parsed.data.sessionTtlHours ?? cur.sessionTtlHours,
      idleLockMinutes: parsed.data.idleLockMinutes ?? cur.idleLockMinutes
    };
    const now = Date.now();
    store.db
      .prepare(
        `INSERT INTO auth_security_policies(awe_id, require_2fa_transfers, require_2fa_admin, session_ttl_hours, idle_lock_minutes, updated_at)
         VALUES(?, ?, ?, ?, ?, ?)
         ON CONFLICT(awe_id) DO UPDATE SET
           require_2fa_transfers = excluded.require_2fa_transfers,
           require_2fa_admin = excluded.require_2fa_admin,
           session_ttl_hours = excluded.session_ttl_hours,
           idle_lock_minutes = excluded.idle_lock_minutes,
           updated_at = excluded.updated_at`
      )
      .run(
        aweId,
        next.require2faForTransfers ? 1 : 0,
        next.require2faForAdmin ? 1 : 0,
        next.sessionTtlHours,
        next.idleLockMinutes,
        now
      );
    store.audit(aweId, "security.policy_updated", "identity", aweId, next);
    res.json({ ok: true, policy: { ...next, updatedAt: now } });
  });

  // Trusted devices registry
  app.post("/api/security/devices/trust", requireAuth, (req, res) => {
    const parsed = z
      .object({
        label: z.string().trim().min(2).max(60),
        platform: z.enum(["Web", "Mobile", "Desktop", "CLI"]).optional().default("Web")
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", message: "Provide a device label (2-60 chars)." });
      return;
    }
    const aweId = req.authUser!.aweId;
    const id = `dev_${crypto.randomBytes(6).toString("hex")}`;
    const fpHash = crypto
      .createHash("sha256")
      .update(`${aweId}:${parsed.data.label}:${req.headers["user-agent"] || "awenet"}:${Date.now()}`)
      .digest("hex");
    const now = Date.now();
    store.db
      .prepare(
        `INSERT INTO auth_trusted_devices(id, awe_id, label, platform, fingerprint_hash, last_seen_at, created_at)
         VALUES(?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, aweId, parsed.data.label, parsed.data.platform, fpHash, now, now);
    store.audit(aweId, "security.device_trusted", "device", id, { label: parsed.data.label, platform: parsed.data.platform });
    res.status(201).json({ ok: true, id, label: parsed.data.label, platform: parsed.data.platform, fingerprintPrefix: fpHash.slice(0, 12) });
  });

  app.delete("/api/security/devices/:id", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const aweId = req.authUser!.aweId;
    const row = store.db.prepare("SELECT awe_id FROM auth_trusted_devices WHERE id = ?").get(id) as { awe_id: string } | undefined;
    if (!row || row.awe_id !== aweId) {
      res.status(404).json({ error: "device_not_found" });
      return;
    }
    store.db.prepare("DELETE FROM auth_trusted_devices WHERE id = ?").run(id);
    store.audit(aweId, "security.device_untrusted", "device", id, {});
    res.json({ ok: true });
  });

  // Emergency panic lockdown: revoke ALL other sessions immediately
  app.post("/api/security/panic-lock", requireAuth, (req, res) => {
    const aweId = req.authUser!.aweId;
    const authHeader = String(req.headers.authorization || "");
    const currentToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const curHash = currentToken ? crypto.createHash("sha256").update(currentToken).digest("hex") : "";

    const now = Date.now();
    const info = store.db
      .prepare("UPDATE sessions SET revoked_at = ? WHERE awe_id = ? AND token_hash != ? AND revoked_at IS NULL")
      .run(now, aweId, curHash);
    store.audit(aweId, "security.panic_lockdown", "identity", aweId, { revokedSessions: Number(info.changes || 0) });
    hub.broadcast("security:panic", { aweId, timestamp: Date.now() });
    res.json({
      ok: true,
      revokedSessions: Number(info.changes || 0),
      message: "Emergency lockdown complete. All other active sessions were terminated."
    });
  });
}
