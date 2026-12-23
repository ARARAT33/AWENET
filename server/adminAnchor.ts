import fs from "node:fs";
import path from "node:path";
import { sha256Hex } from "./crypto.ts";
import type { AwenetDatabase } from "./db.ts";

export const RESERVED_FOUNDER_UID = "ararat33";

export interface PublicKeySummary {
  kty: string;
  crv: string;
  x: string;
  y?: string;
}

export interface FirebaseAnchorReceipt {
  projectId: string;
  databaseId: string;
  ownerUid: string;
  sealChecksum: string;
  anchoredAt: number;
}

export interface FounderAnchorPayload {
  founderAweId: string;
  founderUid: string;
  founderAlias: string;
  founderAlgorithm: "Ed25519" | "ECDSA-P256";
  founderFingerprint: string;
  publicKeySummary: PublicKeySummary;
  lockedAt: number;
  sealChecksum: string;
  immutable: true;
}

export interface FounderAnchorReport {
  sealed: boolean;
  integrityOk: boolean;
  mismatchReason: string | null;
  anchor: FounderAnchorPayload | null;
  mirrors: {
    sqlitePrimary: boolean;
    diskVault: boolean;
    backupArchive: boolean;
    federationReady: boolean;
  };
  firebaseAnchor: FirebaseAnchorReceipt | null;
}

export function extractPublicKeySummary(jwkRaw: string | JsonWebKey): PublicKeySummary {
  let parsed: Record<string, unknown> = {};
  if (typeof jwkRaw === "string") {
    try {
      parsed = JSON.parse(jwkRaw) as Record<string, unknown>;
    } catch {
      parsed = {};
    }
  } else if (jwkRaw && typeof jwkRaw === "object") {
    parsed = jwkRaw as Record<string, unknown>;
  }
  const summary: PublicKeySummary = {
    kty: String(parsed.kty || ""),
    crv: String(parsed.crv || ""),
    x: String(parsed.x || "")
  };
  if (typeof parsed.y === "string" && parsed.y.length > 0) {
    summary.y = parsed.y;
  }
  return summary;
}

export function computeFounderAnchorChecksum(input: {
  founderAweId: string;
  founderUid: string;
  founderAlgorithm: "Ed25519" | "ECDSA-P256";
  founderFingerprint: string;
  publicKeySummary: PublicKeySummary;
  lockedAt: number;
}): string {
  const canonical = {
    version: 1,
    founderAweId: input.founderAweId,
    founderUid: input.founderUid,
    founderAlgorithm: input.founderAlgorithm,
    founderFingerprint: input.founderFingerprint,
    publicKeySummary: {
      kty: input.publicKeySummary.kty,
      crv: input.publicKeySummary.crv,
      x: input.publicKeySummary.x,
      ...(input.publicKeySummary.y ? { y: input.publicKeySummary.y } : {})
    },
    lockedAt: Number(input.lockedAt)
  };
  return sha256Hex(JSON.stringify(canonical));
}

export function getAdminVaultPaths(store: AwenetDatabase) {
  const dataRoot = path.dirname(store.dbPath);
  const vaultDir = path.join(dataRoot, "admin-vault");
  return {
    vaultDir,
    diskVaultSealPath: path.join(vaultDir, "founder-seal.json"),
    backupArchiveSealPath: path.join(store.backupsDir, "founder-immutable-seal.json"),
    diskFirebaseReceiptPath: path.join(vaultDir, "firebase-anchor-receipt.json"),
    backupFirebaseReceiptPath: path.join(store.backupsDir, "firebase-anchor-receipt.json")
  };
}

function readSealFile(filePath: string): FounderAnchorPayload | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<FounderAnchorPayload>;
    if (
      parsed &&
      typeof parsed.founderAweId === "string" &&
      typeof parsed.sealChecksum === "string" &&
      parsed.immutable === true
    ) {
      return parsed as FounderAnchorPayload;
    }
    return null;
  } catch {
    return null;
  }
}

function readReceiptFile(filePath: string): FirebaseAnchorReceipt | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<FirebaseAnchorReceipt>;
    if (
      parsed &&
      typeof parsed.projectId === "string" &&
      typeof parsed.databaseId === "string" &&
      typeof parsed.ownerUid === "string" &&
      typeof parsed.sealChecksum === "string"
    ) {
      return {
        projectId: parsed.projectId,
        databaseId: parsed.databaseId,
        ownerUid: parsed.ownerUid,
        sealChecksum: parsed.sealChecksum,
        anchoredAt: Number(parsed.anchoredAt || 0)
      };
    }
    return null;
  } catch {
    return null;
  }
}

