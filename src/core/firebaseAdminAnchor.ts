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

export const BOOTSTRAP_ADMIN_EMAIL = "araratavetisyan777999@gmail.com";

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
  mirrors: FirebaseMirrorReceiptView[];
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
  const mirrors: FirebaseMirrorReceiptView[] = [];
  const currentUser = auth.currentUser;
  const isVerifiedAdminUser = Boolean(
    currentUser &&
      currentUser.emailVerified &&
      currentUser.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL
  );

  if (isVerifiedAdminUser && currentUser) {
    try {
      const vaultSnap = await getDoc(doc(db, "admin_vault", "founder"));
      privateVaultAnchored = vaultSnap.exists();
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, "admin_vault/founder");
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
