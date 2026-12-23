/**
 * AWENET Sovereign Local Account Vault (Zero-Server, Tamper-Evident, Per-AWE-ID)
 *
 * Guarantees that everything tied to a user's account and profile (AWE-ID, UID,
 * Alias, Bio, public key, fingerprint, PBKDF2 passcode verifier, WebAuthn
 * fingerprint/passkey descriptors, and role seal) stays permanently intact and
 * always usable — whether a server/node is online or completely absent.
 *
 * Security properties:
 * - Immutable identity core sealed by SHA-256 integritySeal (`aweId`, `algorithm`,
 *   `publicKeyJwk`, `fingerprint`, `role`, `createdAt`).
 * - Local passcode hashed with PBKDF2-SHA256 (150,000 rounds, 16-byte random salt)
 *   and verified with constant-time comparison.
 * - Exponential brute-force lockout (5 fails -> 30s, 8 -> 5m, 12+ -> 15m).
 * - Role can NEVER be escalated locally (Admin stays strictly untouchable).
 */

export interface LocalPasscodeRecord {
  saltHex: string;
  hashHex: string;
  iterations: number;
  updatedAt: number;
  failedAttempts: number;
  lockedUntil: number | null;
}

export interface LocalPasskeyRecord {
  id: string;
  credentialId: string;
  label: string;
  transports: string[];
  authenticatorAttachment: "platform" | "cross-platform" | "unknown";
  createdAt: number;
  lastUsedAt: number | null;
}

export interface LocalAccountRecord {
  schemaVersion: 1;
  aweId: string;
  uid: string;
  alias: string;
  bio: string;
  algorithm: "Ed25519" | "ECDSA-P256";
  publicKeyJwk: JsonWebKey;
  fingerprint: string;
  role: "member" | "founder";
  createdAt: number;
  updatedAt: number;
  netsklIssued: boolean;
  hasServerSync: boolean;
  passcode: LocalPasscodeRecord | null;
  passkeys: LocalPasskeyRecord[];
  integritySeal: string;
}

export interface LocalAccountSummary {
  aweId: string;
  uid: string;
  alias: string;
  fingerprint: string;
  hasPasscode: boolean;
  passkeyCount: number;
  updatedAt: number;
}

export const ACCOUNT_INDEX_KEY = "account_index:v1";
export const PBKDF2_ITERATIONS = 150_000;
export const MIN_PASSCODE_LENGTH = 4;
export const RESERVED_FOUNDER_UID = "ararat33";

const enc = new TextEncoder();

export function accountStorageKey(aweId: string): string {
  const safe = aweId.trim();
  if (!safe) throw new Error("Cannot scope local account without an AWE-ID.");
  return `account:v1:${safe}`;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(Math.floor(clean.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function sortJwk(jwk: JsonWebKey): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(jwk).sort()) {
    out[key] = (jwk as Record<string, unknown>)[key];
  }
  return out;
}

export function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function canonicalAccountCore(record: Pick<
  LocalAccountRecord,
  "aweId" | "algorithm" | "publicKeyJwk" | "fingerprint" | "role" | "createdAt"
>): string {
  return JSON.stringify({
    v: 1,
    aweId: record.aweId,
    algorithm: record.algorithm,
    publicKeyJwk: sortJwk(record.publicKeyJwk),
    fingerprint: record.fingerprint,
    role: record.role,
    createdAt: record.createdAt
  });
}

export async function computeAccountSeal(
  record: Pick<LocalAccountRecord, "aweId" | "algorithm" | "publicKeyJwk" | "fingerprint" | "role" | "createdAt">
): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", toArrayBuffer(enc.encode(canonicalAccountCore(record))));
  return bytesToHex(new Uint8Array(digest));
}

export async function verifyAccountIntegrity(record: LocalAccountRecord | null | undefined): Promise<boolean> {
  if (!record || record.schemaVersion !== 1 || !record.aweId || !record.integritySeal) return false;
  const expected = await computeAccountSeal(record);
  return constantTimeEqualHex(expected, record.integritySeal);
}

export async function hashLocalPasscode(
  passcode: string,
  saltHex?: string,
  iterations = PBKDF2_ITERATIONS
): Promise<{ saltHex: string; hashHex: string; iterations: number }> {
  const clean = passcode.trim();
  if (clean.length < MIN_PASSCODE_LENGTH) {
    throw new Error(`Passcode must be at least ${MIN_PASSCODE_LENGTH} characters.`);
  }
  const saltBytes = saltHex ? hexToBytes(saltHex) : globalThis.crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    "raw",
    toArrayBuffer(enc.encode(clean)),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const derived = await globalThis.crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: toArrayBuffer(saltBytes),
      iterations,
      hash: "SHA-256"
    },
    keyMaterial,
    256
  );
  return {
    saltHex: bytesToHex(saltBytes),
    hashHex: bytesToHex(new Uint8Array(derived)),
    iterations
  };
}

