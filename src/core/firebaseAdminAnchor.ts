import { initializeApp, type FirebaseApp } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Auth,
  type User
} from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  type Firestore
} from "firebase/firestore";
import firebaseConfig from "../../firebase-applet-config.json";
import type { AweIdentity, KeyAlgorithm } from "../types/awenet";

export const BOOTSTRAP_ADMIN_EMAIL = "araratavetisyan777999@gmail.com";
export const RESERVED_FOUNDER_UID = "ararat33";

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write"
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: Array<{
      providerId?: string | null;
      email?: string | null;
    }>;
  };
}

export interface FounderAnchorInput {
  founderAweId: string;
  founderUid: string;
  founderAlias: string;
  founderAlgorithm: "Ed25519" | "ECDSA-P256";
  founderFingerprint: string;
  publicKeySummary: {
    kty: string;
    crv: string;
    x: string;
    y?: string;
  };
  sealChecksum: string;
}

export interface FirebaseMirrorReceiptView {
  id: string;
  mirrorKind: string;
  mirrorLabel: string;
  sealChecksum: string;
  createdAtMs: number | null;
}

export interface FirebaseFounderSnapshot {
  configured: boolean;
  projectId: string;
  databaseId: string;
  connected: boolean;
  anchored: boolean;
  anchor: {
    ownerUid: string;
    founderAweId: string;
    founderUid: string;
    founderAlias: string;
    founderAlgorithm: string;
    founderFingerprint: string;
    sealChecksum: string;
    immutable: boolean;
    lockedAtMs: number | null;
  } | null;
  privateVaultAnchored: boolean;
  adminAccountSaved: boolean;
  adminAccountUid: string | null;
  adminAccountAweId: string | null;
  adminAccountAlias: string | null;
  ararat33ReservedInFirestore: boolean;
  mirrors: FirebaseMirrorReceiptView[];
}

export interface EncryptedVaultEnvelope {
  alg: "AES-256-GCM";
  kdf: "PBKDF2-SHA256";
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

function bytesToB64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function toAb(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function deriveAesKeyFromPasscode(passcode: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const km = await crypto.subtle.importKey("raw", toAb(enc.encode(passcode.trim())), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: toAb(salt), iterations, hash: "SHA-256" },
    km,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function encryptFounderVaultEnvelope(identity: AweIdentity, passcode: string): Promise<EncryptedVaultEnvelope> {
  const cleanPass = passcode.trim();
  if (cleanPass.length < 4) {
    throw new Error("Enter at least a 4-character Founder passcode to encrypt your Firestore Admin vault.");
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const iterations = 150_000;
  const key = await deriveAesKeyFromPasscode(cleanPass, salt, iterations);
  const payload = JSON.stringify({
    v: 1,
    aweId: identity.aweId,
    uid: RESERVED_FOUNDER_UID,
    alias: identity.alias,
    bio: identity.bio,
    algorithm: identity.algorithm,
    publicKeyJwk: identity.publicKeyJwk,
    privateKeyJwk: identity.privateKeyJwk,
    fingerprint: identity.fingerprint,
    createdAt: identity.createdAt
  });
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv: toAb(iv) }, key, toAb(enc.encode(payload)));
  return {
    alg: "AES-256-GCM",
    kdf: "PBKDF2-SHA256",
    iterations,
    salt: bytesToB64(salt),
    iv: bytesToB64(iv),
    ciphertext: bytesToB64(new Uint8Array(encrypted))
  };
}

export async function decryptFounderVaultEnvelope(
  envelope: EncryptedVaultEnvelope,
  passcode: string
): Promise<AweIdentity & { uid: string }> {
  const cleanPass = passcode.trim();
  if (!cleanPass) {
    throw new Error("Enter your Founder passcode to unlock the Firestore ararat33 account vault.");
  }
  const salt = b64ToBytes(envelope.salt);
  const iv = b64ToBytes(envelope.iv);
  const cipher = b64ToBytes(envelope.ciphertext);
  const key = await deriveAesKeyFromPasscode(cleanPass, salt, Number(envelope.iterations || 150_000));
  let plainBuf: ArrayBuffer;
  try {
    plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv: toAb(iv) }, key, toAb(cipher));
  } catch {
    throw new Error("Incorrect Founder passcode — could not decrypt Firestore ararat33 vault.");
  }
  const parsed = JSON.parse(dec.decode(plainBuf)) as {
    aweId: string;
    uid?: string;
    alias: string;
    bio?: string;
    algorithm: KeyAlgorithm;
    publicKeyJwk: JsonWebKey;
    privateKeyJwk: JsonWebKey;
    fingerprint: string;
    createdAt: number;
  };
  if (!parsed?.aweId || !parsed?.privateKeyJwk || !parsed?.publicKeyJwk) {
    throw new Error("Corrupted Founder vault payload in Firestore.");
  }
  return {
    aweId: parsed.aweId,
    uid: RESERVED_FOUNDER_UID,
    alias: parsed.alias || "Founder",
    bio: parsed.bio || "",
    algorithm: parsed.algorithm === "Ed25519" ? "Ed25519" : "ECDSA-P256",
    publicKeyJwk: parsed.publicKeyJwk,
    privateKeyJwk: parsed.privateKeyJwk,
    fingerprint: parsed.fingerprint,
    createdAt: Number(parsed.createdAt || Date.now()),
    isFounderProfile: true,
    devices: []
  };
}

