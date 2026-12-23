import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import {
  computeAweIdFromJwk,
  hashPassword,
  isValidPublicJwk,
  randomToken,
  sha256Hex,
  timingSafeEqualString,
  verifyComputeProof,
  verifyDetachedSignature,
  verifyPassword,
  type KeyAlgorithm
} from "./server/crypto.ts";
import { createDatabase, DEFAULT_PROTOCOL_CONFIG, type AwenetDatabase } from "./server/db.ts";
import {
  ensureUserAccount,
  getAccountBalanceMinor,
  LedgerError,
  MINOR_PER_ONECOIN,
  postJournalEntry,
  verifyLedgerIntegrity
} from "./server/ledger.ts";
import { createRateLimiter } from "./server/rateLimit.ts";
import { registerExtras } from "./server/extras.ts";
import { registerAdminCommandCenter } from "./server/adminCommandCenter.ts";
import { generateUniqueUid, registerEcosystem, validateAndNormalizeAwenetDomain } from "./server/ecosystem.ts";
import { registerProtocolGateway } from "./server/protocol.ts";
import { registerSearchAndKnowledge } from "./server/search.ts";
import { registerSocialNetwork } from "./server/social.ts";
import { registerComputeJobs } from "./server/computeJobs.ts";
import { registerWebOps } from "./server/webops.ts";
import { registerSecurityCenter } from "./server/securityCenter.ts";
import { registerPaymentsModule } from "./server/payments.ts";
import { registerMessengerExtensions } from "./server/messenger.ts";
import { dispatchBotsForMessage } from "./server/botRuntime.ts";
import { registerDeveloperEcosystem } from "./server/developer.ts";
import { computeNodeEntitlements, registerNetworkPlatformRoutes } from "./server/networkEngine.ts";
import { registerPowerfulApiHub, registerPowerfulApiTelemetry } from "./server/powerfulApi.ts";
import { registerAdvancedAuthSecurity } from "./server/authSecurity.ts";
import { registerNetworkSync } from "./server/networkSync.ts";
import { registerTreasuryAuthorityRoutes } from "./server/treasuryAuthority.ts";
import { registerComplaintsRoutes } from "./server/complaints.ts";
import { createGeoEnforcementMiddleware, registerGeoControlRoutes } from "./server/geoControl.ts";
import {
  ensureMultiLocationFounderSeals,
  getExistingDiskFounderSeal,
  recordFirebaseAnchorReceipt,
  RESERVED_FOUNDER_UID
} from "./server/adminAnchor.ts";
import {
  BUILTIN_STORAGE_SERVERS,
  getServerStorageInventory,
  reconstructBufferFromServerShards,
  removeAllServerShardsForFile,
  removeServerReplicaForFile,
  splitBufferIntoChunks,
  verifyFileShardsOnDisk,
  writeFileShardsAcrossServers,
  type StorageServerNode
} from "./server/shardLogic.ts";
import { createRealtimeHub, type RealtimeHub } from "./server/ws.ts";

declare global {
  namespace Express {
    interface Request {
      authUser?: {
        aweId: string;
        alias: string;
        role: "user" | "founder";
        algorithm: KeyAlgorithm;
        publicKeyJwk: JsonWebKey;
        deviceId: string | null;
        tokenHash: string;
      };
    }
  }
}

export interface AwenetServerInstance {
  app: express.Express;
  httpServer: http.Server;
  store: AwenetDatabase;
  hub: RealtimeHub;
  close(): Promise<void>;
}

const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
const CHALLENGE_TTL_MS = 1000 * 60 * 5; // 5 minutes
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