export function getLockoutDurationMs(failedAttempts: number): number {
  if (failedAttempts >= 12) return 15 * 60_000;
  if (failedAttempts >= 8) return 5 * 60_000;
  if (failedAttempts >= 5) return 30_000;
  return 0;
}

export function getRemainingLockoutSeconds(passcode: LocalPasscodeRecord | null | undefined, now = Date.now()): number {
  if (!passcode?.lockedUntil) return 0;
  const diff = passcode.lockedUntil - now;
  return diff > 0 ? Math.ceil(diff / 1000) : 0;
}

export async function verifyLocalPasscode(
  record: LocalPasscodeRecord | null | undefined,
  candidate: string,
  now = Date.now()
): Promise<{
  ok: boolean;
  lockedSeconds: number;
  updatedRecord: LocalPasscodeRecord | null;
  reason?: "missing" | "locked" | "mismatch";
}> {
  if (!record) {
    return { ok: false, lockedSeconds: 0, updatedRecord: null, reason: "missing" };
  }
  const lockedSeconds = getRemainingLockoutSeconds(record, now);
  if (lockedSeconds > 0) {
    return { ok: false, lockedSeconds, updatedRecord: record, reason: "locked" };
  }
  const clean = candidate.trim();
  if (!clean) {
    return { ok: false, lockedSeconds: 0, updatedRecord: record, reason: "mismatch" };
  }
  const derived = await hashLocalPasscode(clean, record.saltHex, record.iterations || PBKDF2_ITERATIONS);
  if (constantTimeEqualHex(derived.hashHex, record.hashHex)) {
    return {
      ok: true,
      lockedSeconds: 0,
      updatedRecord: {
        ...record,
        failedAttempts: 0,
        lockedUntil: null
      }
    };
  }
  const nextFails = (record.failedAttempts || 0) + 1;
  const lockMs = getLockoutDurationMs(nextFails);
  return {
    ok: false,
    lockedSeconds: lockMs > 0 ? Math.ceil(lockMs / 1000) : 0,
    reason: lockMs > 0 ? "locked" : "mismatch",
    updatedRecord: {
      ...record,
      failedAttempts: nextFails,
      lockedUntil: lockMs > 0 ? now + lockMs : null
    }
  };
}

export function validateLocalUid(rawUid: string, role: "member" | "founder" = "member"): string {
  const clean = rawUid.trim().toLowerCase();
  if (!/^[a-z0-9]{8,10}$/.test(clean)) {
    throw new Error("UID must be 8–10 lowercase letters or digits (a-z, 0-9).");
  }
  if (clean === RESERVED_FOUNDER_UID && role !== "founder") {
    throw new Error(`ID "${RESERVED_FOUNDER_UID}" is permanently reserved exclusively for the Founder Admin.`);
  }
  return clean;
}

export function deriveFallbackUid(aweId: string): string {
  const stripped = aweId.toLowerCase().replace(/[^a-z0-9]/g, "");
  const raw = (stripped.slice(3, 13) || stripped.slice(0, 10)).padEnd(8, "0").slice(0, 10);
  return raw === RESERVED_FOUNDER_UID ? `u${raw.slice(1)}` : raw;
}

export function evaluatePasscodeStrength(passcode: string): {
  score: 0 | 1 | 2 | 3 | 4;
  label: "Too short" | "Weak" | "Fair" | "Strong" | "Fortress";
} {
  const s = passcode.trim();
  if (s.length < MIN_PASSCODE_LENGTH) return { score: 0, label: "Too short" };
  let points = 1;
  if (s.length >= 6) points++;
  if (s.length >= 10) points++;
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9]/].filter(r => r.test(s)).length;
  if (classes >= 2) points++;
  if (classes >= 3 && s.length >= 8) points++;
  const clamped = Math.min(4, points) as 1 | 2 | 3 | 4;
  const labels: Record<1 | 2 | 3 | 4, "Weak" | "Fair" | "Strong" | "Fortress"> = {
    1: "Weak",
    2: "Fair",
    3: "Strong",
    4: "Fortress"
  };
  return { score: clamped, label: labels[clamped] };
}