let appInstance: FirebaseApp | null = null;
let dbInstance: Firestore | null = null;
let authInstance: Auth | null = null;
let connectionTested = false;

export function isFirebaseConfigured(): boolean {
  return Boolean(
    firebaseConfig &&
      typeof firebaseConfig.projectId === "string" &&
      firebaseConfig.projectId.length > 0 &&
      typeof firebaseConfig.apiKey === "string" &&
      firebaseConfig.apiKey.length > 0
  );
}

function ensureFirebase(): { app: FirebaseApp; db: Firestore; auth: Auth } {
  if (!isFirebaseConfigured()) {
    throw new Error("Firebase configuration is missing from firebase-applet-config.json.");
  }
  if (!appInstance) {
    appInstance = initializeApp(firebaseConfig);
    // CRITICAL: Always pass the provisioned named Firestore databaseId
    dbInstance = getFirestore(appInstance, firebaseConfig.firestoreDatabaseId);
    authInstance = getAuth(appInstance);
  }
  return {
    app: appInstance,
    db: dbInstance!,
    auth: authInstance!
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const currentUser = authInstance?.currentUser ?? null;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid ?? null,
      email: currentUser?.email ?? null,
      emailVerified: currentUser?.emailVerified ?? null,
      isAnonymous: currentUser?.isAnonymous ?? null,
      tenantId: currentUser?.tenantId ?? null,
      providerInfo:
        currentUser?.providerData?.map(provider => ({
          providerId: provider.providerId,
          email: provider.email
        })) || []
    },
    operationType,
    path
  };
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirebaseConnection(): Promise<boolean> {
  if (!isFirebaseConfigured()) return false;
  try {
    const { db } = ensureFirebase();
    await getDocFromServer(doc(db, "test", "connection"));
    connectionTested = true;
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes("the client is offline")) {
      console.error("Please check your Firebase configuration.");
    }
    return false;
  }
}

export function initFirebaseAnchorOnBoot(): void {
  if (!connectionTested && typeof window !== "undefined" && isFirebaseConfigured()) {
    void testFirebaseConnection();
  }
}

export function subscribeAdminFirebaseAuth(callback: (user: User | null) => void): () => void {
  if (!isFirebaseConfigured()) {
    callback(null);
    return () => {};
  }
  const { auth } = ensureFirebase();
  initFirebaseAnchorOnBoot();
  return onAuthStateChanged(auth, callback);
}