function writeOnceReadOnlyJson(filePath: string, data: unknown): { written: boolean; existed: boolean } {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  if (fs.existsSync(filePath)) {
    return { written: false, existed: true };
  }
  const serialized = JSON.stringify(data, null, 2) + "\n";
  // Exclusive create flag 'wx' guarantees write-once atomicity
  fs.writeFileSync(filePath, serialized, { encoding: "utf8", mode: 0o444, flag: "wx" });
  try {
    fs.chmodSync(filePath, 0o444);
  } catch {
    // ignore chmod failures on restricted filesystems
  }
  return { written: true, existed: false };
}

export function getExistingDiskFounderSeal(store: AwenetDatabase): FounderAnchorPayload | null {
  const paths = getAdminVaultPaths(store);
  return readSealFile(paths.diskVaultSealPath) || readSealFile(paths.backupArchiveSealPath);
}

export function ensureMultiLocationFounderSeals(store: AwenetDatabase): FounderAnchorReport {
  const paths = getAdminVaultPaths(store);
  const lockRow = store.db
    .prepare("SELECT value_json FROM system_config WHERE key = 'founder_lock'")
    .get() as { value_json: string } | undefined;

  let lockParsed: { founderAweId?: string; lockedAt?: number; immutable?: boolean } | null = null;
  if (lockRow) {
    try {
      lockParsed = JSON.parse(lockRow.value_json) as { founderAweId?: string; lockedAt?: number; immutable?: boolean };
    } catch {
      lockParsed = null;
    }
  }

  const founderRow = lockParsed?.founderAweId
    ? (store.db
        .prepare(
          "SELECT awe_id, uid, alias, algorithm, public_key_jwk, fingerprint, role, created_at FROM identities WHERE awe_id = ? LIMIT 1"
        )
        .get(lockParsed.founderAweId) as Record<string, unknown> | undefined)
    : (store.db
        .prepare(
          "SELECT awe_id, uid, alias, algorithm, public_key_jwk, fingerprint, role, created_at FROM identities WHERE role = 'founder' LIMIT 1"
        )
        .get() as Record<string, unknown> | undefined);

  const existingVault = readSealFile(paths.diskVaultSealPath);
  const existingBackup = readSealFile(paths.backupArchiveSealPath);

  // Read Firebase receipt from SQLite or redundant disk vaults
  const receiptRow = store.db
    .prepare("SELECT value_json FROM system_config WHERE key = 'firebase_anchor_receipt'")
    .get() as { value_json: string } | undefined;
  let firebaseAnchor: FirebaseAnchorReceipt | null = null;
  if (receiptRow) {
    try {
      firebaseAnchor = JSON.parse(receiptRow.value_json) as FirebaseAnchorReceipt;
    } catch {
      firebaseAnchor = null;
    }
  }
  if (!firebaseAnchor) {
    firebaseAnchor =
      readReceiptFile(paths.diskFirebaseReceiptPath) || readReceiptFile(paths.backupFirebaseReceiptPath);
  }

  if (!founderRow) {
    const diskSeed = existingVault || existingBackup;
    return {
      sealed: Boolean(diskSeed),
      integrityOk: !diskSeed,
      mismatchReason: diskSeed
        ? `Disk vault is sealed to ${diskSeed.founderAweId}, but primary SQLite lacks Founder identity.`
        : null,
      anchor: diskSeed,
      mirrors: {
        sqlitePrimary: Boolean(lockParsed?.founderAweId),
        diskVault: Boolean(existingVault),
        backupArchive: Boolean(existingBackup),
        federationReady: false
      },
      firebaseAnchor
    };
  }

  const founderAweId = String(founderRow.awe_id);
  const founderUid = String(founderRow.uid || RESERVED_FOUNDER_UID);
  const founderAlias = String(founderRow.alias || "Founder");
  const founderAlgorithm: "Ed25519" | "ECDSA-P256" =
    founderRow.algorithm === "Ed25519" ? "Ed25519" : "ECDSA-P256";
  const founderFingerprint = String(founderRow.fingerprint);
  const publicKeySummary = extractPublicKeySummary(String(founderRow.public_key_jwk || "{}"));
  const lockedAt = Number(lockParsed?.lockedAt || founderRow.created_at || 0);

  const sealChecksum = computeFounderAnchorChecksum({
    founderAweId,
    founderUid,
    founderAlgorithm,
    founderFingerprint,
    publicKeySummary,
    lockedAt
  });

  const canonicalAnchor: FounderAnchorPayload = {
    founderAweId,
    founderUid,
    founderAlias,
    founderAlgorithm,
    founderFingerprint,
    publicKeySummary,
    lockedAt,
    sealChecksum,
    immutable: true
  };

  // Persist redundant write-once disk seals when locked
  const isLocked = Boolean(lockParsed?.founderAweId) || founderRow.role === "founder";
  if (isLocked) {
    if (!existingVault) {
      try {
        writeOnceReadOnlyJson(paths.diskVaultSealPath, canonicalAnchor);
      } catch {
        // race safe
      }
    }
    if (!existingBackup) {
      try {
        writeOnceReadOnlyJson(paths.backupArchiveSealPath, canonicalAnchor);
      } catch {
        // race safe
      }
    }
  }

  const vaultNow = readSealFile(paths.diskVaultSealPath);
  const backupNow = readSealFile(paths.backupArchiveSealPath);

  let integrityOk = true;
  let mismatchReason: string | null = null;
  if (vaultNow && (vaultNow.founderAweId !== founderAweId || vaultNow.sealChecksum !== sealChecksum)) {
    integrityOk = false;
    mismatchReason = `Disk vault seal mismatch (${vaultNow.founderAweId} vs ${founderAweId}).`;
  } else if (backupNow && (backupNow.founderAweId !== founderAweId || backupNow.sealChecksum !== sealChecksum)) {
    integrityOk = false;
    mismatchReason = `Backup archive seal mismatch (${backupNow.founderAweId} vs ${founderAweId}).`;
  } else if (firebaseAnchor && firebaseAnchor.sealChecksum !== sealChecksum) {
    integrityOk = false;
    mismatchReason = "Firebase Anchor checksum differs from primary SQLite Founder seal.";
  }

  return {
    sealed: isLocked,
    integrityOk,
    mismatchReason,
    anchor: canonicalAnchor,
    mirrors: {
      sqlitePrimary: Boolean(lockParsed?.founderAweId) && founderRow.role === "founder",
      diskVault: Boolean(vaultNow && vaultNow.sealChecksum === sealChecksum),
      backupArchive: Boolean(backupNow && backupNow.sealChecksum === sealChecksum),
      federationReady: isLocked && integrityOk
    },
    firebaseAnchor
  };
}