export async function createSealedLocalAccount(params: {
  aweId: string;
  uid?: string;
  alias: string;
  bio?: string;
  algorithm: "Ed25519" | "ECDSA-P256";
  publicKeyJwk: JsonWebKey;
  fingerprint: string;
  role?: "member" | "founder";
  createdAt?: number;
  netsklIssued?: boolean;
  hasServerSync?: boolean;
  passcode?: string | null;
  passkeys?: LocalPasskeyRecord[];
}): Promise<LocalAccountRecord> {
  const createdAt = params.createdAt ?? Date.now();
  const role: "member" | "founder" = params.role === "founder" ? "founder" : "member";
  const candidateUid = params.uid?.trim().toLowerCase() || "";
  const uid =
    candidateUid && /^[a-z0-9]{8,10}$/.test(candidateUid) && (candidateUid !== RESERVED_FOUNDER_UID || role === "founder")
      ? candidateUid
      : role === "founder"
        ? RESERVED_FOUNDER_UID
        : deriveFallbackUid(params.aweId);

  let passcodeRecord: LocalPasscodeRecord | null = null;
  if (params.passcode && params.passcode.trim().length >= MIN_PASSCODE_LENGTH) {
    const hashed = await hashLocalPasscode(params.passcode);
    passcodeRecord = {
      ...hashed,
      updatedAt: Date.now(),
      failedAttempts: 0,
      lockedUntil: null
    };
  }

  const base = {
    schemaVersion: 1 as const,
    aweId: params.aweId,
    uid,
    alias: params.alias.trim().slice(0, 32) || "Operator",
    bio: (params.bio ?? "").trim().slice(0, 240),
    algorithm: params.algorithm,
    publicKeyJwk: params.publicKeyJwk,
    fingerprint: params.fingerprint,
    role,
    createdAt,
    updatedAt: Date.now(),
    netsklIssued: Boolean(params.netsklIssued),
    hasServerSync: Boolean(params.hasServerSync),
    passcode: passcodeRecord,
    passkeys: params.passkeys ? params.passkeys.slice() : []
  };
  const integritySeal = await computeAccountSeal(base);
  return { ...base, integritySeal };
}

/**
 * Only editable fields (uid, alias, bio) may change locally.
 * Immutable IDs, keys, fingerprint, createdAt, and role are ALWAYS preserved.
 */
export function applyImmutableProfileUpdate(
  existing: LocalAccountRecord,
  patch: { uid?: string; alias?: string; bio?: string }
): LocalAccountRecord {
  let nextUid = existing.uid;
  if (patch.uid !== undefined) {
    const validated = validateLocalUid(patch.uid, existing.role);
    if (existing.role === "founder" && existing.uid.toLowerCase() === RESERVED_FOUNDER_UID && validated !== RESERVED_FOUNDER_UID) {
      throw new Error(`Founder Admin permanent ID "${RESERVED_FOUNDER_UID}" is locked forever and cannot be changed.`);
    }
    nextUid = validated;
  }
  const nextAliasRaw =
    patch.alias !== undefined
      ? patch.alias.trim().slice(0, 32) || existing.alias
      : existing.alias;
  if (nextAliasRaw.toLowerCase() === RESERVED_FOUNDER_UID && existing.role !== "founder") {
    throw new Error(`ID "${RESERVED_FOUNDER_UID}" is permanently reserved exclusively for the Founder Admin.`);
  }
  const nextAlias = nextAliasRaw;
  const nextBio =
    patch.bio !== undefined
      ? patch.bio.trim().slice(0, 240)
      : existing.bio;
  return {
    ...existing,
    uid: nextUid,
    alias: nextAlias,
    bio: nextBio,
    // Explicitly preserve immutable fields
    aweId: existing.aweId,
    algorithm: existing.algorithm,
    publicKeyJwk: existing.publicKeyJwk,
    fingerprint: existing.fingerprint,
    role: existing.role,
    createdAt: existing.createdAt,
    integritySeal: existing.integritySeal,
    updatedAt: Date.now()
  };
}

export function matchLocalAccountByIdentifier(
  accounts: LocalAccountRecord[],
  identifier: string
): LocalAccountRecord | null {
  const needle = identifier.trim().toLowerCase();
  if (!needle) return null;
  return (
    accounts.find(a => a.aweId.toLowerCase() === needle) ||
    accounts.find(a => a.uid.toLowerCase() === needle) ||
    accounts.find(a => a.alias.toLowerCase() === needle) ||
    null
  );
}

export function toAccountSummary(record: LocalAccountRecord): LocalAccountSummary {
  return {
    aweId: record.aweId,
    uid: record.uid,
    alias: record.alias,
    fingerprint: record.fingerprint,
    hasPasscode: Boolean(record.passcode),
    passkeyCount: record.passkeys.length,
    updatedAt: record.updatedAt
  };
}