export async function signInAdminWithGoogle(): Promise<User> {
  const { auth } = ensureFirebase();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  const cred = await signInWithPopup(auth, provider);
  return cred.user;
}

export async function signOutAdminGoogle(): Promise<void> {
  if (!isFirebaseConfigured()) return;
  const { auth } = ensureFirebase();
  await signOut(auth);
}

function timestampToMs(val: unknown): number | null {
  if (val && typeof val === "object" && "toMillis" in val && typeof (val as { toMillis: () => number }).toMillis === "function") {
    return (val as { toMillis: () => number }).toMillis();
  }
  if (typeof val === "number") return val;
  return null;
}

export async function loadFirebaseFounderSnapshot(): Promise<FirebaseFounderSnapshot> {
  if (!isFirebaseConfigured()) {
    return {
      configured: false,
      projectId: "",
      databaseId: "",
      connected: false,
      anchored: false,
      anchor: null,
      privateVaultAnchored: false,
      adminAccountSaved: false,
      adminAccountUid: null,
      adminAccountAweId: null,
      adminAccountAlias: null,
      ararat33ReservedInFirestore: false,
      mirrors: []
    };
  }

  const { db, auth } = ensureFirebase();
  const connected = await testFirebaseConnection();

  let anchorData: FirebaseFounderSnapshot["anchor"] = null;
  try {
    const snap = await getDoc(doc(db, "admin_anchors", "founder"));
    if (snap.exists()) {
      const d = snap.data();
      anchorData = {
        ownerUid: String(d.ownerUid || ""),
        founderAweId: String(d.founderAweId || ""),
        founderUid: String(d.founderUid || ""),
        founderAlias: String(d.founderAlias || ""),
        founderAlgorithm: String(d.founderAlgorithm || ""),
        founderFingerprint: String(d.founderFingerprint || ""),
        sealChecksum: String(d.sealChecksum || ""),
        immutable: Boolean(d.immutable),
        lockedAtMs: timestampToMs(d.lockedAt)
      };
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, "admin_anchors/founder");
  }

  let privateVaultAnchored = false;
  let adminAccountSaved = false;
  let adminAccountUid: string | null = null;
  let adminAccountAweId: string | null = null;
  let adminAccountAlias: string | null = null;
  let ararat33ReservedInFirestore = false;
  const mirrors: FirebaseMirrorReceiptView[] = [];
  const currentUser = auth.currentUser;
  const isVerifiedAdminUser = Boolean(
    currentUser &&
      currentUser.emailVerified &&
      currentUser.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL
  );

  if (currentUser) {
    try {
      const uidSnap = await getDoc(doc(db, "uid_registry", RESERVED_FOUNDER_UID));
      ararat33ReservedInFirestore = uidSnap.exists();
    } catch {
      // ignore if user not verified/signed in
    }
  }

  if (isVerifiedAdminUser && currentUser) {
    try {
      const vaultSnap = await getDoc(doc(db, "admin_vault", "founder"));
      privateVaultAnchored = vaultSnap.exists();
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, "admin_vault/founder");
    }

    try {
      const acctSnap = await getDoc(doc(db, "admin_accounts", RESERVED_FOUNDER_UID));
      if (acctSnap.exists()) {
        const ad = acctSnap.data();
        adminAccountSaved = true;
        adminAccountUid = String(ad.founderUid || RESERVED_FOUNDER_UID);
        adminAccountAweId = String(ad.founderAweId || "");
        adminAccountAlias = String(ad.alias || "");
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `admin_accounts/${RESERVED_FOUNDER_UID}`);
    }

    try {
      const q = query(
        collection(db, "admin_anchors", "founder", "mirrors"),
        where("ownerUid", "==", currentUser.uid),
        limit(20)
      );
      const mirrorSnaps = await getDocs(q);
      for (const mDoc of mirrorSnaps.docs) {
        const md = mDoc.data();
        mirrors.push({
          id: mDoc.id,
          mirrorKind: String(md.mirrorKind || ""),
          mirrorLabel: String(md.mirrorLabel || ""),
          sealChecksum: String(md.sealChecksum || ""),
          createdAtMs: timestampToMs(md.createdAt)
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, "admin_anchors/founder/mirrors");
    }
  }

  return {
    configured: true,
    projectId: firebaseConfig.projectId,
    databaseId: firebaseConfig.firestoreDatabaseId,
    connected,
    anchored: Boolean(anchorData),
    anchor: anchorData,
    privateVaultAnchored,
    adminAccountSaved,
    adminAccountUid,
    adminAccountAweId,
    adminAccountAlias,
    ararat33ReservedInFirestore,
    mirrors
  };
}

export async function sealFounderAnchorForeverInFirebase(params: {
  anchor: FounderAnchorInput;
  primaryNodeHint: string;
  activeMirrors: {
    sqlitePrimary: boolean;
    diskVault: boolean;
    backupArchive: boolean;
    federationReady: boolean;
  };
}): Promise<{
  ownerUid: string;
  projectId: string;
  databaseId: string;
  sealChecksum: string;
  mirrorsWritten: number;
}> {
  const { db, auth } = ensureFirebase();
  const user = auth.currentUser;
  if (!user || !user.email) {
    throw new Error("Sign in with Google first to anchor Founder Admin in Firebase.");
  }
  if (!user.emailVerified) {
    throw new Error("Your Google account email must be verified to anchor Founder Admin.");
  }
  if (user.email.toLowerCase() !== BOOTSTRAP_ADMIN_EMAIL) {
    throw new Error(
      `Only the designated Bootstrap Founder (${BOOTSTRAP_ADMIN_EMAIL}) can seal Admin in Firebase.`
    );
  }

  // Enforce strict blueprint length/pattern bounds before writing
  const founderAweId = params.anchor.founderAweId.trim().slice(0, 64);
  if (!/^awe_[a-zA-Z0-9_-]{8,60}$/.test(founderAweId)) {
    throw new Error("Invalid Founder AWE-ID format for Firebase Anchor.");
  }
  const founderUid = (params.anchor.founderUid || "founder00").trim().slice(0, 16);
  const founderAlias = (params.anchor.founderAlias || "Founder").trim().slice(0, 64) || "Founder";
  const founderFingerprint = params.anchor.founderFingerprint.trim().slice(0, 64);
  const sealChecksum = params.anchor.sealChecksum.trim().toLowerCase().slice(0, 128);
  const primaryNodeHint = params.primaryNodeHint.trim().slice(0, 200);
  const publicKeySummary = {
    kty: String(params.anchor.publicKeySummary.kty || "").slice(0, 16),
    crv: String(params.anchor.publicKeySummary.crv || "").slice(0, 24),
    x: String(params.anchor.publicKeySummary.x || "").slice(0, 128),
    ...(params.anchor.publicKeySummary.y
      ? { y: String(params.anchor.publicKeySummary.y).slice(0, 128) }
      : {})
  };

  let existingAdminSnap;
  let existingAnchorSnap;
  let existingVaultSnap;
  try {
    [existingAdminSnap, existingAnchorSnap, existingVaultSnap] = await Promise.all([
      getDoc(doc(db, "admins", user.uid)),
      getDoc(doc(db, "admin_anchors", "founder")),
      getDoc(doc(db, "admin_vault", "founder"))
    ]);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, "admin_anchors/founder");
  }

  if (existingAnchorSnap.exists()) {
    const existingData = existingAnchorSnap.data();
    if (
      String(existingData.founderAweId) !== founderAweId ||
      String(existingData.sealChecksum) !== sealChecksum
    ) {
      throw new Error(
        `Firebase Anchor is already permanently locked to ${String(existingData.founderAweId)}. It can never be changed.`
      );
    }
  }

  // Write-once creation of core Founder documents (never update or delete!)
  if (!existingAdminSnap.exists() || !existingAnchorSnap.exists() || !existingVaultSnap.exists()) {
    const batch = writeBatch(db);
    if (!existingAdminSnap.exists()) {
      batch.set(doc(db, "admins", user.uid), {
        uid: user.uid,
        email: user.email,
        role: "founder",
        founderAweId,
        immutable: true,
        createdAt: serverTimestamp()
      });
    }
    if (!existingAnchorSnap.exists()) {
      batch.set(doc(db, "admin_anchors", "founder"), {
        ownerUid: user.uid,
        founderAweId,
        founderUid,
        founderAlias,
        founderAlgorithm: params.anchor.founderAlgorithm,
        founderFingerprint,
        sealChecksum,
        publicKeySummary,
        immutable: true,
        lockedAt: serverTimestamp()
      });
    }
    if (!existingVaultSnap.exists()) {
      batch.set(doc(db, "admin_vault", "founder"), {
        ownerUid: user.uid,
        ownerEmail: user.email,
        founderAweId,
        primaryNodeHint,
        sealChecksum,
        immutable: true,
        createdAt: serverTimestamp()
      });
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, "admin_anchors/founder");
    }
  }

  // Append-only write-once mirror receipts for non-Firebase anchors
  const mirrorTargets: Array<{ id: string; kind: string; label: string; enabled: boolean }> = [
    {
      id: "mirror_sqlite_primary",
      kind: "sqlite-primary",
      label: "Primary SQLite WAL founder_lock & triggers",
      enabled: params.activeMirrors.sqlitePrimary
    },
    {
      id: "mirror_disk_vault",
      kind: "disk-vault",
      label: "Server immutable vault (data/admin-vault/founder-seal.json)",
      enabled: params.activeMirrors.diskVault
    },
    {
      id: "mirror_backup_archive",
      kind: "backup-archive",
      label: "Server backup archive (data/backups/founder-immutable-seal.json)",
      enabled: params.activeMirrors.backupArchive
    },
    {
      id: "mirror_federation_peer",
      kind: "federation-peer",
      label: "AWENET Federation peer manifest digest",
      enabled: params.activeMirrors.federationReady
    }
  ];

  let mirrorsWritten = 0;
  for (const m of mirrorTargets) {
    if (!m.enabled) continue;
    const mirrorPath = `admin_anchors/founder/mirrors/${m.id}`;
    try {
      const mRef = doc(db, "admin_anchors", "founder", "mirrors", m.id);
      const mSnap = await getDoc(mRef);
      if (!mSnap.exists()) {
        await setDoc(mRef, {
          ownerUid: user.uid,
          founderAweId,
          mirrorKind: m.kind,
          mirrorLabel: m.label.slice(0, 120),
          sealChecksum,
          createdAt: serverTimestamp()
        });
        mirrorsWritten++;
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, mirrorPath);
    }
  }

  return {
    ownerUid: user.uid,
    projectId: firebaseConfig.projectId,
    databaseId: firebaseConfig.firestoreDatabaseId,
    sealChecksum,
    mirrorsWritten
  };
}