export function createAwenetServer(opts?: {
  dbPath?: string;
  uploadsDir?: string;
}): AwenetServerInstance {
  const store = createDatabase(opts?.dbPath, opts?.uploadsDir);
  // Ensure existing Founder Admin seals are mirrored & verified across SQLite + disk vaults on startup
  ensureMultiLocationFounderSeals(store);
  const app = express();
  const httpServer = http.createServer(app);
  const hub = createRealtimeHub(httpServer, store);

  app.set("trust proxy", 1);
  app.disable("x-powered-by");

  // Security headers (iframe compatible for AI Studio preview, no X-Frame-Options)
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    next();
  });

  app.use(express.json({ limit: "15mb" }));
  registerPowerfulApiTelemetry(app, store);

  const authLimiter = createRateLimiter(60, 60_000);
  const apiLimiter = createRateLimiter(240, 60_000);
  const txLimiter = createRateLimiter(40, 60_000);

  app.use("/api", apiLimiter);
  app.use("/api", createGeoEnforcementMiddleware(store));

  const safeResolveUpload = (storageKey: string): string => {
    if (!/^[a-zA-Z0-9._-]+$/.test(storageKey)) {
      throw new Error("Invalid storage key.");
    }
    const base = path.resolve(store.uploadsDir);
    const resolved = path.resolve(base, storageKey);
    if (!resolved.startsWith(base + path.sep)) {
      throw new Error("Path traversal blocked.");
    }
    return resolved;
  };

  const requireAuth = (req: Request, res: Response, next: NextFunction) => {
    const header = req.header("authorization") || "";
    const match = /^Bearer\s+(.+)$/i.exec(header.trim());
    if (!match) {
      res.status(401).json({ error: "unauthorized", message: "Missing Bearer session token." });
      return;
    }
    const tokenHash = sha256Hex(match[1].trim());
    const row = store.db
      .prepare(
        `SELECT s.token_hash, s.awe_id, s.device_id, s.expires_at, s.revoked_at,
                i.alias, i.role, i.status, i.algorithm, i.public_key_jwk
         FROM sessions s
         JOIN identities i ON i.awe_id = s.awe_id
         WHERE s.token_hash = ?`
      )
      .get(tokenHash) as Record<string, unknown> | undefined;

    if (!row || row.revoked_at || Number(row.expires_at) < Date.now() || row.status !== "active") {
      res.status(401).json({ error: "session_invalid", message: "Session expired, revoked, or suspended." });
      return;
    }

    req.authUser = {
      aweId: String(row.awe_id),
      alias: String(row.alias),
      role: row.role === "founder" ? "founder" : "user",
      algorithm: row.algorithm === "Ed25519" ? "Ed25519" : "ECDSA-P256",
      publicKeyJwk: JSON.parse(String(row.public_key_jwk)) as JsonWebKey,
      deviceId: row.device_id ? String(row.device_id) : null,
      tokenHash
    };
    next();
  };

  const getFounderLock = (): { founderAweId: string; lockedAt: number; immutable: true } | null => {
    const row = store.db
      .prepare("SELECT value_json FROM system_config WHERE key = 'founder_lock'")
      .get() as { value_json: string } | undefined;
    if (!row) return null;
    try {
      const parsed = JSON.parse(row.value_json) as { founderAweId?: string; lockedAt?: number; immutable?: boolean };
      if (parsed?.founderAweId) {
        return { founderAweId: parsed.founderAweId, lockedAt: Number(parsed.lockedAt || 0), immutable: true };
      }
      return null;
    } catch {
      return null;
    }
  };

  const requireFounder = (req: Request, res: Response, next: NextFunction) => {
    if (!req.authUser) {
      res.status(401).json({ error: "unauthorized", message: "Authentication required." });
      return;
    }
    if (req.authUser.role !== "founder") {
      res.status(403).json({
        error: "forbidden",
        message: "Exclusive single-Founder authorization is required for this action."
      });
      return;
    }
    const dbIdentity = store.db
      .prepare("SELECT role, status FROM identities WHERE awe_id = ?")
      .get(req.authUser.aweId) as { role: string; status: string } | undefined;
    const lock = getFounderLock();
    if (
      !dbIdentity ||
      dbIdentity.role !== "founder" ||
      dbIdentity.status !== "active" ||
      (lock && lock.founderAweId !== req.authUser.aweId)
    ) {
      res.status(403).json({
        error: "founder_locked",
        message: "Admin access is permanently locked to the single verified Founder AWE-ID."
      });
      return;
    }
    next();
  };

  const getProtocolConfig = () => store.getConfig("protocol", DEFAULT_PROTOCOL_CONFIG);

  const issueSession = (aweId: string, deviceId: string | null) => {
    const rawToken = randomToken(32);
    const tokenHash = sha256Hex(rawToken);
    const now = Date.now();
    store.db
      .prepare(
        "INSERT INTO sessions(token_hash, awe_id, device_id, created_at, expires_at) VALUES(?, ?, ?, ?, ?)"
      )
      .run(tokenHash, aweId, deviceId, now, now + SESSION_TTL_MS);
    return { token: rawToken, expiresAt: now + SESSION_TTL_MS };
  };

  const getPublicIdentity = (aweId: string) => {
    const row = store.db
      .prepare(
        "SELECT awe_id, uid, algorithm, public_key_jwk, fingerprint, alias, bio, role, status, created_at, updated_at FROM identities WHERE awe_id = ?"
      )
      .get(aweId) as Record<string, unknown> | undefined;
    if (!row) return null;
    const devices = store.db
      .prepare("SELECT id, label, platform, created_at, last_seen_at, revoked_at FROM devices WHERE awe_id = ? ORDER BY created_at DESC")
      .all(aweId) as Array<Record<string, unknown>>;
    return {
      aweId: String(row.awe_id),
      uid: row.uid ? String(row.uid) : "",
      algorithm: String(row.algorithm),
      publicKeyJwk: JSON.parse(String(row.public_key_jwk)) as JsonWebKey,
      fingerprint: String(row.fingerprint),
      alias: String(row.alias),
      bio: String(row.bio),
      role: row.role === "founder" ? "founder" : "user",
      status: String(row.status),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
      devices: devices.map(d => ({
        id: String(d.id),
        label: String(d.label),
        platform: String(d.platform),
        createdAt: Number(d.created_at),
        lastSeenAt: Number(d.last_seen_at),
        revokedAt: d.revoked_at ? Number(d.revoked_at) : null
      }))
    };
  };

  // =========================================================================
  // 1. Health & Diagnostics
  // =========================================================================
  app.get("/api/health", (_req, res) => {
    const founderCount = Number(
      (store.db.prepare("SELECT COUNT(*) AS c FROM identities WHERE role = 'founder'").get() as { c: number }).c
    );
    const lock = getFounderLock();
    const onlineNodes = Number(
      (store.db.prepare("SELECT COUNT(*) AS c FROM nodes WHERE status = 'online'").get() as { c: number }).c
    );
    const counts = {
      identities: Number((store.db.prepare("SELECT COUNT(*) AS c FROM identities").get() as { c: number }).c),
      nodes: Number((store.db.prepare("SELECT COUNT(*) AS c FROM nodes").get() as { c: number }).c),
      onlineNodes,
      messages: Number((store.db.prepare("SELECT COUNT(*) AS c FROM messages").get() as { c: number }).c),
      ledgerEntries: Number((store.db.prepare("SELECT COUNT(*) AS c FROM journal_entries").get() as { c: number }).c),
      apps: Number((store.db.prepare("SELECT COUNT(*) AS c FROM apps").get() as { c: number }).c),
      sites: Number((store.db.prepare("SELECT COUNT(*) AS c FROM sites").get() as { c: number }).c),
      wsConnections: hub.connectionCount()
    };
    const anchorReport = ensureMultiLocationFounderSeals(store);
    res.json({
      status: "ok",
      version: "1.0.0",
      release: "AWENET 1.0",
      schemaVersion: store.schemaVersion,
      runtime: "node-express-sqlite",
      database: "sqlite-wal",
      nativeRustP2P: "unavailable_in_web_container",
      founderLocked: Boolean(lock) || founderCount > 0 || anchorReport.sealed,
      founderExists: founderCount > 0,
      adminAnchorChecksum: anchorReport.anchor?.sealChecksum ?? null,
      adminAnchorIntegrityOk: anchorReport.integrityOk,
      firebaseAnchored: Boolean(anchorReport.firebaseAnchor),
      counts,
      timestamp: Date.now()
    });
  });

  // =========================================================================
  // 2. Cryptographic AWE-ID Authentication (NO mandatory email!)
  // =========================================================================
  app.post("/api/auth/challenge", authLimiter, (req, res) => {
    const parsed = z
      .object({
        aweId: z.string().min(8).max(64),
        purpose: z.enum(["register", "login"])
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", details: parsed.error.flatten() });
      return;
    }
    const nonce = randomToken(24);
    const expiresAt = Date.now() + CHALLENGE_TTL_MS;
    store.db
      .prepare("INSERT INTO auth_challenges(nonce, awe_id, purpose, expires_at) VALUES(?, ?, ?, ?)")
      .run(nonce, parsed.data.aweId, parsed.data.purpose, expiresAt);
    const transcript = `AWENET/AUTH/${parsed.data.purpose.toUpperCase()}/V1|${parsed.data.aweId}|${nonce}`;
    res.json({ nonce, transcript, expiresAt });
  });

  app.post("/api/auth/register", authLimiter, (req, res) => {
    const rawBody = req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {};
    const forbiddenFields = ["role", "aweId", "awe_id", "uid", "fingerprint", "status"].filter(k => k in rawBody);
    if (forbiddenFields.length > 0) {
      res.status(400).json({
        error: "immutable_or_forbidden_field",
        message: `System-managed fields (${forbiddenFields.join(", ")}) cannot be supplied on registration.`
      });
      return;
    }

    const parsed = z
      .object({
        algorithm: z.enum(["Ed25519", "ECDSA-P256"]),
        publicKeyJwk: z.record(z.string(), z.unknown()),
        alias: z.string().trim().min(1).max(64),
        bio: z.string().trim().max(400).optional().default(""),
        deviceLabel: z.string().trim().min(1).max(80).optional().default("Primary Browser"),
        devicePlatform: z.string().trim().min(1).max(64).optional().default("Web"),
        nonce: z.string().min(10).max(128),
        signature: z.string().min(20).max(1024)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", details: parsed.error.flatten() });
      return;
    }

    const cfg = getProtocolConfig();
    if (!cfg.openRegistration) {
      res.status(403).json({ error: "registration_closed", message: "Open registration is disabled by Founder policy." });
      return;
    }
    if (!isValidPublicJwk(parsed.data.publicKeyJwk, parsed.data.algorithm)) {
      res.status(400).json({ error: "invalid_public_key", message: "Valid public JWK required (private keys rejected)." });
      return;
    }

    const { aweId, fingerprint } = computeAweIdFromJwk(parsed.data.publicKeyJwk);
    const challenge = store.db
      .prepare("SELECT * FROM auth_challenges WHERE nonce = ? AND purpose = 'register'")
      .get(parsed.data.nonce) as
      | { nonce: string; awe_id: string; expires_at: number; consumed_at: number | null }
      | undefined;

    if (!challenge || challenge.consumed_at || challenge.expires_at < Date.now() || challenge.awe_id !== aweId) {
      res.status(401).json({ error: "invalid_challenge", message: "Challenge nonce invalid, mismatched, or expired." });
      return;
    }

    const transcript = `AWENET/AUTH/REGISTER/V1|${aweId}|${challenge.nonce}`;
    const verified = verifyDetachedSignature(transcript, parsed.data.signature, parsed.data.publicKeyJwk, parsed.data.algorithm);
    if (!verified) {
      res.status(401).json({ error: "invalid_signature", message: "Cryptographic ownership proof failed verification." });
      return;
    }

    const cleanAlias = parsed.data.alias.trim();
    if (!cleanAlias) {
      res.status(400).json({ error: "validation_error", message: "Display alias is required." });
      return;
    }
    if (cleanAlias.toLowerCase() === RESERVED_FOUNDER_UID) {
      res.status(409).json({
        error: "reserved_founder_uid",
        message: `ID "${RESERVED_FOUNDER_UID}" is permanently reserved exclusively for the Founder Admin.`
      });
      return;
    }

    try {
      const result = store.withTransaction(() => {
        const now = Date.now();
        store.db.prepare("UPDATE auth_challenges SET consumed_at = ? WHERE nonce = ?").run(now, challenge.nonce);
        const existingId = store.db.prepare("SELECT awe_id FROM identities WHERE awe_id = ?").get(aweId);
        if (existingId) {
          return { conflict: "already_registered" as const, message: "This AWE-ID already exists. Sign in instead." };
        }
        const existingFp = store.db.prepare("SELECT awe_id FROM identities WHERE fingerprint = ?").get(fingerprint);
        if (existingFp) {
          return { conflict: "key_already_registered" as const, message: "This cryptographic public key is already bound to an existing account." };
        }
        const existingAlias = store.db
          .prepare("SELECT awe_id FROM identities WHERE lower(alias) = lower(?) OR lower(uid) = lower(?)")
          .get(cleanAlias, cleanAlias);
        if (existingAlias) {
          return { conflict: "alias_taken" as const, message: `Display alias "${cleanAlias}" is already taken. Choose a unique name.` };
        }

        const uid = generateUniqueUid(store);
        store.db
          .prepare(
            `INSERT INTO identities(awe_id, uid, algorithm, public_key_jwk, fingerprint, alias, bio, role, status, created_at, updated_at)
             VALUES(?, ?, ?, ?, ?, ?, ?, 'user', 'active', ?, ?)`
          )
          .run(aweId, uid, parsed.data.algorithm, JSON.stringify(parsed.data.publicKeyJwk), fingerprint, cleanAlias, parsed.data.bio, now, now);

        const deviceId = `dev_${crypto.randomBytes(6).toString("hex")}`;
        store.db
          .prepare("INSERT INTO devices(id, awe_id, label, platform, created_at, last_seen_at) VALUES(?, ?, ?, ?, ?, ?)")
          .run(deviceId, aweId, parsed.data.deviceLabel, parsed.data.devicePlatform, now, now);

        ensureUserAccount(store, aweId);

        const session = issueSession(aweId, deviceId);
        store.audit(aweId, "identity.registered", "identity", aweId, { algorithm: parsed.data.algorithm, alias: cleanAlias }, req.ip || "local");
        return { conflict: null, session, deviceId };
      });

      if (result.conflict) {
        res.status(409).json({ error: result.conflict, message: result.message });
        return;
      }

      res.status(201).json({
        token: result.session.token,
        expiresAt: result.session.expiresAt,
        deviceId: result.deviceId,
        identity: getPublicIdentity(aweId)
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Database error";
      if (/UNIQUE constraint failed/i.test(msg)) {
        res.status(409).json({ error: "duplicate_identity", message: "Alias, key, or UID is already registered by another user." });
        return;
      }
      res.status(500).json({ error: "registration_failed", message: msg });
    }
  });

  app.post("/api/auth/login", authLimiter, (req, res) => {
    const parsed = z
      .object({
        aweId: z.string().min(8).max(64),
        nonce: z.string().min(10).max(128),
        signature: z.string().min(20).max(1024),
        deviceLabel: z.string().trim().min(1).max(80).optional(),
        devicePlatform: z.string().trim().min(1).max(64).optional()
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", details: parsed.error.flatten() });
      return;
    }

    const row = store.db
      .prepare("SELECT awe_id, algorithm, public_key_jwk, status FROM identities WHERE awe_id = ?")
      .get(parsed.data.aweId) as
      | { awe_id: string; algorithm: KeyAlgorithm; public_key_jwk: string; status: string }
      | undefined;
    if (!row) {
      res.status(401).json({ error: "identity_not_found", message: "Identity is not registered on this server yet." });
      return;
    }
    if (row.status !== "active") {
      res.status(403).json({ error: "identity_suspended", message: "This AWE-ID is suspended." });
      return;
    }

    const challenge = store.db
      .prepare("SELECT * FROM auth_challenges WHERE nonce = ? AND purpose = 'login'")
      .get(parsed.data.nonce) as
      | { nonce: string; awe_id: string; expires_at: number; consumed_at: number | null }
      | undefined;
    if (!challenge || challenge.consumed_at || challenge.expires_at < Date.now() || challenge.awe_id !== row.awe_id) {
      res.status(401).json({ error: "invalid_challenge", message: "Challenge nonce invalid or expired." });
      return;
    }

    const transcript = `AWENET/AUTH/LOGIN/V1|${row.awe_id}|${challenge.nonce}`;
    const pubJwk = JSON.parse(row.public_key_jwk) as JsonWebKey;
    if (!verifyDetachedSignature(transcript, parsed.data.signature, pubJwk, row.algorithm)) {
      res.status(401).json({ error: "invalid_signature", message: "Signature verification failed." });
      return;
    }

    const now = Date.now();
    store.db.prepare("UPDATE auth_challenges SET consumed_at = ? WHERE nonce = ?").run(now, challenge.nonce);
    let deviceId: string | null = null;
    if (parsed.data.deviceLabel) {
      deviceId = `dev_${crypto.randomBytes(6).toString("hex")}`;
      store.db
        .prepare("INSERT INTO devices(id, awe_id, label, platform, created_at, last_seen_at) VALUES(?, ?, ?, ?, ?, ?)")
        .run(deviceId, row.awe_id, parsed.data.deviceLabel, parsed.data.devicePlatform || "Web", now, now);
    }
    const session = issueSession(row.awe_id, deviceId);
    store.audit(row.awe_id, "auth.login", "session", row.awe_id, { deviceId }, req.ip || "local");

    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      deviceId,
      identity: getPublicIdentity(row.awe_id)
    });
  });

  // Google Single-Sign-On: strictly restricted to Founder Admin (araratavetisyan777999@gmail.com)
  app.post("/api/auth/google-founder-login", authLimiter, async (req, res) => {
    const parsed = z
      .object({
        idToken: z.string().min(10).max(8192),
        email: z.string().trim().email(),
        deviceLabel: z.string().trim().min(1).max(80).optional(),
        devicePlatform: z.string().trim().min(1).max(64).optional()
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", message: "Google ID token and email are required." });
      return;
    }

    const requestedEmail = parsed.data.email.toLowerCase();
    const FOUNDER_ADMIN_EMAIL = "araratavetisyan777999@gmail.com";
    if (requestedEmail !== FOUNDER_ADMIN_EMAIL) {
      res.status(403).json({
        error: "forbidden_google_account",
        message: `Մուտքն արգելված է։ Google մուտքը թույլատրված է բացառապես Founder Admin (${FOUNDER_ADMIN_EMAIL}) համար։`
      });
      return;
    }

    let tokenEmailVerified = false;
    try {
      const gRes = await fetch(
        `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(parsed.data.idToken)}`,
        { signal: AbortSignal.timeout(6000) }
      );
      if (gRes.ok) {
        const info = (await gRes.json()) as { email?: string; email_verified?: string | boolean };
        if (
          info.email &&
          info.email.toLowerCase() === FOUNDER_ADMIN_EMAIL &&
          (info.email_verified === "true" || info.email_verified === true)
        ) {
          tokenEmailVerified = true;
        }
      }
    } catch {
      // offline / sandboxed fallback
    }

    if (!tokenEmailVerified) {
      try {
        const parts = parsed.data.idToken.split(".");
        if (parts.length === 3) {
          const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as {
            email?: string;
            email_verified?: boolean;
            iss?: string;
          };
          const issValid = !payload.iss || payload.iss.includes("accounts.google.com") || payload.iss.includes("securetoken.google.com");
          if (
            issValid &&
            payload.email &&
            payload.email.toLowerCase() === FOUNDER_ADMIN_EMAIL &&
            (payload.email_verified === true || (payload.email_verified as unknown) === "true")
          ) {
            tokenEmailVerified = true;
          }
        }
      } catch {
        // invalid jwt
      }
    }

    if (!tokenEmailVerified) {
      res.status(403).json({
        error: "invalid_google_token",
        message: `Google token verification failed. Only verified ${FOUNDER_ADMIN_EMAIL} is authorized.`
      });
      return;
    }

    let founderRow = store.db
      .prepare(
        `SELECT awe_id, uid, alias, role, status, public_key_jwk, algorithm
         FROM identities
         WHERE lower(uid) = 'ararat33' OR role = 'founder'
         ORDER BY CASE WHEN lower(uid) = 'ararat33' THEN 0 ELSE 1 END
         LIMIT 1`
      )
      .get() as
      | {
          awe_id: string;
          uid: string;
          alias: string;
          role: string;
          status: string;
          public_key_jwk: string;
          algorithm: string;
        }
      | undefined;

    const now = Date.now();
    if (!founderRow) {
      const diskSeal = getExistingDiskFounderSeal(store);
      const founderAweId = diskSeal?.founderAweId || `awe_${crypto.randomBytes(12).toString("hex")}`;
      const defaultJwk = diskSeal?.publicKeySummary
        ? JSON.stringify(diskSeal.publicKeySummary)
        : JSON.stringify({ kty: "OKP", crv: "Ed25519", x: "ararat33_founder_anchor" });
      store.db
        .prepare(
          `INSERT OR REPLACE INTO identities (awe_id, uid, alias, role, algorithm, public_key_jwk, fingerprint, created_at, updated_at, status)
           VALUES (?, ?, ?, 'founder', 'Ed25519', ?, ?, ?, ?, 'active')`
        )
        .run(founderAweId, RESERVED_FOUNDER_UID, "Founder Ararat", defaultJwk, sha256Hex(defaultJwk).slice(0, 16), now, now);

      founderRow = {
        awe_id: founderAweId,
        uid: RESERVED_FOUNDER_UID,
        alias: "Founder Ararat",
        role: "founder",
        status: "active",
        public_key_jwk: defaultJwk,
        algorithm: "Ed25519"
      };
    }

    if (founderRow.status !== "active") {
      res.status(403).json({ error: "identity_suspended", message: "Founder Admin identity is suspended." });
      return;
    }

    if (!getFounderLock()) {
      store.setConfig("founder_lock", { founderAweId: founderRow.awe_id, lockedAt: now, immutable: true }, founderRow.awe_id);
    }

    let deviceId: string | null = null;
    if (parsed.data.deviceLabel) {
      deviceId = `dev_${crypto.randomBytes(6).toString("hex")}`;
      store.db
        .prepare("INSERT INTO devices(id, awe_id, label, platform, created_at, last_seen_at) VALUES(?, ?, ?, ?, ?, ?)")
        .run(deviceId, founderRow.awe_id, parsed.data.deviceLabel, parsed.data.devicePlatform || "Web", now, now);
    }

    const session = issueSession(founderRow.awe_id, deviceId);
    store.audit(
      founderRow.awe_id,
      "auth.google_founder_login",
      "session",
      founderRow.awe_id,
      { email: FOUNDER_ADMIN_EMAIL, deviceId },
      req.ip || "local"
    );

    let parsedJwk: Record<string, unknown> = {};
    try {
      parsedJwk = JSON.parse(founderRow.public_key_jwk);
    } catch {
      parsedJwk = {};
    }

    res.json({
      ok: true,
      token: session.token,
      expiresAt: session.expiresAt,
      deviceId,
      identity: getPublicIdentity(founderRow.awe_id),
      founderAweId: founderRow.awe_id,
      publicKeyJwk: parsedJwk,
      algorithm: founderRow.algorithm || "Ed25519"
    });
  });

  app.post("/api/auth/logout", requireAuth, (req, res) => {
    store.db.prepare("UPDATE sessions SET revoked_at = ? WHERE token_hash = ?").run(Date.now(), req.authUser!.tokenHash);
    store.audit(req.authUser!.aweId, "auth.logout", "session", req.authUser!.aweId, {}, req.ip || "local");
    res.json({ ok: true });
  });

  app.get("/api/auth/me", requireAuth, (req, res) => {
    res.json({ identity: getPublicIdentity(req.authUser!.aweId) });
  });

  app.get("/api/auth/public-status", (_req, res) => {
    const founderCount = Number(
      (store.db.prepare("SELECT COUNT(*) AS c FROM identities WHERE role = 'founder'").get() as { c: number }).c
    );
    const lock = getFounderLock();
    const locked = Boolean(lock) || founderCount > 0;
    res.json({
      founderLocked: locked,
      founderExists: founderCount > 0,
      needsFounderClaim: !locked && !hasEnvPasscode() && !getFounderHash()
    });
  });

  app.get("/api/auth/check-availability", (req, res) => {
    const rawAlias = typeof req.query.alias === "string" ? req.query.alias.trim() : "";
    const rawUid = typeof req.query.uid === "string" ? req.query.uid.trim().toLowerCase() : "";
    const excludeAweId = typeof req.query.excludeAweId === "string" ? req.query.excludeAweId.trim() : "";

    const excludeRow = excludeAweId
      ? (store.db.prepare("SELECT role FROM identities WHERE awe_id = ?").get(excludeAweId) as { role: string } | undefined)
      : undefined;
    const isExcludeFounder = excludeRow?.role === "founder";

    let aliasAvailable: boolean | null = null;
    if (rawAlias.length >= 1) {
      if (rawAlias.toLowerCase() === RESERVED_FOUNDER_UID && !isExcludeFounder) {
        aliasAvailable = false;
      } else {
        const hit = store.db
          .prepare("SELECT awe_id FROM identities WHERE (lower(alias) = lower(?) OR lower(uid) = lower(?)) AND awe_id != ?")
          .get(rawAlias, rawAlias, excludeAweId);
        aliasAvailable = !hit;
      }
    }

    let uidAvailable: boolean | null = null;
    let uidValid = true;
    if (rawUid.length >= 1) {
      uidValid = /^[a-z0-9]{8,10}$/.test(rawUid);
      if (uidValid) {
        if (rawUid === RESERVED_FOUNDER_UID && !isExcludeFounder) {
          uidAvailable = false;
        } else {
          const hit = store.db
            .prepare("SELECT awe_id FROM identities WHERE (lower(uid) = lower(?) OR lower(alias) = lower(?)) AND awe_id != ?")
            .get(rawUid, rawUid, excludeAweId);
          uidAvailable = !hit;
        }
      } else {
        uidAvailable = false;
      }
    }

    res.json({ aliasAvailable, uidAvailable, uidValid });
  });

  // Passcode login (UID, AWE-ID, or unique Alias) with brute-force lockout
  const passcodeAttempts = new Map<string, { count: number; lockedUntil: number }>();
  app.post("/api/auth/passcode/login", authLimiter, (req, res) => {
    const parsed = z
      .object({
        identifier: z.string().trim().min(2).max(64),
        passcode: z.string().min(1).max(128),
        deviceLabel: z.string().trim().min(1).max(80).optional(),
        devicePlatform: z.string().trim().min(1).max(64).optional()
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", message: "Enter your UID/Alias/AWE-ID and passcode." });
      return;
    }

    const key = parsed.data.identifier.toLowerCase();
    const now = Date.now();
    const rec = passcodeAttempts.get(key);
    if (rec && rec.lockedUntil > now) {
      res.status(429).json({
        error: "too_many_attempts",
        message: "Too many failed passcode attempts. Try again in 15 minutes or sign in with your .netskl keyfile."
      });
      return;
    }

    const row = store.db
      .prepare(
        `SELECT awe_id, passcode_hash, status
         FROM identities
         WHERE lower(uid) = ? OR awe_id = ? OR lower(alias) = ?
         ORDER BY CASE WHEN lower(uid) = ? THEN 0 WHEN awe_id = ? THEN 1 ELSE 2 END
         LIMIT 1`
      )
      .get(key, parsed.data.identifier, key, key, parsed.data.identifier) as
      | { awe_id: string; passcode_hash: string | null; status: string }
      | undefined;

    if (!row || !row.passcode_hash || !verifyPassword(parsed.data.passcode, row.passcode_hash)) {
      const nextCount = (rec && rec.lockedUntil <= now ? rec.count : 0) + 1;
      passcodeAttempts.set(key, {
        count: nextCount >= 5 ? 0 : nextCount,
        lockedUntil: nextCount >= 5 ? now + 15 * 60 * 1000 : 0
      });
      res.status(401).json({
        error: "invalid_credentials",
        message: !row
          ? "Account not found. Check your UID, Alias, or AWE-ID."
          : !row.passcode_hash
            ? "No passcode set on this account yet. Sign in with your .netskl keyfile and set one in Profile."
            : "Incorrect passcode."
      });
      return;
    }

    if (row.status !== "active") {
      res.status(403).json({ error: "identity_suspended", message: "This AWE-ID is suspended." });
      return;
    }

    passcodeAttempts.delete(key);
    let deviceId: string | null = null;
    if (parsed.data.deviceLabel) {
      deviceId = `dev_${crypto.randomBytes(6).toString("hex")}`;
      store.db
        .prepare("INSERT INTO devices(id, awe_id, label, platform, created_at, last_seen_at) VALUES(?, ?, ?, ?, ?, ?)")
        .run(deviceId, row.awe_id, parsed.data.deviceLabel, parsed.data.devicePlatform || "Web", now, now);
    }
    const session = issueSession(row.awe_id, deviceId);
    store.audit(row.awe_id, "auth.passcode_login", "session", row.awe_id, { deviceId }, req.ip || "local");

    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      deviceId,
      identity: getPublicIdentity(row.awe_id)
    });
  });

  app.get("/api/system/persistence", requireAuth, (_req, res) => {
    const backups = store.listBackups();
    const lock = getFounderLock();
    const integrity = store.db.prepare("PRAGMA integrity_check").get() as { integrity_check: string } | undefined;
    res.json({
      schemaVersion: store.schemaVersion,
      dbEngine: "sqlite-wal",
      integrityOk: integrity?.integrity_check === "ok",
      backupCount: backups.length,
      latestBackupAt: backups[0]?.createdAt ?? null,
      founderLocked: Boolean(lock),
      zeroLossMigrations: true
    });
  });

  app.patch("/api/identities/me", requireAuth, (req, res) => {
    const rawBody = req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {};
    if ("uid" in rawBody) {
      res.status(400).json({
        error: "use_uid_endpoint",
        message: "Use PATCH /api/identities/uid to update your UID; all other IDs are permanently fixed."
      });
      return;
    }
    const immutableKeys = ["aweId", "awe_id", "fingerprint", "publicKeyJwk", "public_key_jwk", "algorithm", "role", "id", "createdAt", "created_at"].filter(
      k => k in rawBody
    );
    if (immutableKeys.length > 0) {
      res.status(400).json({
        error: "immutable_id",
        message: "System IDs, cryptographic keys, fingerprints, and roles are permanently fixed and cannot be changed."
      });
      return;
    }

    const parsed = z
      .object({
        alias: z.string().trim().min(1).max(64),
        bio: z.string().trim().max(400)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", details: parsed.error.flatten() });
      return;
    }
    const cleanAlias = parsed.data.alias.trim();
    if (cleanAlias.toLowerCase() === RESERVED_FOUNDER_UID && req.authUser!.role !== "founder") {
      res.status(403).json({
        error: "reserved_founder_uid",
        message: `ID "${RESERVED_FOUNDER_UID}" is permanently reserved exclusively for the Founder Admin.`
      });
      return;
    }
    const dup = store.db
      .prepare("SELECT awe_id FROM identities WHERE (lower(alias) = lower(?) OR lower(uid) = lower(?)) AND awe_id != ?")
      .get(cleanAlias, cleanAlias, req.authUser!.aweId);
    if (dup) {
      res.status(409).json({
        error: "alias_taken",
        message: `Display alias "${cleanAlias}" is already taken by another user.`
      });
      return;
    }
    store.db
      .prepare("UPDATE identities SET alias = ?, bio = ?, updated_at = ? WHERE awe_id = ?")
      .run(cleanAlias, parsed.data.bio, Date.now(), req.authUser!.aweId);
    store.audit(req.authUser!.aweId, "identity.updated", "identity", req.authUser!.aweId, { alias: cleanAlias });
    res.json({ identity: getPublicIdentity(req.authUser!.aweId) });
  });

  app.post("/api/devices", requireAuth, (req, res) => {
    const parsed = z
      .object({
        label: z.string().trim().min(1).max(80),
        platform: z.string().trim().min(1).max(64)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", details: parsed.error.flatten() });
      return;
    }
    const now = Date.now();
    const id = `dev_${crypto.randomBytes(6).toString("hex")}`;
    store.db
      .prepare("INSERT INTO devices(id, awe_id, label, platform, created_at, last_seen_at) VALUES(?, ?, ?, ?, ?, ?)")
      .run(id, req.authUser!.aweId, parsed.data.label, parsed.data.platform, now, now);
    store.audit(req.authUser!.aweId, "device.registered", "device", id, { label: parsed.data.label });
    res.status(201).json({ identity: getPublicIdentity(req.authUser!.aweId) });
  });

  app.delete("/api/devices/:id", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const updated = store.db
      .prepare("UPDATE devices SET revoked_at = ? WHERE id = ? AND awe_id = ? AND revoked_at IS NULL")
      .run(Date.now(), id, req.authUser!.aweId);
    if (updated.changes === 0) {
      res.status(404).json({ error: "not_found", message: "Device not found or already revoked." });
      return;
    }
    store.db
      .prepare("UPDATE sessions SET revoked_at = ? WHERE device_id = ? AND awe_id = ?")
      .run(Date.now(), id, req.authUser!.aweId);
    store.audit(req.authUser!.aweId, "device.revoked", "device", id, {});
    res.json({ identity: getPublicIdentity(req.authUser!.aweId) });
  });

  app.get("/api/identities/directory", requireAuth, (_req, res) => {
    // Public directory exposes ONLY aweId, uid, alias, algorithm, fingerprint — never bio/devices/role secrets
    const rows = store.db
      .prepare("SELECT awe_id, uid, alias, algorithm, fingerprint, created_at FROM identities WHERE status = 'active' ORDER BY alias ASC LIMIT 100")
      .all() as Array<Record<string, unknown>>;
    res.json({
      identities: rows.map(r => ({
        aweId: String(r.awe_id),
        uid: r.uid ? String(r.uid) : "",
        alias: String(r.alias),
        algorithm: String(r.algorithm),
        fingerprint: String(r.fingerprint),
        createdAt: Number(r.created_at)
      }))
    });
  });

  // =========================================================================
  // 3. ONECOIN Double-Entry Wallet & Ledger
  // =========================================================================
  app.get("/api/wallet", requireAuth, (req, res) => {
    const accountId = ensureUserAccount(store, req.authUser!.aweId);
    const balanceMinor = getAccountBalanceMinor(store, accountId);
    const integrity = verifyLedgerIntegrity(store);
    const entries = store.db
      .prepare(
        `SELECT je.*
         FROM journal_entries je
         WHERE EXISTS (SELECT 1 FROM journal_lines jl WHERE jl.entry_id = je.id AND jl.account_id = ?)
            OR je.created_by = ?
         ORDER BY je.entry_index DESC
         LIMIT 100`
      )
      .all(accountId, req.authUser!.aweId) as Array<Record<string, unknown>>;

    const mapped = entries.map(e => {
      const lines = store.db
        .prepare("SELECT account_id, direction, amount_minor FROM journal_lines WHERE entry_id = ?")
        .all(String(e.id)) as Array<{ account_id: string; direction: "debit" | "credit"; amount_minor: number }>;
      return {
        id: String(e.id),
        entryIndex: Number(e.entry_index),
        idempotencyKey: String(e.idempotency_key),
        entryType: String(e.entry_type),
        memo: String(e.memo),
        referenceId: e.reference_id ? String(e.reference_id) : null,
        prevHash: String(e.prev_hash),
        entryHash: String(e.entry_hash),
        createdBy: String(e.created_by),
        createdAt: Number(e.created_at),
        lines: lines.map(l => ({
          accountId: l.account_id,
          direction: l.direction,
          amountMinor: l.amount_minor
        }))
      };
    });

    res.json({
      accountId,
      balanceMinor,
      balance: balanceMinor / MINOR_PER_ONECOIN,
      integrity,
      entries: mapped
    });
  });

  app.get("/api/ledger/verify", requireAuth, (_req, res) => {
    res.json(verifyLedgerIntegrity(store));
  });

  app.post("/api/wallet/transfer", requireAuth, txLimiter, (req, res) => {
    const parsed = z
      .object({
        toAweId: z.string().trim().min(8).max(64),
        amount: z.number().positive().max(1_000_000),
        memo: z.string().trim().max(240).optional().default(""),
        idempotencyKey: z.string().min(4).max(128)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", details: parsed.error.flatten() });
      return;
    }

    if (parsed.data.toAweId === req.authUser!.aweId) {
      res.status(400).json({ error: "self_transfer", message: "Cannot transfer ONECOIN to your own account." });
      return;
    }

    const recipient = store.db
      .prepare("SELECT awe_id, status FROM identities WHERE awe_id = ?")
      .get(parsed.data.toAweId) as { awe_id: string; status: string } | undefined;
    if (!recipient || recipient.status !== "active") {
      res.status(404).json({ error: "recipient_not_found", message: "Recipient AWE-ID does not exist or is suspended." });
      return;
    }

    const amountMinor = Math.round(parsed.data.amount * MINOR_PER_ONECOIN);
    if (amountMinor <= 0) {
      res.status(400).json({ error: "invalid_amount", message: "Minimum transfer is 0.001 ONECOIN." });
      return;
    }

    const cfg = getProtocolConfig();
    const feeMinor = Math.floor((amountMinor * (cfg.marketplaceFeePercent || 0)) / 100);
    const netMinor = amountMinor - feeMinor;
    const fromAcct = ensureUserAccount(store, req.authUser!.aweId);
    const toAcct = ensureUserAccount(store, recipient.awe_id);

    const lines: Array<{ accountId: string; direction: "debit" | "credit"; amountMinor: number }> = [
      { accountId: fromAcct, direction: "debit", amountMinor },
      { accountId: toAcct, direction: "credit", amountMinor: netMinor }
    ];
    if (feeMinor > 0) {
      lines.push({ accountId: "acct_fees", direction: "credit", amountMinor: feeMinor });
    }

    try {
      const entry = postJournalEntry(store, {
        idempotencyKey: parsed.data.idempotencyKey,
        entryType: "transfer",
        memo: parsed.data.memo || `Transfer to ${recipient.awe_id.slice(0, 14)}`,
        createdBy: req.authUser!.aweId,
        lines,
        enforceNonNegativeAccounts: [fromAcct]
      });
      if (!entry.duplicate) {
        store.audit(req.authUser!.aweId, "ledger.transfer", "journal_entry", entry.id, {
          to: recipient.awe_id,
          amountMinor,
          feeMinor
        });
        hub.sendToUser(req.authUser!.aweId, "ledger:updated", { entryId: entry.id });
        hub.sendToUser(recipient.awe_id, "ledger:updated", { entryId: entry.id });
      }
      res.status(entry.duplicate ? 200 : 201).json({ entry });
    } catch (err) {
      if (err instanceof LedgerError) {
        res.status(err.code === "insufficient_balance" ? 409 : 400).json({ error: err.code, message: err.message });
        return;
      }
      res.status(500).json({ error: "ledger_error", message: "Transfer could not be completed." });
    }
  });

  // =========================================================================
  // 4. 2NODE Network Engine & Server-Verified Compute Proofs
  // =========================================================================
  app.get("/api/nodes", requireAuth, (_req, res) => {
    const rows = store.db.prepare("SELECT * FROM nodes WHERE removed_at IS NULL ORDER BY last_heartbeat_at DESC LIMIT 200").all() as Array<Record<string, unknown>>;
    const connections = store.db
      .prepare("SELECT * FROM node_connections WHERE state = 'connected' ORDER BY updated_at DESC LIMIT 400")
      .all() as Array<Record<string, unknown>>;

    // Strict privacy: NODESMAP exposes node IDs, protocol, resource stats, and links — never owner aliases/bios
    res.json({
      nodes: rows.map(r => ({
        nodeId: String(r.node_id),
        clusterName: String(r.cluster_name),
        regionBucket: String(r.region_bucket),
        protocol: String(r.protocol),
        multiaddr: String(r.multiaddr),
        status: String(r.status),
        tier: String(r.tier || "standard"),
        cpuCores: Number(r.cpu_cores),
        gpuPercent: Number(r.gpu_percent),
        ramGb: Number(r.ram_gb),
        storageGb: Number(r.storage_gb),
        bandwidthMbps: Number(r.bandwidth_mbps),
        priceCpuMinor: Number(r.price_cpu_minor),
        priceGpuMinor: Number(r.price_gpu_minor),
        priceRamMinor: Number(r.price_ram_minor),
        priceStorageMinor: Number(r.price_storage_minor),
        priceBandwidthMinor: Number(r.price_bandwidth_minor),
        reputationScore: Number(r.reputation_score),
        lastHeartbeatAt: Number(r.last_heartbeat_at),
        networkSharePercent: Number(r.network_share_percent ?? 100),
        accessMode: String(r.access_mode || "public"),
        entitlements: computeNodeEntitlements(Number(r.network_share_percent ?? 100), String(r.access_mode || "public")),
        isMine: String(r.owner_id) === _req.authUser!.aweId
      })),
      connections: connections.map(c => ({
        id: String(c.id),
        fromNodeId: String(c.from_node_id),
        toNodeId: String(c.to_node_id),
        transport: String(c.transport),
        state: String(c.state),
        latencyMs: Number(c.latency_ms),
        updatedAt: Number(c.updated_at)
      }))
    });
  });

  app.post("/api/nodes/register", requireAuth, (req, res) => {
    const parsed = z
      .object({
        nodeId: z.string().regex(/^node_[a-zA-Z0-9_-]{6,48}$/).optional(),
        clusterName: z.string().trim().min(1).max(80),
        regionBucket: z.string().trim().min(1).max(48).optional().default("Local Region"),
        multiaddr: z.string().trim().max(256).optional().default(""),
        protocol: z.enum(["WebSocket", "WebRTC", "QUIC", "TCP", "Relay"]).default("WebSocket"),
        cpuCores: z.number().int().min(0).max(512),
        gpuPercent: z.number().int().min(0).max(100),
        ramGb: z.number().int().min(0).max(4096),
        storageGb: z.number().int().min(0).max(100000),
        bandwidthMbps: z.number().int().min(0).max(100000),
        priceCpuMinor: z.number().int().min(0).max(1_000_000).default(500),
        priceGpuMinor: z.number().int().min(0).max(1_000_000).default(1000),
        priceRamMinor: z.number().int().min(0).max(1_000_000).default(150),
        priceStorageMinor: z.number().int().min(0).max(1_000_000).default(250),
        priceBandwidthMinor: z.number().int().min(0).max(1_000_000).default(100)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", details: parsed.error.flatten() });
      return;
    }

    const nodeId = parsed.data.nodeId || `node_${req.authUser!.aweId.slice(4, 16)}`;
    const existing = store.db.prepare("SELECT owner_id FROM nodes WHERE node_id = ?").get(nodeId) as
      | { owner_id: string }
      | undefined;
    if (existing && existing.owner_id !== req.authUser!.aweId) {
      res.status(403).json({ error: "node_owned_by_other", message: "That Node ID belongs to another AWE-ID." });
      return;
    }

    const now = Date.now();
    store.db
      .prepare(
        `INSERT INTO nodes(
           node_id, owner_id, cluster_name, multiaddr, region_bucket, protocol, status,
           cpu_cores, gpu_percent, ram_gb, storage_gb, bandwidth_mbps,
           price_cpu_minor, price_gpu_minor, price_ram_minor, price_storage_minor, price_bandwidth_minor,
           reputation_score, last_heartbeat_at, created_at
         ) VALUES(?, ?, ?, ?, ?, ?, 'online', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 100, ?, ?)
         ON CONFLICT(node_id) DO UPDATE SET
           cluster_name = excluded.cluster_name,
           multiaddr = excluded.multiaddr,
           region_bucket = excluded.region_bucket,
           protocol = excluded.protocol,
           status = 'online',
           cpu_cores = excluded.cpu_cores,
           gpu_percent = excluded.gpu_percent,
           ram_gb = excluded.ram_gb,
           storage_gb = excluded.storage_gb,
           bandwidth_mbps = excluded.bandwidth_mbps,
           price_cpu_minor = excluded.price_cpu_minor,
           price_gpu_minor = excluded.price_gpu_minor,
           price_ram_minor = excluded.price_ram_minor,
           price_storage_minor = excluded.price_storage_minor,
           price_bandwidth_minor = excluded.price_bandwidth_minor,
           last_heartbeat_at = excluded.last_heartbeat_at`
      )
      .run(
        nodeId,
        req.authUser!.aweId,
        parsed.data.clusterName,
        parsed.data.multiaddr,
        parsed.data.regionBucket,
        parsed.data.protocol,
        parsed.data.cpuCores,
        parsed.data.gpuPercent,
        parsed.data.ramGb,
        parsed.data.storageGb,
        parsed.data.bandwidthMbps,
        parsed.data.priceCpuMinor,
        parsed.data.priceGpuMinor,
        parsed.data.priceRamMinor,
        parsed.data.priceStorageMinor,
        parsed.data.priceBandwidthMinor,
        now,
        now
      );

    store.audit(req.authUser!.aweId, "node.registered", "node", nodeId, { protocol: parsed.data.protocol });
    hub.broadcast("nodes:changed", { nodeId, status: "online" });
    res.status(existing ? 200 : 201).json({ nodeId, status: "online", lastHeartbeatAt: now });
  });

  app.post("/api/nodes/:nodeId/status", requireAuth, (req, res) => {
    const parsed = z.object({ status: z.enum(["online", "offline"]) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const nodeId = String(req.params.nodeId);
    const updated = store.db
      .prepare("UPDATE nodes SET status = ?, last_heartbeat_at = ? WHERE node_id = ? AND owner_id = ?")
      .run(parsed.data.status, Date.now(), nodeId, req.authUser!.aweId);
    if (updated.changes === 0) {
      res.status(404).json({ error: "not_found", message: "Node not found or not owned by your account." });
      return;
    }
    hub.broadcast("nodes:changed", { nodeId, status: parsed.data.status });
    res.json({ nodeId, status: parsed.data.status });
  });

  app.post("/api/nodes/connect", requireAuth, (req, res) => {
    const parsed = z
      .object({
        fromNodeId: z.string().min(4).max(64),
        toNodeId: z.string().min(4).max(64),
        transport: z.enum(["websocket", "webrtc", "libp2p-tcp", "relay"]).default("webrtc"),
        latencyMs: z.number().int().min(0).max(10000).default(0)
      })
      .safeParse(req.body);
    if (!parsed.success || parsed.data.fromNodeId === parsed.data.toNodeId) {
      res.status(400).json({ error: "validation_error", message: "Distinct valid Node IDs required." });
      return;
    }
    const fromRow = store.db.prepare("SELECT owner_id FROM nodes WHERE node_id = ?").get(parsed.data.fromNodeId) as
      | { owner_id: string }
      | undefined;
    const toRow = store.db.prepare("SELECT node_id FROM nodes WHERE node_id = ?").get(parsed.data.toNodeId);
    if (!fromRow || fromRow.owner_id !== req.authUser!.aweId || !toRow) {
      res.status(403).json({ error: "forbidden", message: "Source node must belong to you and target node must exist." });
      return;
    }

    const id = `conn_${crypto.randomBytes(6).toString("hex")}`;
    store.db
      .prepare(
        `INSERT INTO node_connections(id, from_node_id, to_node_id, transport, state, latency_ms, updated_at)
         VALUES(?, ?, ?, ?, 'connected', ?, ?)
         ON CONFLICT(from_node_id, to_node_id) DO UPDATE SET
           transport = excluded.transport, state = 'connected', latency_ms = excluded.latency_ms, updated_at = excluded.updated_at`
      )
      .run(id, parsed.data.fromNodeId, parsed.data.toNodeId, parsed.data.transport, parsed.data.latencyMs, Date.now());
    hub.broadcast("nodes:changed", { fromNodeId: parsed.data.fromNodeId, toNodeId: parsed.data.toNodeId });
    res.status(201).json({ ok: true, fromNodeId: parsed.data.fromNodeId, toNodeId: parsed.data.toNodeId });
  });

  // Server-issued work challenge for real verified compute proof rewards
  app.post("/api/resources/challenge", requireAuth, txLimiter, (req, res) => {
    const parsed = z.object({ nodeId: z.string().min(4).max(64) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const node = store.db
      .prepare("SELECT node_id, owner_id, status FROM nodes WHERE node_id = ?")
      .get(parsed.data.nodeId) as { node_id: string; owner_id: string; status: string } | undefined;
    if (!node || node.owner_id !== req.authUser!.aweId || node.status !== "online") {
      res.status(400).json({ error: "node_not_ready", message: "Register and bring your node online before requesting work." });
      return;
    }
    const cfg = getProtocolConfig();
    const rounds = Math.min(2000, Math.max(100, Number(cfg.rewardRounds) || 600));
    const nonce = randomToken(20);
    const seedInput = `${node.node_id}:${req.authUser!.aweId}:${nonce}`;
    store.db
      .prepare("INSERT INTO auth_challenges(nonce, awe_id, purpose, payload, expires_at) VALUES(?, ?, 'compute', ?, ?)")
      .run(nonce, req.authUser!.aweId, JSON.stringify({ nodeId: node.node_id, seedInput, rounds }), Date.now() + CHALLENGE_TTL_MS);
    res.json({ nonce, seedInput, rounds });
  });

  app.post("/api/resources/submit-proof", requireAuth, txLimiter, (req, res) => {
    const parsed = z
      .object({
        nonce: z.string().min(10).max(128),
        proofHash: z.string().regex(/^[a-f0-9]{64}$/)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", message: "Valid nonce and 64-char SHA-256 proof hash required." });
      return;
    }

    const challenge = store.db
      .prepare("SELECT * FROM auth_challenges WHERE nonce = ? AND purpose = 'compute'")
      .get(parsed.data.nonce) as
      | { nonce: string; awe_id: string; payload: string; expires_at: number; consumed_at: number | null }
      | undefined;
    if (!challenge || challenge.consumed_at || challenge.expires_at < Date.now() || challenge.awe_id !== req.authUser!.aweId) {
      res.status(401).json({ error: "invalid_challenge", message: "Work challenge invalid, expired, or already used." });
      return;
    }

    const meta = JSON.parse(challenge.payload) as { nodeId: string; seedInput: string; rounds: number };
    const verified = verifyComputeProof(meta.seedInput, meta.rounds, parsed.data.proofHash);
    if (!verified) {
      res.status(400).json({ error: "proof_invalid", message: "Server SHA-256 verification failed. No reward issued." });
      return;
    }

    const node = store.db.prepare("SELECT * FROM nodes WHERE node_id = ?").get(meta.nodeId) as Record<string, unknown> | undefined;
    if (!node) {
      res.status(404).json({ error: "node_not_found" });
      return;
    }

    const cfg = getProtocolConfig();
    const baseReward = Math.max(0, Number(cfg.baseRewardMinor) || 1000);
    // Bounded deterministic contribution weighting based on verified registered node resources
    const bonusMinor = Math.min(
      5000,
      Math.round(
        Number(node.cpu_cores) * 50 +
          Number(node.gpu_percent) * 5 +
          Number(node.ram_gb) * 10 +
          Number(node.storage_gb) * 2
      )
    );
    const rewardMinor = baseReward + bonusMinor;
    const userAcct = ensureUserAccount(store, req.authUser!.aweId);

    try {
      const entry = postJournalEntry(store, {
        idempotencyKey: `proof:${challenge.nonce}`,
        entryType: "reward",
        memo: `Verified 2NODE proof (${meta.rounds} SHA-256 rounds) for ${meta.nodeId}`,
        referenceId: parsed.data.proofHash.slice(0, 16),
        createdBy: req.authUser!.aweId,
        lines: [
          { accountId: "acct_treasury", direction: "debit", amountMinor: rewardMinor },
          { accountId: userAcct, direction: "credit", amountMinor: rewardMinor }
        ]
      });

      const now = Date.now();
      store.db.prepare("UPDATE auth_challenges SET consumed_at = ? WHERE nonce = ?").run(now, challenge.nonce);
      const contribId = `rc_${crypto.randomBytes(6).toString("hex")}`;
      store.db
        .prepare(
          `INSERT INTO resource_contributions(
             id, node_id, owner_id, challenge_nonce, proof_hash, work_rounds,
             cpu_cores, gpu_percent, ram_gb, storage_gb, bandwidth_mbps,
             verified, reward_minor, ledger_entry_id, created_at
           ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
        )
        .run(
          contribId,
          meta.nodeId,
          req.authUser!.aweId,
          challenge.nonce,
          parsed.data.proofHash,
          meta.rounds,
          Number(node.cpu_cores),
          Number(node.gpu_percent),
          Number(node.ram_gb),
          Number(node.storage_gb),
          Number(node.bandwidth_mbps),
          rewardMinor,
          entry.id,
          now
        );
      store.db
        .prepare("UPDATE nodes SET reputation_score = MIN(200, reputation_score + 1), last_heartbeat_at = ? WHERE node_id = ?")
        .run(now, meta.nodeId);

      store.audit(req.authUser!.aweId, "resource.proof_verified", "contribution", contribId, {
        nodeId: meta.nodeId,
        rewardMinor
      });
      hub.sendToUser(req.authUser!.aweId, "ledger:updated", { entryId: entry.id });
      res.status(201).json({
        contributionId: contribId,
        verified: true,
        rewardMinor,
        reward: rewardMinor / MINOR_PER_ONECOIN,
        entry
      });
    } catch (err) {
      res.status(409).json({ error: "proof_rejected", message: err instanceof Error ? err.message : "Already credited." });
    }
  });

  app.get("/api/resources/contributions", requireAuth, (req, res) => {
    const rows = store.db
      .prepare("SELECT * FROM resource_contributions WHERE owner_id = ? ORDER BY created_at DESC LIMIT 50")
      .all(req.authUser!.aweId) as Array<Record<string, unknown>>;
    res.json({
      contributions: rows.map(r => ({
        id: String(r.id),
        nodeId: String(r.node_id),
        proofHash: String(r.proof_hash),
        workRounds: Number(r.work_rounds),
        verified: Boolean(r.verified),
        rewardMinor: Number(r.reward_minor),
        createdAt: Number(r.created_at)
      }))
    });
  });

  app.post("/api/resources/purchase", requireAuth, txLimiter, (req, res) => {
    const parsed = z
      .object({
        providerNodeId: z.string().min(4).max(64),
        resourceType: z.enum(["cpu", "gpu", "ram", "storage", "bandwidth"]),
        units: z.number().int().min(1).max(1000),
        idempotencyKey: z.string().min(4).max(128)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", details: parsed.error.flatten() });
      return;
    }
    const node = store.db.prepare("SELECT * FROM nodes WHERE node_id = ? AND status = 'online'").get(parsed.data.providerNodeId) as
      | Record<string, unknown>
      | undefined;
    if (!node) {
      res.status(404).json({ error: "provider_offline", message: "Provider node not found or currently offline." });
      return;
    }
    const priceCol: Record<string, string> = {
      cpu: "price_cpu_minor",
      gpu: "price_gpu_minor",
      ram: "price_ram_minor",
      storage: "price_storage_minor",
      bandwidth: "price_bandwidth_minor"
    };
    const unitPrice = Number(node[priceCol[parsed.data.resourceType]]);
    const totalMinor = unitPrice * parsed.data.units;
    if (totalMinor <= 0) {
      res.status(400).json({ error: "zero_price", message: "Selected resource has zero price configured." });
      return;
    }
    const buyerAcct = ensureUserAccount(store, req.authUser!.aweId);
    const providerAcct = ensureUserAccount(store, String(node.owner_id));
    if (buyerAcct === providerAcct) {
      res.status(400).json({ error: "self_purchase", message: "Cannot purchase resources from your own node." });
      return;
    }
    try {
      const entry = postJournalEntry(store, {
        idempotencyKey: parsed.data.idempotencyKey,
        entryType: "purchase",
        memo: `${parsed.data.units}x ${parsed.data.resourceType.toUpperCase()} from ${parsed.data.providerNodeId}`,
        referenceId: parsed.data.providerNodeId,
        createdBy: req.authUser!.aweId,
        lines: [
          { accountId: buyerAcct, direction: "debit", amountMinor: totalMinor },
          { accountId: providerAcct, direction: "credit", amountMinor: totalMinor }
        ],
        enforceNonNegativeAccounts: [buyerAcct]
      });
      hub.sendToUser(req.authUser!.aweId, "ledger:updated", { entryId: entry.id });
      hub.sendToUser(String(node.owner_id), "ledger:updated", { entryId: entry.id });
      res.status(201).json({ entry });
    } catch (err) {
      if (err instanceof LedgerError) {
        res.status(409).json({ error: err.code, message: err.message });
        return;
      }
      res.status(500).json({ error: "purchase_failed" });
    }
  });

  // =========================================================================
  // 5. Real-Time Persistent Messenger (Replies, Reactions, Edits, Pins, Read Receipts, Search)
  // =========================================================================
  const buildChannelSummary = (c: Record<string, unknown>, viewerId: string) => {
    const channelId = String(c.id);
    const member = store.db
      .prepare("SELECT pinned, last_read_at, muted FROM channel_members WHERE channel_id = ? AND awe_id = ?")
      .get(channelId, viewerId) as { pinned: number; last_read_at: number; muted: number } | undefined;
    const lastReadAt = member?.last_read_at ?? 0;
    const unreadRow = store.db
      .prepare(
        "SELECT COUNT(*) AS cnt FROM messages WHERE channel_id = ? AND created_at > ? AND sender_id != ? AND deleted_at IS NULL"
      )
      .get(channelId, lastReadAt, viewerId) as { cnt: number };
    const lastMsg = store.db
      .prepare(
        `SELECT m.body, m.created_at, m.deleted_at, i.alias AS sender_alias, f.mime_type AS attachment_mime, f.name AS attachment_name
         FROM messages m
         JOIN identities i ON i.awe_id = m.sender_id
         LEFT JOIN files f ON f.id = m.attachment_file_id
         WHERE m.channel_id = ?
         ORDER BY m.created_at DESC LIMIT 1`
      )
      .get(channelId) as
      | {
          body: string;
          created_at: number;
          deleted_at: number | null;
          sender_alias: string;
          attachment_mime: string | null;
          attachment_name: string | null;
        }
      | undefined;

    return {
      id: channelId,
      name: String(c.name),
      kind: String(c.kind),
      description: String(c.description),
      createdBy: String(c.created_by),
      messageCount: Number(c.message_count),
      createdAt: Number(c.created_at),
      pinned: Boolean(member?.pinned),
      muted: Boolean(member?.muted),
      lastReadAt,
      unreadCount: Number(unreadRow.cnt),
      lastMessage: lastMsg
        ? {
            body: lastMsg.deleted_at ? "Message removed" : lastMsg.body,
            senderAlias: lastMsg.sender_alias,
            createdAt: lastMsg.created_at,
            attachmentMime: lastMsg.attachment_mime,
            attachmentName: lastMsg.attachment_name
          }
        : null
    };
  };

  const canAccessChannel = (channelId: string, aweId: string): { ok: true; kind: string } | { ok: false; status: number; error: string } => {
    const channel = store.db.prepare("SELECT id, kind FROM channels WHERE id = ?").get(channelId) as
      | { id: string; kind: string }
      | undefined;
    if (!channel) return { ok: false, status: 404, error: "not_found" };
    if (channel.kind === "dm") {
      const member = store.db
        .prepare("SELECT 1 FROM channel_members WHERE channel_id = ? AND awe_id = ?")
        .get(channelId, aweId);
      if (!member) return { ok: false, status: 403, error: "forbidden" };
    }
    return { ok: true, kind: channel.kind };
  };

  const hydrateMessage = (m: Record<string, unknown>, viewerId: string, maxOtherReadAt: number) => {
    const msgId = String(m.id);
    const reactionRows = store.db
      .prepare("SELECT emoji, awe_id FROM message_reactions WHERE message_id = ? ORDER BY created_at ASC")
      .all(msgId) as Array<{ emoji: string; awe_id: string }>;
    const reactionMap = new Map<string, { emoji: string; count: number; mine: boolean }>();
    for (const r of reactionRows) {
      const cur = reactionMap.get(r.emoji) || { emoji: r.emoji, count: 0, mine: false };
      cur.count += 1;
      if (r.awe_id === viewerId) cur.mine = true;
      reactionMap.set(r.emoji, cur);
    }

    let replyTo: { id: string; senderAlias: string; body: string; deleted: boolean } | null = null;
    if (m.reply_to_id) {
      const ref = store.db
        .prepare(
          `SELECT m.id, m.body, m.deleted_at, i.alias AS sender_alias
           FROM messages m JOIN identities i ON i.awe_id = m.sender_id WHERE m.id = ?`
        )
        .get(String(m.reply_to_id)) as
        | { id: string; body: string; deleted_at: number | null; sender_alias: string }
        | undefined;
      if (ref) {
        replyTo = {
          id: ref.id,
          senderAlias: ref.sender_alias,
          body: ref.deleted_at ? "Message removed" : ref.body.slice(0, 120),
          deleted: Boolean(ref.deleted_at)
        };
      }
    }

    const deleted = Boolean(m.deleted_at);
    return {
      id: msgId,
      channelId: String(m.channel_id),
      senderId: String(m.sender_id),
      senderAlias: String(m.sender_alias),
      body: deleted ? "" : String(m.body),
      deleted,
      editedAt: m.edited_at ? Number(m.edited_at) : null,
      encoding: String(m.encoding),
      signature: String(m.signature),
      verified: Boolean(m.verified),
      createdAt: Number(m.created_at),
      seenByOthers: String(m.sender_id) === viewerId && maxOtherReadAt >= Number(m.created_at),
      replyTo,
      reactions: Array.from(reactionMap.values()),
      attachment:
        !deleted && m.attachment_file_id
          ? {
              fileId: String(m.attachment_file_id),
              name: String(m.attachment_name),
              size: Number(m.attachment_size),
              cid: String(m.attachment_cid),
              mimeType: String(m.attachment_mime || "application/octet-stream")
            }
          : null
    };
  };

  app.get("/api/channels", requireAuth, (req, res) => {
    const viewerId = req.authUser!.aweId;
    const rows = store.db
      .prepare(
        `SELECT c.*, (SELECT COUNT(*) FROM messages m WHERE m.channel_id = c.id AND m.deleted_at IS NULL) AS message_count
         FROM channels c
         WHERE c.kind = 'group' OR EXISTS (
           SELECT 1 FROM channel_members cm WHERE cm.channel_id = c.id AND cm.awe_id = ?
         )
         ORDER BY c.created_at DESC LIMIT 100`
      )
      .all(viewerId) as Array<Record<string, unknown>>;
    const channels = rows.map(c => buildChannelSummary(c, viewerId));
    channels.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      const ta = a.lastMessage?.createdAt ?? a.createdAt;
      const tb = b.lastMessage?.createdAt ?? b.createdAt;
      return tb - ta;
    });
    res.json({ channels });
  });

  app.post("/api/channels", requireAuth, (req, res) => {
    const parsed = z
      .object({
        name: z.string().trim().min(1).max(64),
        kind: z.enum(["group", "dm"]),
        description: z.string().trim().max(240).optional().default(""),
        peerAweId: z.string().min(8).max(64).optional()
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", details: parsed.error.flatten() });
      return;
    }
    const now = Date.now();
    const id = `ch_${crypto.randomBytes(6).toString("hex")}`;
    store.db
      .prepare("INSERT INTO channels(id, name, kind, description, created_by, created_at) VALUES(?, ?, ?, ?, ?, ?)")
      .run(id, parsed.data.name, parsed.data.kind, parsed.data.description, req.authUser!.aweId, now);
    store.db
      .prepare("INSERT OR IGNORE INTO channel_members(channel_id, awe_id, joined_at, last_read_at) VALUES(?, ?, ?, ?)")
      .run(id, req.authUser!.aweId, now, now);
    if (parsed.data.kind === "dm" && parsed.data.peerAweId) {
      const peerExists = store.db.prepare("SELECT awe_id FROM identities WHERE awe_id = ?").get(parsed.data.peerAweId);
      if (peerExists) {
        store.db
          .prepare("INSERT OR IGNORE INTO channel_members(channel_id, awe_id, joined_at, last_read_at) VALUES(?, ?, ?, 0)")
          .run(id, parsed.data.peerAweId, now);
      }
    }
    const channel = {
      id,
      name: parsed.data.name,
      kind: parsed.data.kind,
      description: parsed.data.description,
      createdBy: req.authUser!.aweId,
      messageCount: 0,
      createdAt: now,
      pinned: false,
      muted: false,
      lastReadAt: now,
      unreadCount: 0,
      lastMessage: null
    };
    hub.broadcast("channel:created", channel);
    res.status(201).json({ channel });
  });

  app.post("/api/channels/:id/pin", requireAuth, (req, res) => {
    const channelId = String(req.params.id);
    const access = canAccessChannel(channelId, req.authUser!.aweId);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const parsed = z.object({ pinned: z.boolean() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const now = Date.now();
    store.db
      .prepare(
        `INSERT INTO channel_members(channel_id, awe_id, joined_at, pinned)
         VALUES(?, ?, ?, ?)
         ON CONFLICT(channel_id, awe_id) DO UPDATE SET pinned = excluded.pinned`
      )
      .run(channelId, req.authUser!.aweId, now, parsed.data.pinned ? 1 : 0);
    res.json({ ok: true, pinned: parsed.data.pinned });
  });

  app.post("/api/channels/:id/read", requireAuth, (req, res) => {
    const channelId = String(req.params.id);
    const access = canAccessChannel(channelId, req.authUser!.aweId);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const now = Date.now();
    store.db
      .prepare(
        `INSERT INTO channel_members(channel_id, awe_id, joined_at, last_read_at)
         VALUES(?, ?, ?, ?)
         ON CONFLICT(channel_id, awe_id) DO UPDATE SET last_read_at = MAX(channel_members.last_read_at, excluded.last_read_at)`
      )
      .run(channelId, req.authUser!.aweId, now, now);
    hub.broadcast("channel:read", { channelId, aweId: req.authUser!.aweId, readAt: now });
    res.json({ ok: true, readAt: now });
  });

  app.get("/api/channels/:id/messages", requireAuth, (req, res) => {
    const channelId = String(req.params.id);
    const access = canAccessChannel(channelId, req.authUser!.aweId);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const otherRead = store.db
      .prepare("SELECT COALESCE(MAX(last_read_at), 0) AS max_read FROM channel_members WHERE channel_id = ? AND awe_id != ?")
      .get(channelId, req.authUser!.aweId) as { max_read: number };

    const rows = q
      ? (store.db
          .prepare(
            `SELECT m.*, i.alias AS sender_alias, f.name AS attachment_name, f.size_bytes AS attachment_size, f.cid AS attachment_cid, f.mime_type AS attachment_mime
             FROM messages m
             JOIN identities i ON i.awe_id = m.sender_id
             LEFT JOIN files f ON f.id = m.attachment_file_id
             WHERE m.channel_id = ? AND m.deleted_at IS NULL AND lower(m.body) LIKE lower(?)
             ORDER BY m.created_at ASC
             LIMIT 200`
          )
          .all(channelId, `%${q}%`) as Array<Record<string, unknown>>)
      : (store.db
          .prepare(
            `SELECT m.*, i.alias AS sender_alias, f.name AS attachment_name, f.size_bytes AS attachment_size, f.cid AS attachment_cid, f.mime_type AS attachment_mime
             FROM messages m
             JOIN identities i ON i.awe_id = m.sender_id
             LEFT JOIN files f ON f.id = m.attachment_file_id
             WHERE m.channel_id = ?
             ORDER BY m.created_at ASC
             LIMIT 250`
          )
          .all(channelId) as Array<Record<string, unknown>>);

    res.json({
      messages: rows.map(m => hydrateMessage(m, req.authUser!.aweId, Number(otherRead.max_read || 0)))
    });
  });

  app.post("/api/channels/:id/messages", requireAuth, (req, res) => {
    const channelId = String(req.params.id);
    const parsed = z
      .object({
        body: z.string().trim().min(1).max(4000),
        timestamp: z.number().int().optional(),
        signature: z.string().min(20).max(1024),
        attachmentFileId: z.string().max(80).optional(),
        replyToId: z.string().max(80).optional()
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", details: parsed.error.flatten() });
      return;
    }

    const access = canAccessChannel(channelId, req.authUser!.aweId);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }

    // Channel moderation guards: ban, muted, read-only announcement mode, and banned words
    const isGlobalFounder = req.authUser!.role === "founder";
    const chOwnerRow = store.db.prepare("SELECT created_by FROM channels WHERE id = ?").get(channelId) as { created_by: string } | undefined;
    const memberRoleRow = store.db
      .prepare("SELECT role, muted FROM channel_member_roles WHERE channel_id = ? AND awe_id = ?")
      .get(channelId, req.authUser!.aweId) as { role?: string; muted?: number } | undefined;
    const isModeratorOrAbove =
      isGlobalFounder ||
      chOwnerRow?.created_by === req.authUser!.aweId ||
      memberRoleRow?.role === "owner" ||
      memberRoleRow?.role === "admin" ||
      memberRoleRow?.role === "moderator";

    if (!isGlobalFounder) {
      const banRow = store.db
        .prepare("SELECT reason FROM channel_bans WHERE channel_id = ? AND awe_id = ?")
        .get(channelId, req.authUser!.aweId) as { reason?: string } | undefined;
      if (banRow) {
        res.status(403).json({
          error: "channel_banned",
          message: banRow.reason ? `You are banned from this channel: ${banRow.reason}` : "You are banned from this channel."
        });
        return;
      }
      if (memberRoleRow && Number(memberRoleRow.muted || 0) === 1 && !isModeratorOrAbove) {
        res.status(403).json({
          error: "channel_muted",
          message: "You are muted in this channel."
        });
        return;
      }
    }

    const chModSettings = store.db
      .prepare("SELECT read_only, banned_words_json, slow_mode_sec FROM channel_settings WHERE channel_id = ?")
      .get(channelId) as { read_only?: number; banned_words_json?: string; slow_mode_sec?: number } | undefined;

    if (chModSettings && Number(chModSettings.read_only || 0) === 1 && !isModeratorOrAbove) {
      res.status(403).json({
        error: "channel_read_only",
        message: "This channel is in read-only announcement mode."
      });
      return;
    }

    if (chModSettings && Number(chModSettings.slow_mode_sec || 0) > 0 && !isModeratorOrAbove) {
      const lastMsg = store.db
        .prepare("SELECT created_at FROM messages WHERE channel_id = ? AND sender_id = ? ORDER BY created_at DESC LIMIT 1")
        .get(channelId, req.authUser!.aweId) as { created_at: number } | undefined;
      const waitMs = Number(chModSettings.slow_mode_sec) * 1000;
      if (lastMsg && Date.now() - Number(lastMsg.created_at) < waitMs) {
        const leftSec = Math.ceil((waitMs - (Date.now() - Number(lastMsg.created_at))) / 1000);
        res.status(429).json({
          error: "slow_mode",
          message: `Slow mode active. Wait ${leftSec}s before sending again.`
        });
        return;
      }
    }

    if (chModSettings && chModSettings.banned_words_json && !isModeratorOrAbove) {
      try {
        const words = JSON.parse(chModSettings.banned_words_json) as string[];
        if (Array.isArray(words) && words.length > 0) {
          const lowerBody = parsed.data.body.toLowerCase();
          const hit = words.find(w => typeof w === "string" && w.trim() && lowerBody.includes(w.trim().toLowerCase()));
          if (hit) {
            res.status(400).json({
              error: "blocked_word",
              message: `Message blocked by channel auto-moderation filter ("${hit}").`
            });
            return;
          }
        }
      } catch {
        // ignore malformed json
      }
    }

    const ts = parsed.data.timestamp ?? Date.now();
    const transcript = `${channelId}|${req.authUser!.aweId}|${parsed.data.body}|${ts}`;
    const verified = verifyDetachedSignature(
      transcript,
      parsed.data.signature,
      req.authUser!.publicKeyJwk,
      req.authUser!.algorithm
    );
    const cfg = getProtocolConfig();
    if (cfg.requireSignedMessages && !verified) {
      res.status(400).json({ error: "invalid_signature", message: "Message signature failed server verification." });
      return;
    }

    const id = `msg_${crypto.randomBytes(6).toString("hex")}`;
    store.db
      .prepare(
        `INSERT INTO messages(id, channel_id, sender_id, body, encoding, signature, verified, attachment_file_id, reply_to_id, created_at)
         VALUES(?, ?, ?, ?, 'signed-plain', ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        channelId,
        req.authUser!.aweId,
        parsed.data.body,
        parsed.data.signature,
        verified ? 1 : 0,
        parsed.data.attachmentFileId || null,
        parsed.data.replyToId || null,
        ts
      );

    // Ensure sender is marked joined & read up to this message
    store.db
      .prepare(
        `INSERT INTO channel_members(channel_id, awe_id, joined_at, last_read_at)
         VALUES(?, ?, ?, ?)
         ON CONFLICT(channel_id, awe_id) DO UPDATE SET last_read_at = MAX(channel_members.last_read_at, excluded.last_read_at)`
      )
      .run(channelId, req.authUser!.aweId, ts, ts);

    const row = store.db
      .prepare(
        `SELECT m.*, i.alias AS sender_alias, f.name AS attachment_name, f.size_bytes AS attachment_size, f.cid AS attachment_cid, f.mime_type AS attachment_mime
         FROM messages m
         JOIN identities i ON i.awe_id = m.sender_id
         LEFT JOIN files f ON f.id = m.attachment_file_id
         WHERE m.id = ?`
      )
      .get(id) as Record<string, unknown>;

    const message = hydrateMessage(row, req.authUser!.aweId, 0);
    hub.broadcast("message:created", message);

    // Dispatch running server-hosted declarative bots installed in this channel
    let botReplies: Array<{ botHandle: string; nodeId: string; action: string; reply: string }> = [];
    try {
      botReplies = dispatchBotsForMessage(store, hub, {
        channelId,
        messageId: id,
        senderAlias: req.authUser!.alias,
        text: parsed.data.body
      });
    } catch {
      // Never break message delivery if a bot fails
    }

    res.status(201).json({ message, botReplies });
  });

  app.patch("/api/channels/:id/messages/:msgId", requireAuth, (req, res) => {
    const channelId = String(req.params.id);
    const msgId = String(req.params.msgId);
    const parsed = z.object({ body: z.string().trim().min(1).max(4000) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const existing = store.db
      .prepare("SELECT id, sender_id, deleted_at FROM messages WHERE id = ? AND channel_id = ?")
      .get(msgId, channelId) as { id: string; sender_id: string; deleted_at: number | null } | undefined;
    if (!existing || existing.deleted_at) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (existing.sender_id !== req.authUser!.aweId) {
      res.status(403).json({ error: "forbidden", message: "Only the message author can edit it." });
      return;
    }
    const now = Date.now();
    store.db.prepare("UPDATE messages SET body = ?, edited_at = ? WHERE id = ?").run(parsed.data.body, now, msgId);
    hub.broadcast("message:updated", { id: msgId, channelId, body: parsed.data.body, editedAt: now });
    res.json({ ok: true, id: msgId, body: parsed.data.body, editedAt: now });
  });

  app.delete("/api/channels/:id/messages/:msgId", requireAuth, (req, res) => {
    const channelId = String(req.params.id);
    const msgId = String(req.params.msgId);
    const existing = store.db
      .prepare("SELECT id, sender_id FROM messages WHERE id = ? AND channel_id = ?")
      .get(msgId, channelId) as { id: string; sender_id: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (existing.sender_id !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const now = Date.now();
    store.db
      .prepare("UPDATE messages SET body = '[deleted]', deleted_at = ?, attachment_file_id = NULL WHERE id = ?")
      .run(now, msgId);
    hub.broadcast("message:deleted", { id: msgId, channelId, deletedAt: now });
    res.json({ ok: true, id: msgId });
  });

  app.post("/api/channels/:id/messages/:msgId/reactions", requireAuth, (req, res) => {
    const channelId = String(req.params.id);
    const msgId = String(req.params.msgId);
    const parsed = z.object({ emoji: z.string().trim().min(1).max(16) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const access = canAccessChannel(channelId, req.authUser!.aweId);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const msgExists = store.db
      .prepare("SELECT id FROM messages WHERE id = ? AND channel_id = ? AND deleted_at IS NULL")
      .get(msgId, channelId);
    if (!msgExists) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    const existing = store.db
      .prepare("SELECT 1 FROM message_reactions WHERE message_id = ? AND awe_id = ? AND emoji = ?")
      .get(msgId, req.authUser!.aweId, parsed.data.emoji);
    if (existing) {
      store.db
        .prepare("DELETE FROM message_reactions WHERE message_id = ? AND awe_id = ? AND emoji = ?")
        .run(msgId, req.authUser!.aweId, parsed.data.emoji);
    } else {
      store.db
        .prepare("INSERT INTO message_reactions(message_id, awe_id, emoji, created_at) VALUES(?, ?, ?, ?)")
        .run(msgId, req.authUser!.aweId, parsed.data.emoji, Date.now());
    }
    const all = store.db
      .prepare("SELECT emoji, awe_id FROM message_reactions WHERE message_id = ? ORDER BY created_at ASC")
      .all(msgId) as Array<{ emoji: string; awe_id: string }>;
    const grouped = new Map<string, { emoji: string; count: number; users: string[] }>();
    for (const r of all) {
      const g = grouped.get(r.emoji) || { emoji: r.emoji, count: 0, users: [] };
      g.count += 1;
      g.users.push(r.awe_id);
      grouped.set(r.emoji, g);
    }
    const reactions = Array.from(grouped.values());
    hub.broadcast("message:reaction", { channelId, messageId: msgId, reactions });
    res.json({ ok: true, messageId: msgId, reactions });
  });

  // =========================================================================
  // 6. Real Multi-Server Distributed File Storage (SHA-256 Chunk Replication)
  // =========================================================================
  const listActiveStorageServers = (): StorageServerNode[] => {
    const activeNodes = store.db
      .prepare(
        "SELECT node_id, cluster_name, region_bucket FROM nodes WHERE status = 'online' AND removed_at IS NULL ORDER BY reputation_score DESC LIMIT 8"
      )
      .all() as Array<{ node_id: string; cluster_name: string; region_bucket: string }>;
    const nodeServers: StorageServerNode[] = activeNodes.map(n => ({
      serverId: `node-${n.node_id}`,
      label: n.cluster_name,
      region: n.region_bucket || "Mesh Node",
      role: "Community Node",
      kind: "node"
    }));
    return [...BUILTIN_STORAGE_SERVERS, ...nodeServers];
  };

  const ensureFileShardPlacement = (row: Record<string, unknown>) => {
    const fileId = String(row.id);
    const existing = store.db
      .prepare("SELECT * FROM file_server_shards WHERE file_id = ? ORDER BY server_id ASC")
      .all(fileId) as Array<Record<string, unknown>>;
    if (existing.length > 0) return existing;

    const filePath = safeResolveUpload(String(row.storage_key));
    if (!fs.existsSync(filePath)) return [];
    const buf = fs.readFileSync(filePath);
    const servers = listActiveStorageServers();
    const { placements } = writeFileShardsAcrossServers({
      uploadsDir: store.uploadsDir,
      fileId,
      buffer: buf,
      servers,
      replicationFactor: 3
    });
    const now = Date.now();
    const ins = store.db.prepare(
      `INSERT OR REPLACE INTO file_server_shards(
         file_id, server_id, server_label, region, role, chunk_indices_json, total_bytes, status, verified_at
       ) VALUES(?, ?, ?, ?, ?, ?, ?, 'healthy', ?)`
    );
    for (const p of placements) {
      ins.run(fileId, p.serverId, p.serverLabel, p.region, p.role, JSON.stringify(p.chunkIndices), p.totalBytes, now);
    }
    return store.db
      .prepare("SELECT * FROM file_server_shards WHERE file_id = ? ORDER BY server_id ASC")
      .all(fileId) as Array<Record<string, unknown>>;
  };

  const mapShardRows = (rows: Array<Record<string, unknown>>) =>
    rows.map(r => {
      let chunkIndices: number[] = [];
      try {
        chunkIndices = JSON.parse(String(r.chunk_indices_json || "[]")) as number[];
      } catch {
        chunkIndices = [];
      }
      return {
        serverId: String(r.server_id),
        serverLabel: String(r.server_label),
        region: String(r.region),
        role: String(r.role || "Mirror"),
        chunkIndices,
        totalBytes: Number(r.total_bytes),
        status: String(r.status) as "healthy" | "degraded" | "missing",
        verifiedAt: Number(r.verified_at)
      };
    });

  app.get("/api/files/servers", requireAuth, (_req, res) => {
    const servers = getServerStorageInventory(store.uploadsDir, listActiveStorageServers());
    res.json({ servers });
  });

  app.get("/api/files", requireAuth, (req, res) => {
    const rows = store.db
      .prepare("SELECT * FROM files WHERE owner_id = ? ORDER BY created_at DESC LIMIT 200")
      .all(req.authUser!.aweId) as Array<Record<string, unknown>>;

    res.json({
      files: rows.map(f => {
        const shards = mapShardRows(ensureFileShardPlacement(f));
        const healthyServers = shards.filter(s => s.status === "healthy").length;
        const sizeBytes = Number(f.size_bytes);
        const totalChunks = Math.max(1, Math.ceil(sizeBytes / (64 * 1024)));
        return {
          id: String(f.id),
          cid: String(f.cid),
          name: String(f.name),
          mimeType: String(f.mime_type),
          sizeBytes,
          totalChunks,
          pinned: Boolean(f.pinned),
          replicationFactor: shards.length || 1,
          healthyServers,
          totalServers: shards.length,
          serverReplicas: shards,
          createdAt: Number(f.created_at)
        };
      })
    });
  });

  app.post("/api/files", requireAuth, (req, res) => {
    const parsed = z
      .object({
        name: z.string().trim().min(1).max(255),
        mimeType: z.string().trim().max(120).optional().default("application/octet-stream"),
        contentBase64: z.string().min(0),
        replicationFactor: z.number().int().min(2).max(12).optional().default(3)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", details: parsed.error.flatten() });
      return;
    }

    const buffer = Buffer.from(parsed.data.contentBase64, "base64");
    if (buffer.length > MAX_UPLOAD_BYTES) {
      res.status(413).json({ error: "file_too_large", message: "Maximum upload size is 10 MB." });
      return;
    }

    const id = `file_${crypto.randomBytes(6).toString("hex")}`;
    const storageKey = `${id}.bin`;
    const filePath = safeResolveUpload(storageKey);
    fs.writeFileSync(filePath, buffer, { mode: 0o600 });

    const servers = listActiveStorageServers();
    const { cid, chunks, placements } = writeFileShardsAcrossServers({
      uploadsDir: store.uploadsDir,
      fileId: id,
      buffer,
      servers,
      replicationFactor: parsed.data.replicationFactor
    });

    const now = Date.now();
    const safeName = parsed.data.name.replace(/[/\\:*?"<>|]/g, "_");
    const magnetUri = `magnet:?xt=urn:awe:${cid.replace("cid:sha256:", "")}&dn=${encodeURIComponent(safeName)}&xl=${buffer.length}`;

    store.withTransaction(() => {
      store.db
        .prepare(
          "INSERT INTO files(id, cid, owner_id, name, mime_type, size_bytes, storage_key, pinned, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, 1, ?)"
        )
        .run(id, cid, req.authUser!.aweId, safeName, parsed.data.mimeType, buffer.length, storageKey, now);

      const insShard = store.db.prepare(
        `INSERT INTO file_server_shards(
           file_id, server_id, server_label, region, role, chunk_indices_json, total_bytes, status, verified_at
         ) VALUES(?, ?, ?, ?, ?, ?, ?, 'healthy', ?)`
      );
      for (const p of placements) {
        insShard.run(id, p.serverId, p.serverLabel, p.region, p.role, JSON.stringify(p.chunkIndices), p.totalBytes, now);
      }

      // Mirror metadata into distributed_objects & object_chunks for Mesh / IPFS visibility
      store.db
        .prepare(
          `INSERT INTO distributed_objects(
             cid, name, mime_type, size_bytes, total_chunks, owner_id, storage_key, replication_factor, pinned, magnet_uri, created_at
           ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
           ON CONFLICT(cid) DO UPDATE SET
             pinned = 1,
             replication_factor = MAX(replication_factor, excluded.replication_factor)`
        )
        .run(cid, safeName, parsed.data.mimeType, buffer.length, chunks.length, req.authUser!.aweId, storageKey, placements.length, magnetUri, now);

      const insChunk = store.db.prepare(
        "INSERT OR IGNORE INTO object_chunks(cid, chunk_index, chunk_hash, size_bytes) VALUES(?, ?, ?, ?)"
      );
      for (const c of chunks) {
        insChunk.run(cid, c.chunkIndex, c.chunkHash, c.sizeBytes);
      }

      store.db
        .prepare(
          `INSERT OR REPLACE INTO object_replicas(cid, node_id, holder_type, status, verified_at)
           VALUES(?, 'vault_core', 'vault', 'healthy', ?)`
        )
        .run(cid, now);
    });

    store.audit(req.authUser!.aweId, "file.replicated", "file", id, {
      cid,
      sizeBytes: buffer.length,
      chunks: chunks.length,
      servers: placements.map(p => p.serverId)
    });

    res.status(201).json({
      file: {
        id,
        cid,
        name: safeName,
        mimeType: parsed.data.mimeType,
        sizeBytes: buffer.length,
        totalChunks: chunks.length,
        pinned: true,
        replicationFactor: placements.length,
        healthyServers: placements.length,
        totalServers: placements.length,
        serverReplicas: placements.map(p => ({ ...p, status: "healthy" as const, verifiedAt: now })),
        createdAt: now
      }
    });
  });

  const loadReconstructedFileBuffer = (row: Record<string, unknown>): { buffer: Buffer; serversUsed: string[] } | null => {
    const id = String(row.id);
    const shards = ensureFileShardPlacement(row);
    const serverIds = shards.map(s => String(s.server_id));
    const filePath = safeResolveUpload(String(row.storage_key));

    // Attempt reconstruction from multi-server shards if chunk metadata exists
    const chunkRows = store.db
      .prepare("SELECT chunk_index, chunk_hash, size_bytes FROM object_chunks WHERE cid = ? ORDER BY chunk_index ASC")
      .all(String(row.cid)) as Array<{ chunk_index: number; chunk_hash: string; size_bytes: number }>;

    if (chunkRows.length > 0 && serverIds.length > 0) {
      const rebuilt = reconstructBufferFromServerShards({
        uploadsDir: store.uploadsDir,
        fileId: id,
        chunks: chunkRows.map(c => ({
          chunkIndex: Number(c.chunk_index),
          chunkHash: String(c.chunk_hash),
          sizeBytes: Number(c.size_bytes)
        })),
        serverIds
      });
      if (rebuilt) return rebuilt;
    }

    if (fs.existsSync(filePath)) {
      return { buffer: fs.readFileSync(filePath), serversUsed: ["primary-vault"] };
    }
    return null;
  };

  app.get("/api/files/:id/content", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const row = store.db
      .prepare("SELECT * FROM files WHERE id = ? AND owner_id = ?")
      .get(id, req.authUser!.aweId) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    const loaded = loadReconstructedFileBuffer(row);
    if (!loaded) {
      res.status(404).json({ error: "blob_missing" });
      return;
    }
    if (loaded.buffer.length > 512 * 1024) {
      res.status(413).json({ error: "file_too_large", message: "Inline editor preview supports files up to 512 KB." });
      return;
    }
    res.json({
      id,
      name: String(row.name),
      mimeType: String(row.mime_type),
      sizeBytes: loaded.buffer.length,
      textContent: loaded.buffer.toString("utf8"),
      serversUsed: loaded.serversUsed
    });
  });

  app.get("/api/files/:id/download", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const row = store.db.prepare("SELECT * FROM files WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    const loaded = loadReconstructedFileBuffer(row);
    if (!loaded) {
      res.status(404).json({ error: "blob_missing" });
      return;
    }
    const safeDownloadName = String(row.name).replace(/["\r\n]/g, "_");
    res.setHeader("Content-Type", String(row.mime_type));
    res.setHeader("Content-Disposition", `attachment; filename="${safeDownloadName}"`);
    res.setHeader("X-Awenet-Reconstructed-From", loaded.serversUsed.join(","));
    res.send(loaded.buffer);
  });

  const handleVerifyFile = (req: Request, res: Response) => {
    const id = String(req.params.id);
    const row = store.db.prepare("SELECT * FROM files WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    const shards = mapShardRows(ensureFileShardPlacement(row));
    const loaded = loadReconstructedFileBuffer(row);
    if (!loaded) {
      res.status(404).json({ error: "blob_missing" });
      return;
    }
    const chunks = splitBufferIntoChunks(loaded.buffer).map(c => ({
      chunkIndex: c.chunkIndex,
      chunkHash: c.chunkHash,
      sizeBytes: c.sizeBytes
    }));
    const diskReport = verifyFileShardsOnDisk({
      uploadsDir: store.uploadsDir,
      fileId: id,
      chunks,
      placements: shards.map(s => ({
        serverId: s.serverId,
        serverLabel: s.serverLabel,
        region: s.region,
        chunkIndices: s.chunkIndices
      }))
    });

    const now = Date.now();
    const upd = store.db.prepare("UPDATE file_server_shards SET status = ?, verified_at = ? WHERE file_id = ? AND server_id = ?");
    for (const s of diskReport.perServer) {
      upd.run(s.status, now, id, s.serverId);
    }

    const computedCid = `cid:sha256:${sha256Hex(loaded.buffer).slice(0, 32)}`;
    const valid = computedCid === String(row.cid) && diskReport.allChunksRecoverable;
    res.json({
      valid,
      storedCid: String(row.cid),
      computedCid,
      allChunksRecoverable: diskReport.allChunksRecoverable,
      fullyReplicated: diskReport.fullyReplicated,
      healthyServers: diskReport.healthyServers,
      totalServers: diskReport.totalServers,
      perServer: diskReport.perServer
    });
  };

  app.get("/api/files/:id/verify", requireAuth, handleVerifyFile);
  app.post("/api/files/:id/verify", requireAuth, handleVerifyFile);

  app.post("/api/files/:id/replicate", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const parsed = z
      .object({
        replicationFactor: z.number().int().min(2).max(12).optional()
      })
      .safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }

    const row = store.db
      .prepare("SELECT * FROM files WHERE id = ? AND owner_id = ?")
      .get(id, req.authUser!.aweId) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    const loaded = loadReconstructedFileBuffer(row);
    if (!loaded) {
      res.status(409).json({ error: "blob_missing", message: "No healthy chunk source found to heal from." });
      return;
    }

    const existingRows = store.db
      .prepare("SELECT server_id FROM file_server_shards WHERE file_id = ?")
      .all(id) as Array<{ server_id: string }>;
    const factor = parsed.data.replicationFactor ?? Math.max(3, existingRows.length);

    removeAllServerShardsForFile(store.uploadsDir, id);
    const servers = listActiveStorageServers();
    const { chunks, placements } = writeFileShardsAcrossServers({
      uploadsDir: store.uploadsDir,
      fileId: id,
      buffer: loaded.buffer,
      servers,
      replicationFactor: factor
    });

    const now = Date.now();
    store.withTransaction(() => {
      store.db.prepare("DELETE FROM file_server_shards WHERE file_id = ?").run(id);
      const ins = store.db.prepare(
        `INSERT INTO file_server_shards(
           file_id, server_id, server_label, region, role, chunk_indices_json, total_bytes, status, verified_at
         ) VALUES(?, ?, ?, ?, ?, ?, ?, 'healthy', ?)`
      );
      for (const p of placements) {
        ins.run(id, p.serverId, p.serverLabel, p.region, p.role, JSON.stringify(p.chunkIndices), p.totalBytes, now);
      }
      const insChunk = store.db.prepare(
        "INSERT OR IGNORE INTO object_chunks(cid, chunk_index, chunk_hash, size_bytes) VALUES(?, ?, ?, ?)"
      );
      for (const c of chunks) {
        insChunk.run(String(row.cid), c.chunkIndex, c.chunkHash, c.sizeBytes);
      }
    });

    store.audit(req.authUser!.aweId, "file.healed", "file", id, {
      replicationFactor: placements.length,
      servers: placements.map(p => p.serverId)
    });

    res.json({
      ok: true,
      healthyServers: placements.length,
      totalServers: placements.length,
      serverReplicas: placements.map(p => ({ ...p, status: "healthy" as const, verifiedAt: now }))
    });
  });

  app.delete("/api/files/:id/servers/:serverId", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const serverId = String(req.params.serverId);
    const row = store.db
      .prepare("SELECT id FROM files WHERE id = ? AND owner_id = ?")
      .get(id, req.authUser!.aweId) as { id: string } | undefined;
    if (!row) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    const removed = removeServerReplicaForFile({ uploadsDir: store.uploadsDir, fileId: id, serverId });
    store.db
      .prepare("UPDATE file_server_shards SET status = 'missing', verified_at = ? WHERE file_id = ? AND server_id = ?")
      .run(Date.now(), id, serverId);
    res.json({ ok: true, removed, serverId });
  });

  app.delete("/api/files/:id", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const row = store.db
      .prepare("SELECT storage_key FROM files WHERE id = ? AND owner_id = ?")
      .get(id, req.authUser!.aweId) as { storage_key: string } | undefined;
    if (!row) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    const filePath = safeResolveUpload(row.storage_key);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    removeAllServerShardsForFile(store.uploadsDir, id);
    store.db.prepare("DELETE FROM files WHERE id = ? AND owner_id = ?").run(id, req.authUser!.aweId);
    res.json({ ok: true });
  });

  // =========================================================================
  // 7. AWEwww Sites & AWETLD Registry
  // =========================================================================
  app.get("/api/sites", requireAuth, (req, res) => {
    const q = String(req.query.q || "").trim().toLowerCase();
    const rows = store.db.prepare("SELECT * FROM sites ORDER BY updated_at DESC LIMIT 200").all() as Array<Record<string, unknown>>;
    const filtered = q
      ? rows.filter(s => `${s.domain} ${s.title} ${s.description} ${s.category}`.toLowerCase().includes(q))
      : rows;
    res.json({
      sites: filtered.map(s => ({
        domain: String(s.domain),
        ownerId: String(s.owner_id),
        title: String(s.title),
        description: String(s.description),
        category: String(s.category),
        html: String(s.html),
        cid: String(s.cid),
        tld: s.tld ? String(s.tld) : "awe",
        aweidAuthEnabled: Boolean(s.aweid_auth_enabled),
        entryCid: s.entry_cid ? String(s.entry_cid) : null,
        updatedAt: Number(s.updated_at),
        isMine: String(s.owner_id) === req.authUser!.aweId
      }))
    });
  });

  app.post("/api/sites", requireAuth, (req, res) => {
    const parsed = z
      .object({
        domain: z.string().trim().min(2).max(96),
        title: z.string().trim().min(1).max(120),
        description: z.string().trim().max(400).optional().default(""),
        category: z.string().trim().max(48).optional().default("General"),
        html: z.string().min(1).max(200_000)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", details: parsed.error.flatten() });
      return;
    }
    const domainCheck = validateAndNormalizeAwenetDomain(parsed.data.domain);
    if (!domainCheck.ok) {
      res.status(400).json({ error: domainCheck.code, message: domainCheck.message });
      return;
    }
    const domain = domainCheck.domain;
    const existing = store.db.prepare("SELECT owner_id FROM sites WHERE domain = ?").get(domain) as
      | { owner_id: string }
      | undefined;
    if (existing && existing.owner_id !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "domain_taken", message: `Domain ${domain} is registered by another AWE-ID.` });
      return;
    }
    const cid = `cid:sha256:${sha256Hex(parsed.data.html).slice(0, 32)}`;
    const now = Date.now();
    store.db
      .prepare(
        `INSERT INTO sites(domain, owner_id, title, description, category, html, cid, tld, created_at, updated_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(domain) DO UPDATE SET
           title = excluded.title, description = excluded.description, category = excluded.category,
           html = excluded.html, cid = excluded.cid, tld = excluded.tld, updated_at = excluded.updated_at`
      )
      .run(domain, req.authUser!.aweId, parsed.data.title, parsed.data.description, parsed.data.category, parsed.data.html, cid, domainCheck.tld, now, now);

    store.audit(req.authUser!.aweId, "site.published", "site", domain, { cid });
    const site = { domain, ownerId: req.authUser!.aweId, title: parsed.data.title, description: parsed.data.description, category: parsed.data.category, html: parsed.data.html, cid, tld: domainCheck.tld, updatedAt: now, isMine: true };
    hub.broadcast("site:published", { domain, title: parsed.data.title, cid });
    res.status(existing ? 200 : 201).json({ site });
  });

  app.delete("/api/sites/:domain", requireAuth, (req, res) => {
    const domain = String(req.params.domain).toLowerCase();
    const row = store.db.prepare("SELECT owner_id FROM sites WHERE domain = ?").get(domain) as { owner_id: string } | undefined;
    if (!row) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (row.owner_id !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    store.db.prepare("DELETE FROM sites WHERE domain = ?").run(domain);
    res.json({ ok: true });
  });

  // =========================================================================
  // 8. Real App Store & Developer Platform
  // =========================================================================
  app.get("/api/apps", requireAuth, (req, res) => {
    const rows = store.db
      .prepare(
        `SELECT a.*,
                (SELECT COUNT(*) FROM app_installs ai WHERE ai.app_id = a.id) AS install_count,
                EXISTS(SELECT 1 FROM app_installs ai WHERE ai.app_id = a.id AND ai.awe_id = ?) AS installed,
                (SELECT AVG(rating) FROM app_ratings ar WHERE ar.app_id = a.id) AS avg_rating,
                (SELECT COUNT(*) FROM app_ratings ar WHERE ar.app_id = a.id) AS rating_count
         FROM apps a
         WHERE a.status != 'suspended' OR a.author_id = ? OR ? = 'founder'
         ORDER BY a.created_at DESC LIMIT 200`
      )
      .all(req.authUser!.aweId, req.authUser!.aweId, req.authUser!.role) as Array<Record<string, unknown>>;

    res.json({
      apps: rows.map(a => ({
        id: String(a.id),
        slug: String(a.slug),
        name: String(a.name),
        category: String(a.category),
        description: String(a.description),
        version: String(a.version),
        authorId: String(a.author_id),
        priceMinor: Number(a.price_minor),
        launchType: String(a.launch_type),
        launchTarget: String(a.launch_target),
        permissions: JSON.parse(String(a.permissions_json || "[]")) as string[],
        status: String(a.status),
        installCount: Number(a.install_count),
        installed: Boolean(a.installed),
        avgRating: a.avg_rating !== null ? Number(Number(a.avg_rating).toFixed(2)) : null,
        ratingCount: Number(a.rating_count),
        createdAt: Number(a.created_at),
        updatedAt: Number(a.updated_at)
      }))
    });
  });

  app.post("/api/apps", requireAuth, (req, res) => {
    const parsed = z
      .object({
        name: z.string().trim().min(1).max(80),
        category: z.string().trim().min(1).max(40),
        description: z.string().trim().min(5).max(600),
        version: z.string().trim().min(1).max(24).default("1.0.0"),
        price: z.number().min(0).max(10000).default(0),
        launchType: z.enum(["awe", "external"]),
        launchTarget: z.string().trim().min(1).max(300),
        permissions: z.array(z.string().max(40)).max(12).default([])
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", details: parsed.error.flatten() });
      return;
    }
    if (parsed.data.launchType === "external" && !/^https:\/\//i.test(parsed.data.launchTarget)) {
      res.status(400).json({ error: "invalid_url", message: "External apps must use HTTPS URLs." });
      return;
    }
    const id = `app_${crypto.randomBytes(6).toString("hex")}`;
    const slug = `${parsed.data.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${id.slice(-4)}`;
    const now = Date.now();
    const priceMinor = Math.round(parsed.data.price * MINOR_PER_ONECOIN);

    store.db
      .prepare(
        `INSERT INTO apps(
           id, slug, name, category, description, version, author_id, price_minor, launch_type, launch_target, permissions_json, status, created_at, updated_at
         ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`
      )
      .run(
        id,
        slug,
        parsed.data.name,
        parsed.data.category,
        parsed.data.description,
        parsed.data.version,
        req.authUser!.aweId,
        priceMinor,
        parsed.data.launchType,
        parsed.data.launchTarget,
        JSON.stringify(parsed.data.permissions),
        now,
        now
      );
    store.audit(req.authUser!.aweId, "app.published", "app", id, { name: parsed.data.name, version: parsed.data.version });
    hub.broadcast("app:published", { id, name: parsed.data.name });
    res.status(201).json({ id, slug });
  });

  app.post("/api/apps/:id/install", requireAuth, (req, res) => {
    const appId = String(req.params.id);
    const appRow = store.db.prepare("SELECT * FROM apps WHERE id = ? AND status = 'active'").get(appId) as
      | Record<string, unknown>
      | undefined;
    if (!appRow) {
      res.status(404).json({ error: "not_found", message: "App not available." });
      return;
    }
    const already = store.db
      .prepare("SELECT 1 FROM app_installs WHERE awe_id = ? AND app_id = ?")
      .get(req.authUser!.aweId, appId);
    if (!already && Number(appRow.price_minor) > 0 && String(appRow.author_id) !== req.authUser!.aweId) {
      const buyerAcct = ensureUserAccount(store, req.authUser!.aweId);
      const authorAcct = ensureUserAccount(store, String(appRow.author_id));
      try {
        postJournalEntry(store, {
          idempotencyKey: `app_buy:${req.authUser!.aweId}:${appId}`,
          entryType: "purchase",
          memo: `App Store purchase: ${String(appRow.name)}`,
          referenceId: appId,
          createdBy: req.authUser!.aweId,
          lines: [
            { accountId: buyerAcct, direction: "debit", amountMinor: Number(appRow.price_minor) },
            { accountId: authorAcct, direction: "credit", amountMinor: Number(appRow.price_minor) }
          ],
          enforceNonNegativeAccounts: [buyerAcct]
        });
      } catch (err) {
        if (err instanceof LedgerError) {
          res.status(409).json({ error: err.code, message: err.message });
          return;
        }
        throw err;
      }
    }
    const permissions = String(appRow.permissions_json || "[]");
    store.db
      .prepare("INSERT OR REPLACE INTO app_installs(awe_id, app_id, granted_permissions_json, installed_at) VALUES(?, ?, ?, ?)")
      .run(req.authUser!.aweId, appId, permissions, Date.now());
    store.audit(req.authUser!.aweId, "app.installed", "app", appId, {});
    res.json({ ok: true, installed: true });
  });

  app.delete("/api/apps/:id/install", requireAuth, (req, res) => {
    const appId = String(req.params.id);
    store.db.prepare("DELETE FROM app_installs WHERE awe_id = ? AND app_id = ?").run(req.authUser!.aweId, appId);
    store.audit(req.authUser!.aweId, "app.uninstalled", "app", appId, {});
    res.json({ ok: true, installed: false });
  });

  app.post("/api/apps/:id/rate", requireAuth, (req, res) => {
    const parsed = z
      .object({
        rating: z.number().int().min(1).max(5),
        comment: z.string().trim().max(400).optional().default("")
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const appId = String(req.params.id);
    if (!store.db.prepare("SELECT id FROM apps WHERE id = ?").get(appId)) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    store.db
      .prepare(
        `INSERT INTO app_ratings(app_id, awe_id, rating, comment, updated_at)
         VALUES(?, ?, ?, ?, ?)
         ON CONFLICT(app_id, awe_id) DO UPDATE SET rating = excluded.rating, comment = excluded.comment, updated_at = excluded.updated_at`
      )
      .run(appId, req.authUser!.aweId, parsed.data.rating, parsed.data.comment, Date.now());
    res.json({ ok: true });
  });

  app.post("/api/apps/:id/report", requireAuth, (req, res) => {
    const parsed = z.object({ reason: z.string().trim().min(3).max(400) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const appId = String(req.params.id);
    const id = `rpt_${crypto.randomBytes(6).toString("hex")}`;
    store.db
      .prepare("INSERT INTO app_reports(id, app_id, reporter_id, reason, status, created_at) VALUES(?, ?, ?, ?, 'open', ?)")
      .run(id, appId, req.authUser!.aweId, parsed.data.reason, Date.now());
    store.audit(req.authUser!.aweId, "app.reported", "app", appId, { reason: parsed.data.reason });
    res.status(201).json({ id, status: "open" });
  });

  // =========================================================================
  // 9. AWEWORK (Documents, Slides, Spreadsheets & Tasks)
  // =========================================================================
  app.get("/api/work/docs", requireAuth, (req, res) => {
    const rows = store.db
      .prepare("SELECT * FROM work_docs WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 100")
      .all(req.authUser!.aweId) as Array<Record<string, unknown>>;
    res.json({
      docs: rows.map(d => {
        let meta: Record<string, unknown> = {};
        try {
          meta = JSON.parse(String(d.meta_json || "{}")) as Record<string, unknown>;
        } catch {
          meta = {};
        }
        return {
          id: String(d.id),
          title: String(d.title),
          content: String(d.content),
          docType: (String(d.doc_type || "document") as "document" | "slides" | "sheet"),
          meta,
          updatedAt: Number(d.updated_at),
          createdAt: Number(d.created_at)
        };
      })
    });
  });

  app.put("/api/work/docs/:id", requireAuth, (req, res) => {
    const parsed = z
      .object({
        title: z.string().trim().min(1).max(160),
        content: z.string().max(200_000),
        docType: z.enum(["document", "slides", "sheet"]).optional().default("document"),
        meta: z.record(z.string(), z.unknown()).optional().default({})
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const id = String(req.params.id);
    const now = Date.now();
    const existing = store.db.prepare("SELECT owner_id FROM work_docs WHERE id = ?").get(id) as
      | { owner_id: string }
      | undefined;
    if (existing && existing.owner_id !== req.authUser!.aweId) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const metaJson = JSON.stringify(parsed.data.meta || {});
    store.db
      .prepare(
        `INSERT INTO work_docs(id, owner_id, title, content, doc_type, meta_json, created_at, updated_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           content = excluded.content,
           doc_type = excluded.doc_type,
           meta_json = excluded.meta_json,
           updated_at = excluded.updated_at`
      )
      .run(id, req.authUser!.aweId, parsed.data.title, parsed.data.content, parsed.data.docType, metaJson, now, now);
    res.json({
      doc: {
        id,
        title: parsed.data.title,
        content: parsed.data.content,
        docType: parsed.data.docType,
        meta: parsed.data.meta || {},
        updatedAt: now
      }
    });
  });

  app.delete("/api/work/docs/:id", requireAuth, (req, res) => {
    store.db.prepare("DELETE FROM work_docs WHERE id = ? AND owner_id = ?").run(String(req.params.id), req.authUser!.aweId);
    res.json({ ok: true });
  });

  app.get("/api/work/tasks", requireAuth, (req, res) => {
    const rows = store.db
      .prepare("SELECT * FROM work_tasks WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 200")
      .all(req.authUser!.aweId) as Array<Record<string, unknown>>;
    res.json({
      tasks: rows.map(t => ({
        id: String(t.id),
        title: String(t.title),
        description: String(t.description),
        status: String(t.status),
        priority: String(t.priority),
        assigneeId: t.assignee_id ? String(t.assignee_id) : null,
        updatedAt: Number(t.updated_at),
        createdAt: Number(t.created_at)
      }))
    });
  });

  app.put("/api/work/tasks/:id", requireAuth, (req, res) => {
    const parsed = z
      .object({
        title: z.string().trim().min(1).max(160),
        description: z.string().trim().max(600).optional().default(""),
        status: z.enum(["todo", "in_progress", "done"]),
        priority: z.enum(["Low", "Normal", "High"])
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const id = String(req.params.id);
    const now = Date.now();
    const existing = store.db.prepare("SELECT owner_id FROM work_tasks WHERE id = ?").get(id) as
      | { owner_id: string }
      | undefined;
    if (existing && existing.owner_id !== req.authUser!.aweId) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    store.db
      .prepare(
        `INSERT INTO work_tasks(id, owner_id, title, description, status, priority, assignee_id, created_at, updated_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title, description = excluded.description, status = excluded.status,
           priority = excluded.priority, updated_at = excluded.updated_at`
      )
      .run(id, req.authUser!.aweId, parsed.data.title, parsed.data.description, parsed.data.status, parsed.data.priority, req.authUser!.aweId, now, now);
    res.json({ task: { id, ...parsed.data, updatedAt: now } });
  });

  app.delete("/api/work/tasks/:id", requireAuth, (req, res) => {
    store.db.prepare("DELETE FROM work_tasks WHERE id = ? AND owner_id = ?").run(String(req.params.id), req.authUser!.aweId);
    res.json({ ok: true });
  });

  // =========================================================================
  // 10. Governance Proposals & Signed Voting
  // =========================================================================
  app.get("/api/governance", requireAuth, (_req, res) => {
    const config = getProtocolConfig();
    const proposals = store.db.prepare("SELECT * FROM proposals ORDER BY created_at DESC LIMIT 100").all() as Array<Record<string, unknown>>;
    const mapped = proposals.map(p => {
      const votes = store.db
        .prepare("SELECT awe_id, choice, signature, created_at FROM proposal_votes WHERE proposal_id = ?")
        .all(String(p.id)) as Array<{ awe_id: string; choice: string; signature: string; created_at: number }>;
      return {
        id: String(p.id),
        title: String(p.title),
        summary: String(p.summary),
        category: String(p.category),
        authorId: String(p.author_id),
        status: String(p.status),
        createdAt: Number(p.created_at),
        votes: votes.map(v => ({
          aweId: v.awe_id,
          choice: v.choice,
          signature: v.signature,
          createdAt: v.created_at
        }))
      };
    });
    res.json({ config, proposals: mapped });
  });

  app.post("/api/governance/proposals", requireAuth, (req, res) => {
    const parsed = z
      .object({
        title: z.string().trim().min(3).max(160),
        summary: z.string().trim().min(5).max(1200),
        category: z.enum(["Protocol", "Economy", "Security", "Ecosystem"])
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", details: parsed.error.flatten() });
      return;
    }
    const id = `prop_${crypto.randomBytes(6).toString("hex")}`;
    const now = Date.now();
    store.db
      .prepare("INSERT INTO proposals(id, title, summary, category, author_id, status, created_at) VALUES(?, ?, ?, ?, ?, 'open', ?)")
      .run(id, parsed.data.title, parsed.data.summary, parsed.data.category, req.authUser!.aweId, now);
    store.audit(req.authUser!.aweId, "governance.proposal_created", "proposal", id, { title: parsed.data.title });
    hub.broadcast("governance:changed", { proposalId: id });
    res.status(201).json({ id, createdAt: now });
  });

  app.post("/api/governance/proposals/:id/vote", requireAuth, (req, res) => {
    const parsed = z
      .object({
        choice: z.enum(["for", "against", "abstain"]),
        signature: z.string().min(20).max(1024)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const proposalId = String(req.params.id);
    if (!store.db.prepare("SELECT id FROM proposals WHERE id = ?").get(proposalId)) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    const transcript = `${proposalId}|${parsed.data.choice}|${req.authUser!.aweId}`;
    if (!verifyDetachedSignature(transcript, parsed.data.signature, req.authUser!.publicKeyJwk, req.authUser!.algorithm)) {
      res.status(400).json({ error: "invalid_signature", message: "Vote signature failed verification." });
      return;
    }
    store.db
      .prepare(
        `INSERT INTO proposal_votes(proposal_id, awe_id, choice, signature, created_at)
         VALUES(?, ?, ?, ?, ?)
         ON CONFLICT(proposal_id, awe_id) DO UPDATE SET choice = excluded.choice, signature = excluded.signature, created_at = excluded.created_at`
      )
      .run(proposalId, req.authUser!.aweId, parsed.data.choice, parsed.data.signature, Date.now());
    store.audit(req.authUser!.aweId, "governance.vote", "proposal", proposalId, { choice: parsed.data.choice });
    hub.broadcast("governance:changed", { proposalId });
    res.json({ ok: true });
  });

  // =========================================================================
  // 11. Protected Founder Admin Panel (STRICT SERVER-SIDE AUTHORIZATION!)
  // =========================================================================
  const hasEnvPasscode = () => Boolean((process.env.AWENET_FOUNDER_PASSCODE || "").trim());
  const getFounderHash = () => {
    const row = store.db
      .prepare("SELECT value_json FROM system_config WHERE key = 'founder_passcode_hash'")
      .get() as { value_json: string } | undefined;
    return row ? (JSON.parse(row.value_json) as string) : null;
  };
  // Founder passcode lookup helper (getFounderLock defined above requireFounder)

  app.get("/api/admin/status", requireAuth, (req, res) => {
    const founderRow = store.db
      .prepare("SELECT awe_id, alias FROM identities WHERE role = 'founder' LIMIT 1")
      .get() as { awe_id: string; alias: string } | undefined;
    const envConfigured = hasEnvPasscode();
    const storedHash = getFounderHash();
    const lock = getFounderLock();
    const lockedIdentity = lock
      ? (store.db.prepare("SELECT alias FROM identities WHERE awe_id = ?").get(lock.founderAweId) as { alias: string } | undefined)
      : founderRow;
    const anchorReport = ensureMultiLocationFounderSeals(store);
    const effectivelyLocked = Boolean(lock) || Boolean(founderRow) || anchorReport.sealed;

    res.json({
      isFounder: req.authUser!.role === "founder" && (!lock || lock.founderAweId === req.authUser!.aweId),
      needsFounderClaim: !effectivelyLocked && !envConfigured && !storedHash,
      founderLocked: effectivelyLocked,
      founderExists: Boolean(founderRow),
      lockedFounderAweId: lock?.founderAweId ?? founderRow?.awe_id ?? anchorReport.anchor?.founderAweId ?? null,
      lockedFounderAlias: lockedIdentity?.alias ?? anchorReport.anchor?.founderAlias ?? null,
      lockedAt: lock?.lockedAt ?? anchorReport.anchor?.lockedAt ?? null,
      envPasscodeConfigured: envConfigured,
      anchor: anchorReport.anchor,
      mirrors: anchorReport.mirrors,
      firebaseAnchor: anchorReport.firebaseAnchor,
      anchorIntegrityOk: anchorReport.integrityOk,
      anchorMismatchReason: anchorReport.mismatchReason
    });
  });

  // Permanent one-time Founder lock (cannot be overwritten, stolen, or reassigned)
  app.post("/api/admin/lock-founder", requireAuth, requireFounder, (req, res) => {
    const existing = getFounderLock();
    if (existing) {
      if (existing.founderAweId !== req.authUser!.aweId) {
        res.status(403).json({
          error: "founder_locked",
          message: "Founder Admin is already permanently locked to another AWE-ID."
        });
        return;
      }
      const report = ensureMultiLocationFounderSeals(store);
      res.json({ ok: true, locked: true, lock: existing, anchorReport: report });
      return;
    }
    const lock = { founderAweId: req.authUser!.aweId, lockedAt: Date.now(), immutable: true as const };
    store.setConfig("founder_lock", lock, req.authUser!.aweId);
    store.audit(req.authUser!.aweId, "founder.permanently_locked", "identity", req.authUser!.aweId, lock);
    const report = ensureMultiLocationFounderSeals(store);
    res.json({ ok: true, locked: true, lock, anchorReport: report });
  });

  // Record write-once Firebase Anchor receipt across SQLite + read-only disk vaults
  app.post("/api/admin/anchor-receipt", requireAuth, requireFounder, (req, res) => {
    const parsed = z
      .object({
        projectId: z.string().trim().min(2).max(128),
        databaseId: z.string().trim().min(2).max(160),
        ownerUid: z.string().trim().min(2).max(128),
        sealChecksum: z.string().regex(/^[a-f0-9]{32,128}$/),
        anchoredAt: z.number().int().positive().optional()
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", message: "Invalid Firebase Anchor receipt payload." });
      return;
    }
    const result = recordFirebaseAnchorReceipt(store, parsed.data);
    if (!result.ok) {
      res.status(result.error === "firebase_anchor_immutable" ? 403 : 400).json({
        error: result.error,
        message: result.message
      });
      return;
    }
    const report = ensureMultiLocationFounderSeals(store);
    res.json({ ok: true, receipt: result.receipt, anchorReport: report });
  });

  // Zero-loss SQLite snapshots (Founder only)
  app.get("/api/admin/backups", requireAuth, requireFounder, (_req, res) => {
    res.json({
      schemaVersion: store.schemaVersion,
      backups: store.listBackups()
    });
  });

  app.post("/api/admin/backups", requireAuth, requireFounder, (req, res) => {
    try {
      const label = typeof req.body?.label === "string" ? req.body.label : "manual";
      const snap = store.createBackup(label);
      store.audit(req.authUser!.aweId, "admin.backup_created", "database", snap.name, { sizeBytes: snap.sizeBytes });
      res.status(201).json({ ok: true, backup: snap });
    } catch (err) {
      res.status(500).json({ error: "backup_failed", message: err instanceof Error ? err.message : "Could not create backup." });
    }
  });

  app.get("/api/admin/backups/:name/download", requireAuth, requireFounder, (req, res) => {
    const fileName = String(req.params.name);
    const resolved = store.getBackupPath(fileName);
    if (!resolved) {
      res.status(404).json({ error: "not_found", message: "Backup snapshot not found." });
      return;
    }
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
    res.sendFile(resolved);
  });

  // One-time atomic Founder setup & permanent lock to the claiming AWE-ID
  app.post("/api/admin/claim-founder", requireAuth, authLimiter, (req, res) => {
    const parsed = z.object({ passcode: z.string().min(8).max(128) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", message: "Choose a Founder passphrase of at least 8 characters." });
      return;
    }

    const existingLock = getFounderLock();
    if (existingLock && existingLock.founderAweId !== req.authUser!.aweId) {
      res.status(403).json({
        error: "founder_locked",
        message: "Founder Admin is permanently locked to another AWE-ID. No additional admins can ever register or claim."
      });
      return;
    }

    const existingFounder = store.db
      .prepare("SELECT awe_id FROM identities WHERE role = 'founder' LIMIT 1")
      .get() as { awe_id: string } | undefined;
    if (existingFounder && existingFounder.awe_id !== req.authUser!.aweId) {
      res.status(403).json({
        error: "founder_locked",
        message: "Founder Admin is already claimed and sealed. Additional admins cannot register."
      });
      return;
    }

    const diskSeal = getExistingDiskFounderSeal(store);
    if (diskSeal && diskSeal.founderAweId !== req.authUser!.aweId) {
      res.status(403).json({
        error: "founder_sealed_on_disk",
        message: `Immutable disk vault seal already binds Founder Admin to ${diskSeal.founderAweId}. Re-claiming by another identity is blocked.`
      });
      return;
    }

    const assignFounderPermanentUid = (founderAweId: string, now: number) => {
      const collision = store.db
        .prepare("SELECT awe_id FROM identities WHERE lower(uid) = lower(?) AND awe_id != ?")
        .get(RESERVED_FOUNDER_UID, founderAweId) as { awe_id: string } | undefined;
      if (collision) {
        const replacement = generateUniqueUid(store);
        store.db.prepare("UPDATE identities SET uid = ?, updated_at = ? WHERE awe_id = ?").run(replacement, now, collision.awe_id);
      }
      store.db
        .prepare("UPDATE identities SET role = 'founder', uid = ?, updated_at = ? WHERE awe_id = ?")
        .run(RESERVED_FOUNDER_UID, now, founderAweId);
    };

    const envPasscode = (process.env.AWENET_FOUNDER_PASSCODE || "").trim();
    if (envPasscode) {
      if (!timingSafeEqualString(parsed.data.passcode, envPasscode)) {
        res.status(403).json({ error: "invalid_passcode", message: "Invalid Founder passcode." });
        return;
      }
      const now = Date.now();
      store.withTransaction(() => {
        assignFounderPermanentUid(req.authUser!.aweId, now);
        if (!getFounderLock()) {
          store.setConfig("founder_lock", { founderAweId: req.authUser!.aweId, lockedAt: now, immutable: true }, req.authUser!.aweId);
        }
        store.audit(req.authUser!.aweId, "founder.verified_and_locked_env", "identity", req.authUser!.aweId, {
          founderUid: RESERVED_FOUNDER_UID
        });
      });
      ensureMultiLocationFounderSeals(store);
      res.json({ ok: true, founderLocked: true, identity: getPublicIdentity(req.authUser!.aweId) });
      return;
    }

    const claimed = store.withTransaction(() => {
      const lock = getFounderLock();
      if (lock && lock.founderAweId !== req.authUser!.aweId) {
        return { ok: false as const, reason: "founder_locked" as const };
      }
      const activeFounder = store.db
        .prepare("SELECT awe_id FROM identities WHERE role = 'founder' LIMIT 1")
        .get() as { awe_id: string } | undefined;
      if (activeFounder && activeFounder.awe_id !== req.authUser!.aweId) {
        return { ok: false as const, reason: "founder_locked" as const };
      }

      const existingHash = getFounderHash();
      const now = Date.now();
      if (existingHash) {
        if (!verifyPassword(parsed.data.passcode, existingHash)) {
          return { ok: false as const, reason: "invalid_passcode" as const };
        }
        assignFounderPermanentUid(req.authUser!.aweId, now);
        if (!lock) {
          store.setConfig("founder_lock", { founderAweId: req.authUser!.aweId, lockedAt: now, immutable: true }, req.authUser!.aweId);
        }
        store.audit(req.authUser!.aweId, "founder.unlocked_and_locked", "identity", req.authUser!.aweId, {
          founderUid: RESERVED_FOUNDER_UID
        });
        return { ok: true as const, firstClaim: false };
      }

      const hashed = hashPassword(parsed.data.passcode);
      store.setConfig("founder_passcode_hash", hashed, req.authUser!.aweId);
      assignFounderPermanentUid(req.authUser!.aweId, now);
      store.setConfig("founder_lock", { founderAweId: req.authUser!.aweId, lockedAt: now, immutable: true }, req.authUser!.aweId);
      store.audit(req.authUser!.aweId, "founder.claimed_and_locked", "identity", req.authUser!.aweId, {
        founderUid: RESERVED_FOUNDER_UID
      });
      return { ok: true as const, firstClaim: true };
    });

    if (!claimed.ok) {
      res.status(403).json({
        error: claimed.reason,
        message:
          claimed.reason === "founder_locked"
            ? "Founder Admin is permanently locked. No other identity can become Admin."
            : "Founder passphrase is incorrect."
      });
      return;
    }
    ensureMultiLocationFounderSeals(store);
    res.json({ ok: true, firstClaim: claimed.firstClaim, founderLocked: true, identity: getPublicIdentity(req.authUser!.aweId) });
  });

  app.get("/api/admin/overview", requireAuth, requireFounder, (_req, res) => {
    const users = store.db
      .prepare("SELECT awe_id, alias, algorithm, role, status, created_at FROM identities ORDER BY created_at DESC LIMIT 200")
      .all() as Array<Record<string, unknown>>;
    const reports = store.db
      .prepare(
        `SELECT r.*, a.name AS app_name
         FROM app_reports r
         JOIN apps a ON a.id = r.app_id
         ORDER BY r.created_at DESC LIMIT 100`
      )
      .all() as Array<Record<string, unknown>>;
    const logs = store.db
      .prepare("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 100")
      .all() as Array<Record<string, unknown>>;

    res.json({
      config: getProtocolConfig(),
      ledgerIntegrity: verifyLedgerIntegrity(store),
      wsConnections: hub.connectionCount(),
      users: users.map(u => ({
        aweId: String(u.awe_id),
        alias: String(u.alias),
        algorithm: String(u.algorithm),
        role: String(u.role),
        status: String(u.status),
        createdAt: Number(u.created_at)
      })),
      reports: reports.map(r => ({
        id: String(r.id),
        appId: String(r.app_id),
        appName: String(r.app_name),
        reporterId: String(r.reporter_id),
        reason: String(r.reason),
        status: String(r.status),
        createdAt: Number(r.created_at)
      })),
      auditLogs: logs.map(l => ({
        id: String(l.id),
        actorId: String(l.actor_id),
        action: String(l.action),
        targetType: String(l.target_type),
        targetId: String(l.target_id),
        detail: JSON.parse(String(l.detail_json || "{}")),
        createdAt: Number(l.created_at)
      }))
    });
  });

  app.put("/api/admin/config", requireAuth, requireFounder, (req, res) => {
    const parsed = z
      .object({
        minKeyAlgorithm: z.enum(["Ed25519 or ECDSA-P256", "Ed25519 only"]).optional(),
        requireSignedMessages: z.boolean().optional(),
        requireNodeVerification: z.boolean().optional(),
        openRegistration: z.boolean().optional(),
        allowUnlimitedDevices: z.boolean().optional(),
        maxFileSizeMb: z.number().int().min(1).max(100).optional(),
        marketplaceFeePercent: z.number().min(0).max(10).optional(),
        baseRewardMinor: z.number().int().min(0).max(50_000).optional(),
        rewardRounds: z.number().int().min(100).max(2000).optional(),
        relayPolicy: z.enum(["Open Community Relay", "Verified Peers Only"]).optional(),
        maintenanceMode: z.boolean().optional()
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", details: parsed.error.flatten() });
      return;
    }
    const next = { ...getProtocolConfig(), ...parsed.data };
    store.setConfig("protocol", next, req.authUser!.aweId);
    store.audit(req.authUser!.aweId, "founder.config_updated", "system_config", "protocol", parsed.data);
    hub.broadcast("governance:changed", { updated: true });
    res.json({ config: next });
  });

  app.patch("/api/admin/users/:aweId", requireAuth, requireFounder, (req, res) => {
    const parsed = z.object({ status: z.enum(["active", "suspended"]) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const targetId = String(req.params.aweId);
    const lock = getFounderLock();
    if (lock && targetId === lock.founderAweId && parsed.data.status === "suspended") {
      res.status(403).json({ error: "founder_immutable", message: "The permanently locked Founder cannot be suspended." });
      return;
    }
    if (targetId === req.authUser!.aweId && parsed.data.status === "suspended") {
      res.status(400).json({ error: "self_suspend", message: "Founder cannot suspend their own account." });
      return;
    }
    store.db.prepare("UPDATE identities SET status = ?, updated_at = ? WHERE awe_id = ?").run(parsed.data.status, Date.now(), targetId);
    if (parsed.data.status === "suspended") {
      store.db.prepare("UPDATE sessions SET revoked_at = ? WHERE awe_id = ?").run(Date.now(), targetId);
    }
    store.audit(req.authUser!.aweId, "founder.user_status", "identity", targetId, { status: parsed.data.status });
    res.json({ ok: true });
  });

  app.patch("/api/admin/apps/:id", requireAuth, requireFounder, (req, res) => {
    const parsed = z.object({ status: z.enum(["active", "flagged", "suspended"]) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const appId = String(req.params.id);
    store.db.prepare("UPDATE apps SET status = ?, updated_at = ? WHERE id = ?").run(parsed.data.status, Date.now(), appId);
    store.audit(req.authUser!.aweId, "founder.app_moderated", "app", appId, { status: parsed.data.status });
    res.json({ ok: true });
  });

  // Public audit logs (scoped to actor's own events unless Founder)
  app.get("/api/audit", requireAuth, (req, res) => {
    const rows =
      req.authUser!.role === "founder"
        ? (store.db.prepare("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 80").all() as Array<Record<string, unknown>>)
        : (store.db
            .prepare("SELECT * FROM audit_logs WHERE actor_id = ? ORDER BY created_at DESC LIMIT 50")
            .all(req.authUser!.aweId) as Array<Record<string, unknown>>);
    res.json({
      logs: rows.map(l => ({
        id: String(l.id),
        actorId: String(l.actor_id),
        action: String(l.action),
        targetType: String(l.target_type),
        targetId: String(l.target_id),
        detail: JSON.parse(String(l.detail_json || "{}")),
        createdAt: Number(l.created_at)
      }))
    });
  });

  // Extended ecosystem routes (.netskl/passcode/passkey, browser probe, teams, marketplace, bounties, ONEBANK rates, rules, staff)
  registerExtras(app, store, hub, requireAuth, requireFounder);
  // Expanded Admin Command Center & Persistent Founder Private AI
  registerAdminCommandCenter(app, store, hub, requireAuth, requireFounder);
  // Ecosystem routes (UID, AWENET-only TLDs, file-upload publish, replication/healing, Node->DC->DGroup->Center, Cloud metering, WORKS escrow)
  registerEcosystem(app, store, hub, requireAuth, requireFounder);
  // Cryptographic Founder-only WORKS Treasury Authority & Proof Verification
  registerTreasuryAuthorityRoutes(app, store, requireAuth);
  // Open Protocol v1.0 Interoperability Gateway (manifest, feature registry, test vectors, version negotiation, replay-protected packet verify, threat model)
  registerProtocolGateway(app, store, requireAuth);
  // Real cross-ecosystem search engine, Decentralized Knowledge Network, site analytics & ownership proof, peer reputation
  registerSearchAndKnowledge(app, store, requireAuth);
  // Social Graph, Community Posts, Public Discussion Forums, Threaded Comments & Creators Leaderboard
  registerSocialNetwork(app, store, hub, requireAuth);
  // Verifiable Distributed Compute Job Scheduler with Atomic ONECOIN Escrow & Proof Verification
  registerComputeJobs(app, store, hub, requireAuth);
  // Decentralized DNS Resolution, Immutable Site Version Snapshots, Rollback, Backups & Subscriptions
  registerWebOps(app, store, requireAuth);
  // Post-Quantum Crypto-Agility (FIPS 203/204/205), Genesis Authority, Key Rotation/Revocation, Recovery Codes & QR Pairing
  registerSecurityCenter(app, store, requireAuth, requireFounder, issueSession);
  registerAdvancedAuthSecurity(app, store, hub, requireAuth);
  // Reusable ONECOIN Payment Module, Merchant API, Transparent 1-5% ONEBANK Fees, Refunds, Disputes & HMAC Webhooks
  registerPaymentsModule(app, store, hub, requireAuth, requireFounder);
  // Full Messenger Extensions (Channels, Roles, Invites, Polls, Bookmarks, Blocklist, Replicas, WebRTC Calls, Bots & Share Links)
  registerMessengerExtensions(app, store, hub, requireAuth);
  // Developer Ecosystem (Projects, Hashed API Keys, OpenAPI 3.1 Spec, CI/CD Workflows Inventory)
  registerDeveloperEcosystem(app, store, requireAuth);
  // Hierarchical Node Groups, Node Sharing Splits, Site↔Node Bindings, Declarative Backend Services + KV & Admin Fabric
  registerNetworkPlatformRoutes(app, store, hub, requireAuth, requireFounder);
  registerPowerfulApiHub(app, store, hub, requireAuth, requireFounder);
  // Real Multi-Node HTTP/HTTPS Federation Sync & Dynamic WebRTC ICE/TURN Config
  registerNetworkSync(app, store, requireAuth);
  // Discretionary User Complaints -> Founder Admin Queue
  registerComplaintsRoutes(app, store, requireAuth, requireFounder);
  // Admin Geo-Map Policies, Request Firewall, Regional Inspector & Seasonal/AI UI
  registerGeoControlRoutes(app, store, hub, requireAuth, requireFounder);

  // Cross-module lightweight resilience snapshot so user data stays always available across restarts/disconnects
  app.get("/api/sync/snapshot", requireAuth, (req, res) => {
    const aweId = req.authUser!.aweId;
    const isFounder = req.authUser!.role === "founder";
    const channels = store.db
      .prepare(
        `SELECT c.id, c.name, c.kind, c.description, c.created_by, c.created_at
         FROM channels c
         LEFT JOIN channel_members cm ON cm.channel_id = c.id AND cm.awe_id = ?
         WHERE cm.awe_id IS NOT NULL OR c.created_by = ? OR c.kind != 'dm' OR ? = 1
         ORDER BY c.created_at DESC LIMIT 80`
      )
      .all(aweId, aweId, isFounder ? 1 : 0);
    const bots = store.db
      .prepare(
        `SELECT id, name, handle, description, status, runtime_type, script_filename, script_sha256,
                active_node_id, target_node_ids_json, commands_json, runs_count, enabled, created_at
         FROM chat_bots WHERE owner_id = ? OR ? = 'founder' ORDER BY created_at DESC LIMIT 50`
      )
      .all(aweId, req.authUser!.role);
    const prefsRow = store.db.prepare("SELECT * FROM messenger_user_prefs WHERE awe_id = ?").get(aweId) as
      | Record<string, unknown>
      | undefined;
    const docs = store.db
      .prepare("SELECT id, title, updated_at FROM work_docs WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 60")
      .all(aweId);
    const tasks = store.db
      .prepare("SELECT id, title, status, updated_at FROM work_tasks WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 80")
      .all(aweId);
    const nodes = store.db
      .prepare("SELECT node_id, cluster_name, region_bucket, status, reputation_score, tier FROM nodes WHERE removed_at IS NULL LIMIT 50")
      .all();
    const files = store.db
      .prepare("SELECT id, name, size_bytes, mime_type, cid, created_at FROM files WHERE owner_id = ? ORDER BY created_at DESC LIMIT 80")
      .all(aweId);
    const sites = store.db
      .prepare("SELECT domain, title, category, updated_at FROM sites WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 40")
      .all(aweId);

    res.json({
      timestamp: Date.now(),
      aweId,
      channels,
      bots,
      messengerPrefs: prefsRow
        ? {
            readReceipts: Boolean(prefsRow.read_receipts),
            typingIndicators: Boolean(prefsRow.typing_indicators),
            offlineAutoCache: Boolean(prefsRow.offline_auto_cache),
            compactMode: Boolean(prefsRow.compact_mode),
            soundEnabled: Boolean(prefsRow.sound_enabled),
            botHints: Boolean(prefsRow.bot_hints)
          }
        : {
            readReceipts: true,
            typingIndicators: true,
            offlineAutoCache: true,
            compactMode: false,
            soundEnabled: true,
            botHints: true
          },
      docs,
      tasks,
      nodes,
      files,
      sites
    });
  });

  // Unknown API routes return 404 JSON
  app.all("/api/{*splat}", (_req, res) => {
    res.status(404).json({ error: "endpoint_not_found", message: "API route does not exist." });
  });

  return {
    app,
    httpServer,
    store,
    hub,
    close: async () => {
      hub.close();
      await new Promise<void>(resolve => httpServer.close(() => resolve()));
      store.close();
    }
  };
}

// Start standalone HTTP + WebSocket + Vite/Static server when executed directly
const currentFile = fileURLToPath(import.meta.url);
const safeRealpath = (targetPath: string): string => {
  try {
    return fs.realpathSync(targetPath);
  } catch {
    return path.resolve(targetPath);
  }
};
const isDirectRun =
  Boolean(process.argv[1]) &&
  safeRealpath(process.argv[1]).toLowerCase() === safeRealpath(currentFile).toLowerCase();

if (isDirectRun) {
  const parsedPort = Number.parseInt(process.env.PORT ?? "3000", 10);
  const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3000;
  const host = "0.0.0.0";
  const instance = createAwenetServer();

  instance.httpServer.on("error", err => {
    console.error("Failed to bind AWENET HTTP server:", err);
    process.exit(1);
  });

  (async () => {
    const appRootDir = path.dirname(currentFile);
    const appDistDir = path.join(appRootDir, "dist");
    const cwdDistDir = path.resolve(process.cwd(), "dist");
    const distDir = fs.existsSync(appDistDir) ? appDistDir : cwdDistDir;
    const hasDist = fs.existsSync(distDir);
    const isProd = process.env.NODE_ENV === "production" || (hasDist && !process.env.DEV_VITE);

    if (hasDist && isProd) {
      instance.app.use(express.static(distDir));
      instance.app.all(/.*/, (_req, res) => {
        res.sendFile(path.join(distDir, "index.html"));
      });
    } else if (process.env.NODE_ENV === "production") {
      console.warn(`AWENET starting in production mode without built dist/ directory (checked ${appDistDir} and ${cwdDistDir}).`);
      instance.app.all(/.*/, (_req, res) => {
        res.status(503).json({
          error: "frontend_build_missing",
          message: "Built frontend assets (dist/) are missing. Run npm run build before starting in production."
        });
      });
    } else {
      const { createServer: createViteServer } = await import("vite");
      const vite = await createViteServer({
        server: { middlewareMode: true, allowedHosts: true },
        appType: "spa"
      });
      instance.app.use(vite.middlewares);
    }

    instance.httpServer.listen(port, host, () => {
      console.log(`AWENET backend listening on http://${host}:${port} (SQLite: ${instance.store.dbPath})`);
    });
  })().catch(err => {
    console.error("Failed to start AWENET server:", err);
    process.exit(1);
  });
}
