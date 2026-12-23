import { useCallback, useEffect, useState } from "react";
import type { User } from "firebase/auth";
import {
  CheckCircle2,
  Cloud,
  Copy,
  Database,
  Flame,
  HardDrive,
  Lock,
  LogOut,
  Network,
  RefreshCw,
  ShieldAlert,
  ShieldCheck
} from "lucide-react";
import { useAwenet } from "../../context/AwenetContext";
import {
  BOOTSTRAP_ADMIN_EMAIL,
  loadFirebaseFounderSnapshot,
  RESERVED_FOUNDER_UID,
  saveFounderAccountArarat33InFirebase,
  sealFounderAnchorForeverInFirebase,
  signInAdminWithGoogle,
  signOutAdminGoogle,
  subscribeAdminFirebaseAuth,
  type FirebaseFounderSnapshot
} from "../../core/firebaseAdminAnchor";

export function AdminImmutableAnchorCard({
  isFounder,
  isHy = false,
  compact = false
}: {
  isFounder: boolean;
  isHy?: boolean;
  compact?: boolean;
}) {
  const {
    identity,
    localKeypair,
    adminStatus,
    lockFounderForever,
    recordServerFirebaseAnchorReceipt,
    notify
  } = useAwenet();

  const [fbUser, setFbUser] = useState<User | null>(null);
  const [fbSnap, setFbSnap] = useState<FirebaseFounderSnapshot | null>(null);
  const [loadingFb, setLoadingFb] = useState(false);
  const [sealing, setSealing] = useState(false);
  const [savingVault, setSavingVault] = useState(false);
  const [vaultPasscode, setVaultPasscode] = useState("");
  const [authBusy, setAuthBusy] = useState(false);

  const refreshFirebase = useCallback(async () => {
    setLoadingFb(true);
    try {
      const snap = await loadFirebaseFounderSnapshot();
      setFbSnap(snap);
    } catch {
      // ignore transient network failures
    } finally {
      setLoadingFb(false);
    }
  }, []);

  useEffect(() => {
    const unsub = subscribeAdminFirebaseAuth(u => {
      setFbUser(u);
      void refreshFirebase();
    });
    return unsub;
  }, [refreshFirebase]);

  const serverAnchor = adminStatus?.anchor || null;
  const serverMirrors = adminStatus?.mirrors || {
    sqlitePrimary: false,
    diskVault: false,
    backupArchive: false,
    federationReady: false
  };
  const serverChecksum = serverAnchor?.sealChecksum || "";
  const fbChecksum = fbSnap?.anchor?.sealChecksum || adminStatus?.firebaseAnchor?.sealChecksum || "";
  const firebaseAnchored = Boolean(fbSnap?.anchored || adminStatus?.firebaseAnchor);
  const checksumMatch = Boolean(
    serverChecksum && fbChecksum && serverChecksum.toLowerCase() === fbChecksum.toLowerCase()
  );
  const isBootstrapUser = Boolean(
    fbUser && fbUser.emailVerified && fbUser.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL
  );

  const handleGoogleSignIn = async () => {
    setAuthBusy(true);
    try {
      const user = await signInAdminWithGoogle();
      if (user.email?.toLowerCase() !== BOOTSTRAP_ADMIN_EMAIL) {
        notify(`Signed in as ${user.email}, but only ${BOOTSTRAP_ADMIN_EMAIL} is authorized to seal Admin in Firebase.`);
      } else {
        notify(`Authenticated Firebase Bootstrap Founder: ${user.email}`);
      }
      await refreshFirebase();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Google Sign-In failed.");
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSealForeverInFirebase = async () => {
    if (!serverAnchor) {
      notify("Lock Founder Admin on the server first before anchoring in Firebase.");
      return;
    }
    setSealing(true);
    try {
      const primaryNodeHint = typeof window !== "undefined" ? window.location.origin : "awenet-primary-node";
      const result = await sealFounderAnchorForeverInFirebase({
        anchor: serverAnchor,
        primaryNodeHint,
        activeMirrors: serverMirrors
      });
      await recordServerFirebaseAnchorReceipt({
        projectId: result.projectId,
        databaseId: result.databaseId,
        ownerUid: result.ownerUid,
        sealChecksum: result.sealChecksum,
        anchoredAt: Date.now()
      });
      if (localKeypair && vaultPasscode.trim().length >= 4) {
        await saveFounderAccountArarat33InFirebase({
          identity: {
            ...localKeypair,
            alias: identity?.alias || localKeypair.alias,
            bio: identity?.bio || localKeypair.bio
          },
          sealChecksum: result.sealChecksum,
          passcode: vaultPasscode.trim()
        });
        setVaultPasscode("");
      }
      await refreshFirebase();
      notify(
        isHy
          ? `Ադմինի տվյալներն ու ${RESERVED_FOUNDER_UID} հաշիվը ընդմիշտ ամրագրվեցին Firebase-ում։`
          : `Founder Admin (${RESERVED_FOUNDER_UID}) permanently sealed in Firebase Firestore and all server mirrors.`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to anchor Founder in Firebase.");
    } finally {
      setSealing(false);
    }
  };

  const handleSaveArarat33Vault = async () => {
    if (!localKeypair) {
      notify("Local Founder private key is required to encrypt and save ararat33 into Firestore.");
      return;
    }
    if (vaultPasscode.trim().length < 4) {
      notify("Enter a Founder passcode (min 4 chars) to encrypt your ararat33 account vault in Firestore.");
      return;
    }
    setSavingVault(true);
    try {
      const checksum = serverChecksum || fbChecksum || localKeypair.fingerprint.replace(/:/g, "").padEnd(32, "0");
      await saveFounderAccountArarat33InFirebase({
        identity: {
          ...localKeypair,
          alias: identity?.alias || localKeypair.alias,
          bio: identity?.bio || localKeypair.bio
        },
        sealChecksum: checksum,
        passcode: vaultPasscode.trim()
      });
      setVaultPasscode("");
      await refreshFirebase();
      notify(
        isHy
          ? `${RESERVED_FOUNDER_UID} ադմին ակաունտը գաղտնագրված պահվեց Firestore-ում (այլևս երբեք չի կորի)։`
          : `Admin account "${RESERVED_FOUNDER_UID}" encrypted & permanently stored in Firestore (never lost across resets).`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not save ararat33 account to Firestore.");
    } finally {
      setSavingVault(false);
    }
  };

  const copyChecksum = async () => {
    const target = serverChecksum || fbChecksum;
    if (!target) return;
    try {
      await navigator.clipboard.writeText(target);
      notify("Seal checksum copied.");
    } catch {
      notify("Clipboard unavailable.");
    }
  };

  const mirrorCards = [
    {
      id: "firebase",
      title: isHy ? "Firebase Firestore Ամպ" : "Firebase Firestore Cloud",
      sub: fbSnap?.projectId ? `${fbSnap.projectId} · write-once` : "Write-once rules",
      active: firebaseAnchored,
      icon: Flame
    },
    {
      id: "sqlite",
      title: isHy ? "Հիմնական SQLite Trigger" : "Primary SQLite Triggers",
      sub: "founder_lock + immutable triggers",
      active: serverMirrors.sqlitePrimary,
      icon: Database
    },
    {
      id: "vault",
      title: isHy ? "Սերվերի Read-Only Vault" : "Server Disk Vault (0444)",
      sub: "data/admin-vault/founder-seal.json",
      active: serverMirrors.diskVault,
      icon: HardDrive
    },
    {
      id: "backup",
      title: isHy ? "Backup Պահեստի Կնիք" : "Backup Archive Seal (0444)",
      sub: "data/backups/founder-immutable-seal.json",
      active: serverMirrors.backupArchive,
      icon: Lock
    },
    {
      id: "federation",
      title: isHy ? "Ցանցային Ֆեդերացիա" : "Federation Peer Digest",
      sub: "/api/federation/info adminAnchor",
      active: serverMirrors.federationReady,
      icon: Network
    }
  ];

  return (
    <section
      data-testid="admin-immutable-anchor-card"
      className="rounded-xl border border-[#DFC07A]/35 bg-[#111924] p-5 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex-1 min-w-[260px] space-y-1">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
            <Cloud className="h-4 w-4 text-[#DFC07A] shrink-0" />
            <span>
              {isHy
                ? "Ադմինի անփոփոխ պահոց (Firebase + Բազմակի Հայելիներ)"
                : "Immutable Admin Vault (Firebase + Multi-Mirror Anchors)"}
            </span>
          </div>
          <p className="text-xs text-[#8FA2B7]">
            {isHy
              ? "Միակ Ադմինի ինքնությունն ու կնիքը պահվում են Firebase-ում (գրվում է մեկ անգամ, այլևս չի փոխվում) և 4 այլ սերվերային/ֆայլային պահոցներում։ Մնացած բոլոր NETER-ների տվյալները մնում են ցանցի սերվերների վրա։"
              : "The Founder Admin seal is write-once anchored in Firebase Firestore plus 4 redundant server vaults & federation mirrors. All regular NETERs, files, ledger & sites stay on AWENET network servers."}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void refreshFirebase()}
          disabled={loadingFb}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#2A3A4F] bg-[#0D141D] px-3 py-1.5 text-xs text-[#ECF1F7] hover:border-[#DFC07A]/60 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loadingFb ? "animate-spin" : ""}`} />
          {isHy ? "Ստուգել կապը" : "Verify Anchors"}
        </button>
      </div>

      {/* Integrity & Architecture Split */}
      {adminStatus?.anchorIntegrityOk === false && (
        <div className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-200">
          <ShieldAlert className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
          <span>{adminStatus.anchorMismatchReason || "Admin seal integrity mismatch detected between mirrors."}</span>
        </div>
      )}

      {/* 5 Mirror Vault Status Grid */}
      <div className={`grid gap-2.5 sm:grid-cols-2 ${compact ? "lg:grid-cols-3 xl:grid-cols-5" : "lg:grid-cols-3 xl:grid-cols-5"}`}>
        {mirrorCards.map(m => {
          const Icon = m.icon;
          return (
            <div
              key={m.id}
              className={`min-w-0 overflow-hidden rounded-lg border px-3 py-2.5 text-xs ${
                m.active
                  ? "border-[#4EC49F]/40 bg-[#0D141D]"
                  : "border-[#223042] bg-[#0A0F16]"
              }`}
            >
              <div className="flex min-w-0 items-center justify-between gap-2">
                <span className="inline-flex min-w-0 flex-1 items-center gap-1.5 font-semibold text-[#ECF1F7]">
                  <Icon className={`h-3.5 w-3.5 shrink-0 ${m.active ? "text-[#4EC49F]" : "text-[#7E92A8]"}`} />
                  <span className="truncate">{m.title}</span>
                </span>
                {m.active ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#4EC49F] shrink-0" />
                ) : (
                  <span className="h-2 w-2 rounded-full bg-amber-400/70 shrink-0" />
                )}
              </div>
              <div className="mt-1 truncate font-mono text-[10.5px] text-[#7E92A8]">{m.sub}</div>
            </div>
          );
        })}
      </div>

      {/* Cryptographic Seal Checksum + Proof */}
      {(serverChecksum || fbChecksum) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#223042] bg-[#0D141D] px-3.5 py-2.5 text-xs">
          <div className="min-w-0 space-y-0.5">
            <div className="text-[11px] text-[#7E92A8]">
              {isHy ? "Ադմինի անփոփոխ SHA-256 կնիք" : "Immutable Founder SHA-256 Seal Checksum"}
              {firebaseAnchored && (
                <span className={`ml-2 font-semibold ${checksumMatch ? "text-[#4EC49F]" : "text-amber-300"}`}>
                  {checksumMatch
                    ? isHy
                      ? "· Firebase ↔ Սերվեր 100% Համընկնում է"
                      : "· Firebase ↔ Server 100% Verified"
                    : "· Pending cross-check"}
                </span>
              )}
            </div>
            <div className="truncate font-mono text-[11px] text-[#DFC07A]">
              {serverChecksum || fbChecksum}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void copyChecksum()}
            className="inline-flex items-center gap-1 rounded border border-[#2A3A4F] px-2.5 py-1 text-[11px] text-[#ECF1F7] hover:border-[#DFC07A]"
          >
            <Copy className="h-3 w-3" />
            {isHy ? "Պատճենել" : "Copy"}
          </button>
        </div>
      )}

      {/* Founder Interactive Seal Controls */}
      {isFounder && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#1E2C3D] bg-[#0A0F16] px-4 py-3 text-xs">
          <div className="space-y-1">
            {!adminStatus?.founderLocked ? (
              <div className="text-[#9EB0C3]">
                {isHy
                  ? "Քայլ 1․ Նախ փակեք Հիմնադրի կողպումը սերվերի վրա, ապա ամրագրեք Firebase-ում։"
                  : "Step 1: Seal Founder locally on the server first before writing to Firebase."}
              </div>
            ) : firebaseAnchored && checksumMatch ? (
              <div className="flex items-center gap-2 text-[#4EC49F] font-medium">
                <ShieldCheck className="h-4 w-4 shrink-0" />
                <span>
                  {isHy
                    ? `Firebase Anchor-ը մշտապես փակված է (${fbSnap?.projectId || adminStatus?.firebaseAnchor?.projectId}) — փոփոխել կամ ջնջել անհնար է։`
                    : `Firebase Anchor permanently sealed (${fbSnap?.projectId || adminStatus?.firebaseAnchor?.projectId}) — immutable forever.`}
                </span>
              </div>
            ) : fbUser ? (
              <div className="text-[#9EB0C3]">
                {isBootstrapUser ? (
                  <>
                    {isHy ? "Մուտք գործված է որպես Հիմնադիր՝ " : "Google Admin verified: "}
                    <span className="font-mono text-[#ECF1F7]">{fbUser.email}</span>
                  </>
                ) : (
                  <span className="text-amber-300">
                    {isHy
                      ? `Սխալ հաշիվ (${fbUser.email})․ Firebase-ում կնքելու համար մուտք գործեք ${BOOTSTRAP_ADMIN_EMAIL} հասցեով։`
                      : `Signed in as ${fbUser.email}. Use Bootstrap Founder (${BOOTSTRAP_ADMIN_EMAIL}) to anchor.`}
                  </span>
                )}
              </div>
            ) : (
              <div className="text-[#9EB0C3]">
                {isHy
                  ? `Մուտք գործեք Google-ով (${BOOTSTRAP_ADMIN_EMAIL}), որպեսզի Ադմինի տվյալները ընդմիշտ գրվեն Firebase-ում։`
                  : `Sign in with Google (${BOOTSTRAP_ADMIN_EMAIL}) to permanently seal Founder Admin in Firebase.`}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!adminStatus?.founderLocked ? (
              <button
                type="button"
                onClick={() => void lockFounderForever()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#DFC07A] px-3.5 py-2 text-xs font-semibold text-[#0D141D]"
              >
                <Lock className="h-3.5 w-3.5" />
                {isHy ? "Փակել սերվերում" : "Lock Locally First"}
              </button>
            ) : !fbUser ? (
              <button
                type="button"
                disabled={authBusy}
                onClick={() => void handleGoogleSignIn()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#DFC07A] px-3.5 py-2 text-xs font-semibold text-[#0D141D] disabled:opacity-60"
              >
                <Flame className="h-3.5 w-3.5" />
                {authBusy
                  ? isHy
                    ? "Մուտք…"
                    : "Signing in…"
                  : isHy
                    ? "Մուտք Google Firebase"
                    : "Connect Google Firebase"}
              </button>
            ) : (
              <>
                {isBootstrapUser && (
                  <button
                    type="button"
                    disabled={sealing}
                    onClick={() => void handleSealForeverInFirebase()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#4EC49F] px-3.5 py-2 text-xs font-semibold text-[#09121A] hover:bg-[#64D4B0] disabled:opacity-60"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    {sealing
                      ? isHy
                        ? "Ամրագրվում է…"
                        : "Sealing…"
                      : firebaseAnchored
                        ? isHy
                          ? "Սինքրոնիզացնել հայելիները"
                          : "Sync Firebase Mirrors"
                        : isHy
                          ? "Ամրագրել Firebase-ում Ընդմիշտ"
                          : "Seal Forever in Firebase"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void signOutAdminGoogle()}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#2A3A4F] px-3 py-2 text-xs text-[#9EB0C3] hover:text-[#ECF1F7]"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  {isHy ? "Ելք" : "Sign Out"}
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Permanent ararat33 Founder Account Vault & Global UID Reservation in Firestore */}
      {isFounder && (
        <div className="rounded-lg border border-[#DFC07A]/30 bg-[#0A0F16] px-4 py-3.5 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <div className="font-semibold text-[#F3F7FC]">
                {isHy
                  ? `Մշտական Ադմին Հաշիվ (${RESERVED_FOUNDER_UID}) — Firestore Պահոց`
                  : `Permanent Admin Account (${RESERVED_FOUNDER_UID}) — Firestore Cross-Server Vault`}
              </div>
              <p className="text-[11px] text-[#8FA2B7]">
                {isHy
                  ? `Գրանցում է ${RESERVED_FOUNDER_UID} եզակի ID-ն և ձեր գաղտնագրված ադմին բանալիները Firestore-ում, որպեսզի սերվերի մաքրումից կամ սարքի փոփոխումից հետո միշտ մուտք գործեք նույն ${RESERVED_FOUNDER_UID} ադմինով։`
                  : `Stores your AES-256-GCM encrypted Founder identity and reserves permanent ID "${RESERVED_FOUNDER_UID}" in Firestore so you can always restore & enter Admin on any server or device.`}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 font-mono text-[10.5px]">
              <span
                className={`rounded px-2 py-0.5 border ${
                  fbSnap?.ararat33ReservedInFirestore
                    ? "border-[#4EC49F]/40 bg-[#4EC49F]/10 text-[#4EC49F]"
                    : "border-[#2A3A4F] bg-[#111924] text-[#8FA2B7]"
                }`}
              >
                {fbSnap?.ararat33ReservedInFirestore ? `${RESERVED_FOUNDER_UID} Reserved ✓` : `${RESERVED_FOUNDER_UID} Pending`}
              </span>
              <span
                className={`rounded px-2 py-0.5 border ${
                  fbSnap?.adminAccountSaved
                    ? "border-[#4EC49F]/40 bg-[#4EC49F]/10 text-[#4EC49F]"
                    : "border-[#2A3A4F] bg-[#111924] text-[#8FA2B7]"
                }`}
              >
                {fbSnap?.adminAccountSaved ? "Firestore Vault Saved ✓" : "Vault Not Synced"}
              </span>
            </div>
          </div>

          {isBootstrapUser && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <input
                type="password"
                value={vaultPasscode}
                onChange={e => setVaultPasscode(e.target.value)}
                placeholder={
                  isHy
                    ? "Ադմինի գաղտնաբառը Firestore-ում պահելու համար (4+ նիշ)…"
                    : "Founder passcode to encrypt Firestore ararat33 backup (min 4 chars)…"
                }
                className="min-w-[230px] flex-1 rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-1.5 text-xs text-[#ECF1F7]"
              />
              <button
                type="button"
                disabled={savingVault || vaultPasscode.trim().length < 4}
                onClick={() => void handleSaveArarat33Vault()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#DFC07A] px-3.5 py-1.5 text-xs font-semibold text-[#0D141D] hover:bg-[#EBD296] disabled:opacity-50"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                {savingVault
                  ? isHy
                    ? "Պահվում է…"
                    : "Saving…"
                  : fbSnap?.adminAccountSaved
                    ? isHy
                      ? `Թարմացնել ${RESERVED_FOUNDER_UID}-ն Firestore-ում`
                      : `Update ${RESERVED_FOUNDER_UID} in Firestore`
                    : isHy
                      ? `Գրանցել ${RESERVED_FOUNDER_UID}-ն Firestore-ում`
                      : `Save ${RESERVED_FOUNDER_UID} Admin in Firestore`}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