export async function saveFounderAccountArarat33InFirebase(params: {
  identity: AweIdentity;
  sealChecksum: string;
  passcode: string;
}): Promise<{ founderUid: string; founderAweId: string }> {
  const { db, auth } = ensureFirebase();
  const user = auth.currentUser;
  if (!user || !user.email) {
    throw new Error("Sign in with Google first to store your ararat33 Admin account in Firestore.");
  }
  if (!user.emailVerified || user.email.toLowerCase() !== BOOTSTRAP_ADMIN_EMAIL) {
    throw new Error(`Only verified Founder (${BOOTSTRAP_ADMIN_EMAIL}) can own admin account ${RESERVED_FOUNDER_UID}.`);
  }

  const founderAweId = params.identity.aweId.trim().slice(0, 64);
  const sealChecksum = params.sealChecksum.trim().toLowerCase().slice(0, 128);
  const alias = (params.identity.alias || "Founder").trim().slice(0, 64) || "Founder";
  const bio = (params.identity.bio || "").trim().slice(0, 400);
  const encryptedVault = await encryptFounderVaultEnvelope(params.identity, params.passcode);
  const googleVault = await encryptGoogleVaultEnvelope(params.identity, user.uid);

  const publicKeyJwk: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(params.identity.publicKeyJwk || {}).slice(0, 10)) {
    publicKeyJwk[k] = v;
  }

  // Reserve ararat33 globally in uid_registry (write-once)
  const uidRef = doc(db, "uid_registry", RESERVED_FOUNDER_UID);
  try {
    const uidSnap = await getDoc(uidRef);
    if (!uidSnap.exists()) {
      await setDoc(uidRef, {
        uid: RESERVED_FOUNDER_UID,
        aweId: founderAweId,
        ownerType: "founder",
        reserved: true,
        createdAt: serverTimestamp()
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `uid_registry/${RESERVED_FOUNDER_UID}`);
  }

  // Create or update encrypted Founder account backup permanently bound to ararat33
  const acctRef = doc(db, "admin_accounts", RESERVED_FOUNDER_UID);
  try {
    const acctSnap = await getDoc(acctRef);
    if (!acctSnap.exists()) {
      await setDoc(acctRef, {
        ownerUid: user.uid,
        ownerEmail: user.email,
        founderUid: RESERVED_FOUNDER_UID,
        founderAweId,
        alias,
        bio,
        algorithm: params.identity.algorithm,
        fingerprint: params.identity.fingerprint.slice(0, 64),
        publicKeyJwk,
        encryptedVault,
        googleVault,
        sealChecksum,
        immutableUid: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    } else {
      await setDoc(
        acctRef,
        {
          alias,
          bio,
          encryptedVault,
          googleVault,
          sealChecksum,
          updatedAt: serverTimestamp()
        },
        { merge: true }
      );
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `admin_accounts/${RESERVED_FOUNDER_UID}`);
  }

  return { founderUid: RESERVED_FOUNDER_UID, founderAweId };
}

export async function restoreFounderAccountArarat33FromFirebase(
  passcode: string
): Promise<AweIdentity & { uid: string }> {
  const { db, auth } = ensureFirebase();
  const user = auth.currentUser;
  if (!user || !user.email) {
    throw new Error("Sign in with Google first to restore ararat33 Admin from Firestore.");
  }
  if (!user.emailVerified || user.email.toLowerCase() !== BOOTSTRAP_ADMIN_EMAIL) {
    throw new Error(`Only verified Founder (${BOOTSTRAP_ADMIN_EMAIL}) can restore Admin ${RESERVED_FOUNDER_UID}.`);
  }

  const acctRef = doc(db, "admin_accounts", RESERVED_FOUNDER_UID);
  let snap;
  try {
    snap = await getDoc(acctRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `admin_accounts/${RESERVED_FOUNDER_UID}`);
  }
  if (!snap.exists()) {
    throw new Error(
      `No ararat33 Admin vault is saved in Firestore yet. Sign in as Founder first and click "Save ararat33 in Firestore".`
    );
  }
  const data = snap.data() as {
    encryptedVault: EncryptedVaultEnvelope;
    founderUid?: string;
    alias?: string;
    bio?: string;
  };
  const restored = await decryptFounderVaultEnvelope(data.encryptedVault, passcode);
  return {
    ...restored,
    uid: RESERVED_FOUNDER_UID,
    alias: data.alias || restored.alias,
    bio: data.bio ?? restored.bio
  };
}

export async function deriveKeyFromGoogleUid(userUid: string): Promise<CryptoKey> {
  const seed = `${userUid}:${BOOTSTRAP_ADMIN_EMAIL}:awenet_founder_v1`;
  const km = await crypto.subtle.importKey("raw", toAb(enc.encode(seed)), "PBKDF2", false, ["deriveKey"]);
  const fixedSalt = enc.encode("awenet_google_founder_salt_v1");
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: toAb(fixedSalt), iterations: 100_000, hash: "SHA-256" },
    km,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function encryptGoogleVaultEnvelope(identity: AweIdentity, userUid: string): Promise<EncryptedVaultEnvelope> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKeyFromGoogleUid(userUid);
  const payload = JSON.stringify({
    v: 1,
    aweId: identity.aweId,
    uid: RESERVED_FOUNDER_UID,
    alias: identity.alias,
    bio: identity.bio,
    algorithm: identity.algorithm,
    publicKeyJwk: identity.publicKeyJwk,
    privateKeyJwk: identity.privateKeyJwk,
    fingerprint: identity.fingerprint,
    createdAt: identity.createdAt
  });
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv: toAb(iv) }, key, toAb(enc.encode(payload)));
  return {
    alg: "AES-256-GCM",
    kdf: "PBKDF2-SHA256",
    iterations: 100_000,
    salt: bytesToB64(enc.encode("awenet_google_founder_salt_v1")),
    iv: bytesToB64(iv),
    ciphertext: bytesToB64(new Uint8Array(encrypted))
  };
}

