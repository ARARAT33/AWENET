/**
 * AWENET NET — Portable Encrypted NETER Vault (.netpack) & Sync Code
 *
 * Gives every NETER 100% server-free portability across ALL devices (phone, tablet,
 * laptop, desktop) using PBKDF2-SHA256 (150,000 rounds) + AES-256-GCM encryption
 * and a SHA-256 outer integrity seal.
 */

import type { AweIdentity } from "../types/awenet";
import type { OfflineQueueItem, UserLocalSnapshot } from "./localFirst";
import { verifyAccountIntegrity, type LocalAccountRecord } from "./localAccountVault";

export const NETER_BUNDLE_FORMAT = "awenet-net-portable-v1";
export const NETER_BUNDLE_EDITION = "AWENET NET";
export const NETER_SYNC_PREFIX = "NETER1:";
export const NETER_PBKDF2_ROUNDS = 150_000;

export interface NeterBundlePayload {
  schemaVersion: 1;
  exportedAt: number;
  account: LocalAccountRecord;
  keypair: AweIdentity | null;
  snapshot: UserLocalSnapshot | null;
  outbox: OfflineQueueItem[];
}

export interface EncryptedNeterBundle {
  format: typeof NETER_BUNDLE_FORMAT;
  edition: typeof NETER_BUNDLE_EDITION;
  cipher: "PBKDF2-SHA256+AES-256-GCM";
  iterations: number;
  aweId: string;
  uid: string;
  alias: string;
  fingerprint: string;
  exportedAt: number;
  salt: string;
  iv: string;
  ciphertext: string;
  checksum: string;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function toBase64Url(bytes: Uint8Array): string {
  return toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(input: string): Uint8Array {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(input.length / 4) * 4, "=");
  return fromBase64(padded);
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, "0");
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function computeChecksum(salt: string, iv: string, ciphertext: string, aweId: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    toArrayBuffer(enc.encode(`${NETER_BUNDLE_FORMAT}|${aweId}|${salt}|${iv}|${ciphertext}`))
  );
  return bytesToHex(new Uint8Array(digest));
}

async function deriveAesKey(passphrase: string, saltBytes: Uint8Array, iterations: number, usage: "encrypt" | "decrypt") {
  const baseKey = await globalThis.crypto.subtle.importKey(
    "raw",
    toArrayBuffer(enc.encode(passphrase)),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return globalThis.crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: toArrayBuffer(saltBytes), iterations, hash: "SHA-256" },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    [usage]
  );
}

export async function exportNeterBundle(params: {
  account: LocalAccountRecord;
  keypair: AweIdentity | null;
  snapshot: UserLocalSnapshot | null;
  outbox: OfflineQueueItem[];
  passphrase: string;
}): Promise<{ json: string; filename: string; syncCode: string; bundle: EncryptedNeterBundle }> {
  const cleanPass = params.passphrase.trim();
  if (cleanPass.length < 6) {
    throw new Error("Bundle encryption passphrase must be at least 6 characters.");
  }
  const intact = await verifyAccountIntegrity(params.account);
  if (!intact) {
    throw new Error("Refusing to export tampered NETER account record.");
  }
  const exportedAt = Date.now();
  const payload: NeterBundlePayload = {
    schemaVersion: 1,
    exportedAt,
    account: params.account,
    keypair: params.keypair && params.keypair.aweId === params.account.aweId ? params.keypair : null,
    snapshot:
      params.snapshot && params.snapshot.aweId === params.account.aweId ? params.snapshot : null,
    outbox: (params.outbox || []).filter(i => i.aweId === params.account.aweId)
  };

  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const aesKey = await deriveAesKey(cleanPass, salt, NETER_PBKDF2_ROUNDS, "encrypt");
  const encrypted = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv: toArrayBuffer(iv) },
    aesKey,
    toArrayBuffer(enc.encode(JSON.stringify(payload)))
  );

  const saltB64 = toBase64(salt);
  const ivB64 = toBase64(iv);
  const cipherB64 = toBase64(new Uint8Array(encrypted));
  const checksum = await computeChecksum(saltB64, ivB64, cipherB64, params.account.aweId);

  const bundle: EncryptedNeterBundle = {
    format: NETER_BUNDLE_FORMAT,
    edition: NETER_BUNDLE_EDITION,
    cipher: "PBKDF2-SHA256+AES-256-GCM",
    iterations: NETER_PBKDF2_ROUNDS,
    aweId: params.account.aweId,
    uid: params.account.uid,
    alias: params.account.alias,
    fingerprint: params.account.fingerprint,
    exportedAt,
    salt: saltB64,
    iv: ivB64,
    ciphertext: cipherB64,
    checksum
  };

  const json = JSON.stringify(bundle, null, 2);
  const safeAlias = params.account.alias.toLowerCase().replace(/[^a-z0-9_-]+/g, "-") || "neter";
  const filename = `${safeAlias}-${params.account.uid}.netpack`;
  const syncCode = `${NETER_SYNC_PREFIX}${toBase64Url(enc.encode(JSON.stringify(bundle)))}`;

  return { json, filename, syncCode, bundle };
}