export function recordFirebaseAnchorReceipt(
  store: AwenetDatabase,
  receipt: Omit<FirebaseAnchorReceipt, "anchoredAt"> & { anchoredAt?: number }
): { ok: true; receipt: FirebaseAnchorReceipt } | { ok: false; error: string; message: string } {
  const report = ensureMultiLocationFounderSeals(store);
  if (!report.anchor) {
    return {
      ok: false,
      error: "founder_not_sealed",
      message: "Seal the Founder Admin locally before linking a Firebase Anchor receipt."
    };
  }
  if (receipt.sealChecksum !== report.anchor.sealChecksum) {
    return {
      ok: false,
      error: "checksum_mismatch",
      message: "Firebase receipt checksum does not match the server's immutable Founder seal."
    };
  }

  if (report.firebaseAnchor) {
    if (
      report.firebaseAnchor.ownerUid !== receipt.ownerUid ||
      report.firebaseAnchor.projectId !== receipt.projectId ||
      report.firebaseAnchor.sealChecksum !== receipt.sealChecksum
    ) {
      return {
        ok: false,
        error: "firebase_anchor_immutable",
        message: "Founder Admin is already permanently anchored to Firebase and cannot be reassigned."
      };
    }
    return { ok: true, receipt: report.firebaseAnchor };
  }

  const finalReceipt: FirebaseAnchorReceipt = {
    projectId: receipt.projectId,
    databaseId: receipt.databaseId,
    ownerUid: receipt.ownerUid,
    sealChecksum: receipt.sealChecksum,
    anchoredAt: receipt.anchoredAt || Date.now()
  };

  store.setConfig("firebase_anchor_receipt", finalReceipt, report.anchor.founderAweId);
  const paths = getAdminVaultPaths(store);
  try {
    writeOnceReadOnlyJson(paths.diskFirebaseReceiptPath, finalReceipt);
  } catch {
    // ignore if already present
  }
  try {
    writeOnceReadOnlyJson(paths.backupFirebaseReceiptPath, finalReceipt);
  } catch {
    // ignore if already present
  }
  store.audit(report.anchor.founderAweId, "founder.firebase_anchored", "identity", report.anchor.founderAweId, {
    projectId: finalReceipt.projectId,
    databaseId: finalReceipt.databaseId,
    ownerUid: finalReceipt.ownerUid,
    sealChecksum: finalReceipt.sealChecksum
  });
  return { ok: true, receipt: finalReceipt };
}