export async function decryptGoogleVaultEnvelope(
  envelope: EncryptedVaultEnvelope,
  userUid: string
): Promise<AweIdentity & { uid: string }> {
  const iv = b64ToBytes(envelope.iv);
  const cipher = b64ToBytes(envelope.ciphertext);
  const key = await deriveKeyFromGoogleUid(userUid);
  const plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv: toAb(iv) }, key, toAb(cipher));
  const parsed = JSON.parse(dec.decode(plainBuf)) as {
    aweId: string;
    uid?: string;
    alias: string;
    bio?: string;
    algorithm: KeyAlgorithm;
    publicKeyJwk: JsonWebKey;
    privateKeyJwk: JsonWebKey;
    fingerprint: string;
    createdAt: number;
  };
  return {
    aweId: parsed.aweId,
    uid: RESERVED_FOUNDER_UID,
    alias: parsed.alias || "Founder",
    bio: parsed.bio || "",
    algorithm: parsed.algorithm === "Ed25519" ? "Ed25519" : "ECDSA-P256",
    publicKeyJwk: parsed.publicKeyJwk,
    privateKeyJwk: parsed.privateKeyJwk,
    fingerprint: parsed.fingerprint,
    createdAt: parsed.createdAt,
    isFounderProfile: true,
    devices: []
  };
}