export function decodeNeterBundleInput(raw: string): string {
  const clean = raw.trim();
  if (clean.startsWith(NETER_SYNC_PREFIX)) {
    const b64 = clean.slice(NETER_SYNC_PREFIX.length).trim();
    return dec.decode(fromBase64Url(b64));
  }
  return clean;
}

export function inspectNeterBundle(raw: string):
  | {
      kind: "neter-bundle";
      aweId: string;
      uid: string;
      alias: string;
      fingerprint: string;
      exportedAt: number;
    }
  | { kind: "invalid" } {
  try {
    const parsed = JSON.parse(decodeNeterBundleInput(raw)) as Partial<EncryptedNeterBundle>;
    if (
      parsed.format === NETER_BUNDLE_FORMAT &&
      typeof parsed.aweId === "string" &&
      typeof parsed.salt === "string" &&
      typeof parsed.iv === "string" &&
      typeof parsed.ciphertext === "string" &&
      typeof parsed.checksum === "string"
    ) {
      return {
        kind: "neter-bundle",
        aweId: parsed.aweId,
        uid: parsed.uid || "",
        alias: parsed.alias || "NETER",
        fingerprint: parsed.fingerprint || "",
        exportedAt: parsed.exportedAt || Date.now()
      };
    }
  } catch {
    // ignore
  }
  return { kind: "invalid" };
}

export async function importNeterBundle(raw: string, passphrase: string): Promise<NeterBundlePayload> {
  const cleanPass = passphrase.trim();
  if (!cleanPass) throw new Error("Enter the passphrase used to encrypt this .netpack bundle.");

  const json = decodeNeterBundleInput(raw);
  const parsed = JSON.parse(json) as EncryptedNeterBundle;
  if (parsed.format !== NETER_BUNDLE_FORMAT) {
    throw new Error("File is not a valid AWENET NET .netpack portable bundle.");
  }
  const expectedChecksum = await computeChecksum(parsed.salt, parsed.iv, parsed.ciphertext, parsed.aweId);
  if (expectedChecksum !== parsed.checksum) {
    throw new Error("Integrity check failed — this .netpack bundle was modified or corrupted.");
  }

  const aesKey = await deriveAesKey(
    cleanPass,
    fromBase64(parsed.salt),
    parsed.iterations || NETER_PBKDF2_ROUNDS,
    "decrypt"
  );
  let plain: ArrayBuffer;
  try {
    plain = await globalThis.crypto.subtle.decrypt(
      { name: "AES-GCM", iv: toArrayBuffer(fromBase64(parsed.iv)) },
      aesKey,
      toArrayBuffer(fromBase64(parsed.ciphertext))
    );
  } catch {
    throw new Error("Incorrect passphrase — could not decrypt .netpack bundle.");
  }

  const payload = JSON.parse(dec.decode(plain)) as NeterBundlePayload;
  if (!payload?.account || payload.account.aweId !== parsed.aweId) {
    throw new Error("Bundle payload mismatch — rejected for security.");
  }
  const intact = await verifyAccountIntegrity(payload.account);
  if (!intact) {
    throw new Error("Account integrity seal mismatch inside .netpack bundle — rejected.");
  }
  if (payload.keypair && payload.keypair.aweId !== payload.account.aweId) {
    throw new Error("Embedded keypair does not match NETER AWE-ID — rejected.");
  }
  return {
    schemaVersion: 1,
    exportedAt: payload.exportedAt || Date.now(),
    account: payload.account,
    keypair: payload.keypair || null,
    snapshot: payload.snapshot && payload.snapshot.aweId === payload.account.aweId ? payload.snapshot : null,
    outbox: (payload.outbox || []).filter(i => i.aweId === payload.account.aweId)
  };
}