export async function restoreFounderAccountWithGoogleOnly(
  user: User
): Promise<(AweIdentity & { uid: string }) | null> {
  if (!user || !user.email) return null;
  if (!user.emailVerified || user.email.toLowerCase() !== BOOTSTRAP_ADMIN_EMAIL) {
    throw new Error(`Only verified Founder (${BOOTSTRAP_ADMIN_EMAIL}) can restore Admin ${RESERVED_FOUNDER_UID}.`);
  }
  const { db } = ensureFirebase();
  const acctRef = doc(db, "admin_accounts", RESERVED_FOUNDER_UID);
  let snap;
  try {
    snap = await getDoc(acctRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `admin_accounts/${RESERVED_FOUNDER_UID}`);
    return null;
  }
  if (!snap.exists()) return null;
  const data = snap.data() as {
    googleVault?: EncryptedVaultEnvelope;
    founderUid?: string;
    alias?: string;
    bio?: string;
  };
  if (data.googleVault) {
    try {
      const restored = await decryptGoogleVaultEnvelope(data.googleVault, user.uid);
      return {
        ...restored,
        uid: RESERVED_FOUNDER_UID,
        alias: data.alias || restored.alias,
        bio: data.bio ?? restored.bio
      };
    } catch {
      return null;
    }
  }
  return null;
}

