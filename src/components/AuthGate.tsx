import React, { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  FileKey2,
  Fingerprint,
  KeyRound,
  Lock,
  Shield,
  ShieldCheck,
  Trash2,
  Upload,
  Users
} from "lucide-react";
import heroMeshImg from "../assets/images/awenet_hero_mesh_1797702336195.jpg";
import { useAwenet } from "../context/AwenetContext";
import { inspectKeyfile, shortId } from "../core/crypto";
import { apiRequest } from "../core/api";
import { evaluatePasscodeStrength, RESERVED_FOUNDER_UID } from "../core/localAccountVault";
import { inspectNeterBundle } from "../core/neterBundle";
import {
  BOOTSTRAP_ADMIN_EMAIL,
  loadFirebaseFounderSnapshot,
  signInAdminWithGoogle,
  subscribeAdminFirebaseAuth
} from "../core/firebaseAdminAnchor";
import { PWAInstallButton } from "./PWAInstallButton";
import { AtmosphereCanvas } from "./AtmosphereCanvas";
import { SurfaceModeSwitch } from "./SurfaceModeSwitch";
import { AwenetAnimatedLogo } from "./AwenetAnimatedLogo";

export function AuthGate() {
  const {
    localKeypair,
    health,
    networkOffline,
    lockIntegrityError,
    clearDeviceFounderSeal,
    retryNetwork,
    appearance,
    setActiveModule,
    registerWithNewKey,
    signInWithStoredKey,
    signInWithPasscode,
    signInWithBiometric,
    signInFounderWithGoogle,
    restoreFounderFromFirebase,
    bootstrapNewFounderArarat33,
    localAccounts,
    biometricCaps,
    forgetLocalKey,
    importVaultAndLogin,
    importPortableNeterBundle
  } = useAwenet();
  const [mode, setMode] = useState<"register" | "passcode" | "keyfile">(
    localKeypair || localAccounts.length > 0 ? "passcode" : "register"
  );
  const [alias, setAlias] = useState(localKeypair?.alias || "");
  const [bio, setBio] = useState("");
  const [netsklPass, setNetsklPass] = useState("");
  const [optPasscode, setOptPasscode] = useState("");
  const [showOptPass, setShowOptPass] = useState(false);

  // Admin Portal state (3 independent 100% sufficient methods)
  const [adminTab, setAdminTab] = useState<"google" | "passcode" | "keyfile">("google");
  const [adminPasscode, setAdminPasscode] = useState("");
  const [showAdminPasscode, setShowAdminPasscode] = useState(false);

  // Passcode login state
  const [pcIdentifier, setPcIdentifier] = useState(localKeypair?.alias || "");
  const [pcSecret, setPcSecret] = useState("");
  const [showPcSecret, setShowPcSecret] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [selectedLocalAweId, setSelectedLocalAweId] = useState<string | undefined>(undefined);

  // Public founder status (no private AWE-ID leaked)
  const [publicAdmin, setPublicAdmin] = useState<{
    founderLocked: boolean;
    founderExists?: boolean;
    needsFounderClaim: boolean;
  } | null>(null);
  const [adminIntent, setAdminIntent] = useState(false);

  // Live uniqueness check for Display Alias
  const [aliasStatus, setAliasStatus] = useState<"idle" | "checking" | "available" | "taken">("idle");

  // Universal keyfile import state (.netskl, .netskl.json, .json, or pasted JSON)
  const [selectedFileName, setSelectedFileName] = useState("");
  const [keyfileText, setKeyfileText] = useState("");
  const [showPaste, setShowPaste] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [importPassphrase, setImportPassphrase] = useState("");

  const [busy, setBusy] = useState(false);
  const [confirmSealReset, setConfirmSealReset] = useState(false);
  const [founderPassRestore, setFounderPassRestore] = useState("");
  const [founderCreateAlias, setFounderCreateAlias] = useState("Ararat");
  const [fbGoogleEmail, setFbGoogleEmail] = useState<string | null>(null);
  const [fbGoogleVerified, setFbGoogleVerified] = useState(false);
  const [fbAdminSaved, setFbAdminSaved] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const unsub = subscribeAdminFirebaseAuth(u => {
      setFbGoogleEmail(u?.email || null);
      const ok = Boolean(u?.emailVerified && u.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL);
      setFbGoogleVerified(ok);
      if (ok) {
        loadFirebaseFounderSnapshot()
          .then(snap => setFbAdminSaved(snap.adminAccountSaved))
          .catch(() => setFbAdminSaved(null));
      } else {
        setFbAdminSaved(null);
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    apiRequest<{ founderLocked: boolean; founderExists?: boolean; needsFounderClaim: boolean }>(
      "GET",
      "/api/auth/public-status"
    )
      .then(st => {
        setPublicAdmin(st);
        try {
          if (st.founderLocked || st.founderExists) {
            window.localStorage.setItem("awenet.security.founderLockedSeal", "1");
          }
        } catch {
          // ignore
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const clean = alias.trim();
    if (mode !== "register" || clean.length < 2) {
      setAliasStatus("idle");
      return;
    }
    if (clean.toLowerCase() === RESERVED_FOUNDER_UID) {
      setAliasStatus("taken");
      return;
    }
    setAliasStatus("checking");
    const timer = window.setTimeout(() => {
      apiRequest<{ aliasAvailable: boolean }>("GET", `/api/auth/check-availability?alias=${encodeURIComponent(clean)}`)
        .then(res => setAliasStatus(res.aliasAvailable ? "available" : "taken"))
        .catch(() => setAliasStatus("idle"));
    }, 280);
    return () => window.clearTimeout(timer);
  }, [alias, mode]);

  const detected = keyfileText.trim() ? inspectKeyfile(keyfileText.trim()) : null;

  const maybeOpenAdmin = () => {
    if (adminIntent) setActiveModule("governance");
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (aliasStatus === "taken") {
      setError("This Display Alias is already registered by another operator. Please choose a unique alias.");
      return;
    }
    if (optPasscode.trim() && optPasscode.trim().length < 4) {
      setError("Quick passcode must be at least 4 characters.");
      return;
    }
    setBusy(true);
    try {
      await registerWithNewKey(alias.trim() || "Operator", bio, {
        netsklPassphrase: netsklPass.trim() || undefined,
        optionalPasscode: optPasscode.trim() || undefined
      });
      maybeOpenAdmin();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registration failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleSignIn = async () => {
    setError("");
    setBusy(true);
    try {
      await signInWithStoredKey();
      maybeOpenAdmin();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not authenticate stored key. Restore your .netskl/.json keyfile or sign in with passcode."
      );
    } finally {
      setBusy(false);
    }
  };

  const handlePasscodeLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pcIdentifier.trim() || !pcSecret) {
      setError("Enter your UID, Alias, or AWE-ID and your passcode.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      await signInWithPasscode(pcIdentifier.trim(), pcSecret);
      maybeOpenAdmin();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Passcode sign-in failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleBiometricLogin = async (targetAweId?: string) => {
    setError("");
    setBusy(true);
    try {
      await signInWithBiometric(targetAweId);
      maybeOpenAdmin();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Fingerprint / Passkey verification failed.");
    } finally {
      setBusy(false);
    }
  };

  const optStrength = evaluatePasscodeStrength(optPasscode);

  const loadKeyfileObject = async (file: File) => {
    setError("");
    try {
      const text = await file.text();
      setSelectedFileName(file.name);
      setKeyfileText(text);
      const nb = inspectNeterBundle(text.trim());
      if (nb.kind === "neter-bundle") return;
      const info = inspectKeyfile(text.trim());
      if (info.kind === "invalid") {
        setError("This file is not a valid AWENET NET .netpack, .netskl, or JSON identity file.");
      }
    } catch {
      setError("Could not read selected file.");
    }
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = keyfileText.trim();
    if (!raw) {
      fileRef.current?.click();
      return;
    }
    const nb = inspectNeterBundle(raw);
    if (nb.kind === "neter-bundle") {
      if (!importPassphrase.trim()) {
        setError("Enter the passphrase used to encrypt this .netpack NETER vault.");
        return;
      }
      setError("");
      setBusy(true);
      try {
        await importPortableNeterBundle(raw, importPassphrase.trim());
        maybeOpenAdmin();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not decrypt .netpack vault.");
      } finally {
        setBusy(false);
      }
      return;
    }
    const info = inspectKeyfile(raw);
    if (info.kind === "invalid") {
      setError("This file is not a valid AWENET NET .netpack, .netskl, or JSON keyfile.");
      return;
    }
    if (info.encrypted && !importPassphrase.trim()) {
      setError("Enter the secret passphrase used when this keyfile was created.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      await importVaultAndLogin(raw, importPassphrase.trim(), alias || "NETER");
      maybeOpenAdmin();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not decrypt keyfile. Check passphrase and file.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-[#0A0F16] text-[#ECF1F7] flex items-center justify-center p-5 pt-20 sm:pt-5 relative overflow-x-hidden">
      <div className="aw-liquid-backdrop" aria-hidden="true">
        <div className="aw-liquid-orb aw-liquid-orb-1" />
        <div className="aw-liquid-orb aw-liquid-orb-2" />
        <div className="aw-liquid-orb aw-liquid-orb-3" />
      </div>
      <AtmosphereCanvas />

      <div className="absolute right-5 top-5 z-20 flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => {
            setAdminIntent(v => !v);
            setError("");
          }}
          className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
            adminIntent
              ? "border-[#DFC07A] bg-[#DFC07A] text-[#0B1017]"
              : "border-[#DFC07A]/50 bg-[#111924] text-[#DFC07A] hover:bg-[#192434]"
          }`}
        >
          {adminIntent ? <Users className="h-3.5 w-3.5" /> : <Shield className="h-3.5 w-3.5" />}
          <span>{adminIntent ? "Sovereign User Mode" : "Admin Login"}</span>
        </button>
        <PWAInstallButton compact label="Install App" />
        <SurfaceModeSwitch compact />
      </div>

      <div className="relative z-10 grid w-full max-w-4xl grid-cols-1 overflow-hidden rounded-2xl border border-[#223042] bg-[#111924] lg:grid-cols-12 shadow-xl">
        {/* Visual Side */}
        <div className="relative min-h-[240px] bg-slate-950 lg:col-span-5 flex flex-col justify-between overflow-hidden">
          <img
            src={heroMeshImg}
            alt="AWENET cryptographic mesh sculpture"
            referrerPolicy="no-referrer"
            className="aw-hero-kenburns absolute inset-0 h-full w-full object-cover opacity-80"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/45 to-black/15" />
          <div className="relative z-10 flex items-center gap-3 p-7">
            <AwenetAnimatedLogo
              size="md"
              showWordmark
              wordmarkClassName="text-white"
              badgeClassName="border-amber-200/45 bg-amber-300/15 text-[#F5D98B]"
            />
          </div>
          <div className="relative z-10 p-7 space-y-2.5">
            <h1 className="font-display text-2xl font-bold leading-tight text-white">
              {adminIntent
                ? `AWENET — Single-Admin Immutable Authority (${RESERVED_FOUNDER_UID})`
                : "AWENET NET — Sovereign Identity & Portable Vault for Every NETER."}
            </h1>
            <p className="text-xs leading-relaxed text-white/80">
              {adminIntent
                ? "Cryptographically sealed Founder Admin access via Google (1-Click), Passcode, or Keyfile."
                : (appearance.tagline || "100% server-free NETER profiles, .netpack cross-device vaults, Passcode & Fingerprint unlock.")}
            </p>
            {publicAdmin && (
              <div className="inline-flex items-center gap-1.5 rounded-full bg-black/45 px-2.5 py-1 text-[11px] text-white/90 border border-white/15">
                <Shield className="h-3 w-3 text-[#DFC07A]" />
                <span>
                  {lockIntegrityError
                    ? "Lock Integrity Alert — Unsealed Node"
                    : publicAdmin.founderLocked
                      ? "Admin Locked Permanently"
                      : publicAdmin.needsFounderClaim
                        ? "Admin Unclaimed — Sign in to Claim"
                        : "Admin Protected"}
                </span>
              </div>
            )}
            {health && (
              <p className="pt-1 font-mono text-[11px] text-white/65">
                AWENET {health.version || "1.0.0"} · {health.database} · {health.counts.identities} identities · {health.counts.nodes} nodes
              </p>
            )}
          </div>
        </div>

        {/* Auth Form Side */}
        <div className="p-7 lg:p-9 lg:col-span-7 space-y-5">
          {networkOffline && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#DFC07A]/40 bg-[#DFC07A]/10 px-3.5 py-2.5 text-xs text-[#DFC07A]">
              <span>Local-First Sovereign Mode — create accounts, sign in with UID/Passcode/Fingerprint, and manage your profile with zero server needed. Admin stays strictly locked.</span>
              <button
                type="button"
                onClick={() => void retryNetwork()}
                className="rounded-lg bg-[#DFC07A]/20 px-2.5 py-1 text-[11px] font-semibold hover:bg-[#DFC07A]/30"
              >
                Retry
              </button>
            </div>
          )}
          {!networkOffline && lockIntegrityError && (
            <div className="rounded-xl border border-[#DFC07A]/50 bg-[#DFC07A]/10 px-3.5 py-2.5 text-xs text-[#DFC07A] space-y-2">
              <div>
                <strong>Founder Lock Integrity Alert:</strong> This device previously verified a sealed Founder Admin, but the current server is fresh. Click Google Verify or Reset Stale Device Seal below to unlock Admin claiming.
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    setError("");
                    try {
                      const u = await signInAdminWithGoogle();
                      if (!u.emailVerified || u.email?.toLowerCase() !== BOOTSTRAP_ADMIN_EMAIL) {
                        setError(`Sign in with Founder Google (${BOOTSTRAP_ADMIN_EMAIL}), got ${u.email || "unknown"}.`);
                        return;
                      }
                      await clearDeviceFounderSeal();
                      setConfirmSealReset(false);
                    } catch (err) {
                      setError(err instanceof Error ? err.message : "Google verification failed.");
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#DFC07A] px-2.5 py-1 text-[11px] font-semibold text-[#0D141D] disabled:opacity-50"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Verify Google Founder &amp; Unlock
                </button>
                {!confirmSealReset ? (
                  <button
                    type="button"
                    onClick={() => setConfirmSealReset(true)}
                    className="rounded-lg border border-[#DFC07A]/50 bg-[#0D141D] px-2.5 py-1 text-[11px] font-semibold text-[#DFC07A] hover:bg-[#182231]"
                  >
                    Reset Stale Device Seal (Fresh Server)
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        void clearDeviceFounderSeal();
                        setConfirmSealReset(false);
                      }}
                      className="rounded-lg bg-[#4EC49F] px-2.5 py-1 text-[11px] font-semibold text-[#081216]"
                    >
                      Confirm Reset Seal
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmSealReset(false)}
                      className="rounded-lg border border-[#2B3C52] px-2 py-1 text-[11px] text-[#8FA2B7]"
                    >
                      Cancel
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
          {adminIntent ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2 border-b border-[#223042] pb-3">
                <div>
                  <div className="inline-flex items-center gap-1.5 rounded-full border border-[#DFC07A]/40 bg-[#DFC07A]/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#DFC07A]">
                    <Shield className="h-3 w-3" />
                    Founder Admin Portal ({RESERVED_FOUNDER_UID})
                  </div>
                  <div className="text-xs text-[#92A5B9] mt-1">
                    Single-Admin Authority · Choose any ONE of the 3 methods below. Any one is 100% sufficient on its own.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => { setAdminIntent(false); setError(""); }}
                  className="rounded-lg border border-[#2B3C52] bg-[#0A0F16] px-2.5 py-1 text-[11px] text-[#A7B7C8] hover:text-white"
                >
                  Exit Admin
                </button>
              </div>

              {/* 3 Admin Authentication Methods */}
              <div className="grid grid-cols-3 gap-1.5 rounded-lg border border-[#223042] bg-[#0A0F16] p-1">
                <button
                  type="button"
                  onClick={() => { setAdminTab("google"); setError(""); }}
                  className={`flex items-center justify-center gap-1.5 rounded-md py-2 px-1 text-xs font-semibold transition-all cursor-pointer ${
                    adminTab === "google"
                      ? "bg-[#DFC07A] text-[#0B1017] shadow"
                      : "text-[#A7B7C8] hover:text-[#ECF1F7]"
                  }`}
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>Google (1-Click)</span>
                </button>
                <button
                  type="button"
                  onClick={() => { setAdminTab("passcode"); setError(""); }}
                  className={`flex items-center justify-center gap-1.5 rounded-md py-2 px-1 text-xs font-semibold transition-all cursor-pointer ${
                    adminTab === "passcode"
                      ? "bg-[#DFC07A] text-[#0B1017] shadow"
                      : "text-[#A7B7C8] hover:text-[#ECF1F7]"
                  }`}
                >
                  <Lock className="h-3.5 w-3.5" />
                  <span>Passcode</span>
                </button>
                <button
                  type="button"
                  onClick={() => { setAdminTab("keyfile"); setError(""); }}
                  className={`flex items-center justify-center gap-1.5 rounded-md py-2 px-1 text-xs font-semibold transition-all cursor-pointer ${
                    adminTab === "keyfile"
                      ? "bg-[#DFC07A] text-[#0B1017] shadow"
                      : "text-[#A7B7C8] hover:text-[#ECF1F7]"
                  }`}
                >
                  <FileKey2 className="h-3.5 w-3.5" />
                  <span>Keyfile / File</span>
                </button>
              </div>

              {/* Tab 1: Google (1-Click Standalone) */}
              {adminTab === "google" && (
                <div className="rounded-xl border border-[#DFC07A]/50 bg-gradient-to-b from-[#DFC07A]/15 to-transparent p-5 space-y-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2">
                      <span className="rounded-md bg-[#DFC07A] px-2 py-0.5 text-[10px] font-bold text-[#0D141D] uppercase tracking-wide">
                        1-Click Standalone
                      </span>
                      <span className="text-xs text-[#DFC07A] font-medium">No passcode or file required</span>
                    </div>
                    <p className="text-xs leading-relaxed text-[#D2DEEB]">
                      Sign in with the verified Founder Google Account (<span className="font-mono text-[#DFC07A]">{BOOTSTRAP_ADMIN_EMAIL}</span>).
                      Google sign-in alone is <strong className="text-white">100% sufficient</strong>—even without any passcode, password, or keyfile on this device, it immediately restores your sovereign identity and enters Admin Dashboard.
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      setError("");
                      try {
                        await signInFounderWithGoogle();
                        setActiveModule("governance");
                      } catch (err) {
                        setError(err instanceof Error ? err.message : "Google Admin Sign-In failed.");
                      } finally {
                        setBusy(false);
                      }
                    }}
                    className="w-full flex items-center justify-center gap-2.5 rounded-xl bg-gradient-to-r from-[#DFC07A] via-[#F0DBA0] to-[#DFC07A] py-3 px-4 text-xs font-bold text-[#0D141D] shadow-lg hover:brightness-110 active:scale-[0.99] transition-all disabled:opacity-50 cursor-pointer"
                  >
                    <ShieldCheck className="h-4 w-4" />
                    <span>{busy ? "Signing in with Google…" : `Sign In with Founder Google (${BOOTSTRAP_ADMIN_EMAIL})`}</span>
                  </button>

                  <div className="rounded-lg bg-[#0B1017]/80 border border-[#223042] p-2.5 text-[11px] text-[#8EA3B8] space-y-1">
                    <div className="font-semibold text-[#CBD5E1]">Strict Access Isolation:</div>
                    <div>Only <span className="font-mono text-[#DFC07A]">{BOOTSTRAP_ADMIN_EMAIL}</span> can log in as Admin. Any other Google account will receive an HTTP 403 Access Denied.</div>
                    {fbGoogleEmail && (
                      <div className="pt-1 text-[10px] text-[#4EC49F]">
                        Current device Google user: {fbGoogleEmail} {fbGoogleVerified ? "✓ Verified" : "✗ Unauthorized"}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Tab 2: Founder Passcode */}
              {adminTab === "passcode" && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!adminPasscode.trim()) {
                      setError("Enter the Founder passcode for ararat33.");
                      return;
                    }
                    setError("");
                    setBusy(true);
                    try {
                      await signInWithPasscode(RESERVED_FOUNDER_UID, adminPasscode.trim());
                      setActiveModule("governance");
                    } catch (err) {
                      setError(err instanceof Error ? err.message : "Founder passcode sign-in failed.");
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="space-y-4 rounded-xl border border-[#2B3C52] bg-[#0D141D] p-5"
                >
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-[#DFC07A]">Founder UID (Permanent)</label>
                    <input
                      type="text"
                      readOnly
                      value={RESERVED_FOUNDER_UID}
                      className="w-full rounded-lg border border-[#2A3A4F] bg-[#162130] px-3 py-2 font-mono text-xs text-[#DFC07A] cursor-not-allowed"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-[#ECF1F7]">Founder Passcode</label>
                    <div className="relative">
                      <input
                        type={showAdminPasscode ? "text" : "password"}
                        value={adminPasscode}
                        onChange={(e) => setAdminPasscode(e.target.value)}
                        placeholder="Enter your ararat33 Founder passcode…"
                        className="w-full rounded-lg border border-[#2A3A4F] bg-[#0A0F16] px-3 py-2 pr-10 text-xs text-[#ECF1F7] placeholder-[#61758A] focus:border-[#DFC07A] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowAdminPasscode(!showAdminPasscode)}
                        className="absolute right-2.5 top-2.5 text-[#7E92A8] hover:text-[#ECF1F7]"
                      >
                        {showAdminPasscode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={busy || !adminPasscode.trim()}
                    className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#DFC07A] py-2.5 px-4 text-xs font-bold text-[#0D141D] hover:bg-[#EBD296] disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    <span>{busy ? "Unlocking…" : "Unlock Admin with Passcode"}</span>
                  </button>
                </form>
              )}

              {/* Tab 3: Universal Keyfile */}
              {adminTab === "keyfile" && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const raw = keyfileText.trim();
                    if (!raw) {
                      fileRef.current?.click();
                      return;
                    }
                    const nb = inspectNeterBundle(raw);
                    if (nb.kind === "neter-bundle") {
                      if (!importPassphrase.trim()) {
                        setError("Enter the passphrase used to encrypt this .netpack vault.");
                        return;
                      }
                      setError("");
                      setBusy(true);
                      try {
                        await importPortableNeterBundle(raw, importPassphrase.trim());
                        setActiveModule("governance");
                      } catch (err) {
                        setError(err instanceof Error ? err.message : "Could not decrypt .netpack vault.");
                      } finally {
                        setBusy(false);
                      }
                      return;
                    }
                    const info = inspectKeyfile(raw);
                    if (info.kind === "invalid") {
                      setError("This file is not a valid AWENET identity or keyfile. Content could not be recognized.");
                      return;
                    }
                    if (info.encrypted && !importPassphrase.trim()) {
                      setError("Enter the secret passphrase used when this keyfile was created.");
                      return;
                    }
                    setError("");
                    setBusy(true);
                    try {
                      await importVaultAndLogin(raw, importPassphrase.trim(), "Founder Ararat");
                      setActiveModule("governance");
                    } catch (err) {
                      setError(err instanceof Error ? err.message : "Could not decrypt keyfile. Check passphrase and file.");
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="space-y-4 rounded-xl border border-[#2B3C52] bg-[#0D141D] p-5"
                >
                  <p className="text-xs leading-relaxed text-[#92A5B9]">
                    Upload any Founder backup file (<span className="font-mono text-[#ECF1F7]">.netskl</span>, <span className="font-mono text-[#ECF1F7]">.netpack</span>, <span className="font-mono text-[#ECF1F7]">.json</span>, <span className="font-mono text-[#ECF1F7]">.txt</span>, or any filename). File name does not matter; cryptographic content is auto-inspected.
                  </p>

                  <input
                    ref={fileRef}
                    type="file"
                    accept="*/*"
                    hidden
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (f) void loadKeyfileObject(f);
                    }}
                  />

                  <div
                    onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
                    onDragLeave={() => setDragActive(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragActive(false);
                      const f = e.dataTransfer.files?.[0];
                      if (f) void loadKeyfileObject(f);
                    }}
                    onClick={() => fileRef.current?.click()}
                    className={`cursor-pointer rounded-xl border border-dashed p-5 text-center transition-colors ${
                      dragActive ? "border-[#DFC07A] bg-[#192434]" : "border-[#2B3C52] bg-[#0A0F16] hover:border-[#DFC07A]/60"
                    }`}
                  >
                    {detected && detected.kind !== "invalid" ? (
                      <div className="space-y-1">
                        <CheckCircle2 className="mx-auto h-5 w-5 text-[#4EC49F]" />
                        <div className="text-xs font-semibold text-[#ECF1F7]">{selectedFileName || "Keyfile content loaded"}</div>
                        <div className="font-mono text-[11px] text-[#4EC49F]">
                          {detected.kind === "netskl"
                            ? "Encrypted .netskl (PBKDF2-AES-GCM)"
                            : detected.kind === "netpack"
                              ? "Portable NETER .netpack Bundle"
                              : detected.kind === "vault"
                                ? "Encrypted JSON Vault"
                                : "Plain Unencrypted Keyfile (No Passphrase Needed)"}
                          {detected.aweId ? ` · ${shortId(detected.aweId, 8, 5)}` : ""}
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        <FileKey2 className="mx-auto h-5 w-5 text-[#DFC07A]" />
                        <div className="text-xs font-medium text-[#ECF1F7]">
                          Click or drag any backup file here
                        </div>
                        <div className="text-[11px] text-[#7E92A8]">
                          .netskl, .netpack, .json, .txt, .bak, or any extension
                        </div>
                      </div>
                    )}
                  </div>

                  {detected && detected.encrypted && (
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-[#ECF1F7]">Decryption Passphrase</label>
                      <input
                        type="password"
                        value={importPassphrase}
                        onChange={(e) => setImportPassphrase(e.target.value)}
                        placeholder="Enter passphrase to decrypt file…"
                        className="w-full rounded-lg border border-[#2A3A4F] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7] placeholder-[#61758A] focus:border-[#DFC07A] focus:outline-none"
                      />
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={busy || !keyfileText.trim()}
                    className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#DFC07A] py-2.5 px-4 text-xs font-bold text-[#0D141D] hover:bg-[#EBD296] disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    <FileKey2 className="h-3.5 w-3.5" />
                    <span>{busy ? "Decrypting…" : "Unlock Admin with Keyfile"}</span>
                  </button>
                </form>
              )}
            </div>
          ) : (
            <>
          {localKeypair && (
            <div className="rounded-xl border border-[#2B3C52] bg-[#0D141D] p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs text-[#8FA2B7]">Stored AWE-ID on this device</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-[#DFC07A] truncate">
                    {shortId(localKeypair.aweId, 12, 8)}
                  </div>
                  <div className="text-xs text-[#7E92A8]">
                    {localKeypair.alias} · {localKeypair.algorithm}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <Fingerprint className="h-5 w-5 text-[#DFC07A]" />
                  <button
                    type="button"
                    onClick={() => void forgetLocalKey()}
                    title="Forget stored local key"
                    aria-label="Forget stored local key"
                    className="rounded-lg p-1.5 text-[#7E92A8] hover:bg-[#192434] hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSignIn()}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#DFC07A] px-4 py-2.5 text-xs font-semibold text-[#111821] hover:bg-[#EBD296] disabled:opacity-50"
              >
                {busy ? "Signing in…" : adminIntent ? "Enter Admin with Stored Key" : "Sign In with Stored Key"}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <div className="inline-flex flex-wrap rounded-lg border border-[#223042] bg-[#0A0F16] p-1 gap-0.5">
            <button
              type="button"
              onClick={() => { setMode("register"); setError(""); }}
              className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                mode === "register" ? "bg-[#1A2636] text-[#DFC07A]" : "text-[#A7B7C8]"
              }`}
            >
              Create Account
            </button>
            <button
              type="button"
              onClick={() => { setMode("passcode"); setError(""); }}
              className={`inline-flex items-center gap-1 rounded-md px-3 py-1.5 text-xs font-medium ${
                mode === "passcode" ? "bg-[#1A2636] text-[#DFC07A]" : "text-[#A7B7C8]"
              }`}
            >
              <Lock className="h-3 w-3" />
              Passcode
            </button>
            <button
              type="button"
              onClick={() => { setMode("keyfile"); setError(""); }}
              className={`inline-flex items-center gap-1 rounded-md px-3 py-1.5 text-xs font-medium ${
                mode === "keyfile" ? "bg-[#1A2636] text-[#DFC07A]" : "text-[#A7B7C8]"
              }`}
            >
              <FileKey2 className="h-3 w-3" />
              Keyfile
            </button>
          </div>

          {mode === "register" && (
            <form onSubmit={handleRegister} className="space-y-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 flex items-center justify-between text-xs text-[#92A5B9]">
                    <span>Display Alias (unique) *</span>
                    {aliasStatus === "checking" && <span className="text-[10px] text-[#7E92A8]">Checking…</span>}
                    {aliasStatus === "available" && <span className="text-[10px] text-[#4EC49F]">Unique ✓</span>}
                    {aliasStatus === "taken" && (
                      <span className="text-[10px] text-rose-400">
                        {alias.trim().toLowerCase() === RESERVED_FOUNDER_UID ? "Reserved Admin ID" : "Already taken"}
                      </span>
                    )}
                  </label>
                  <input
                    value={alias}
                    onChange={e => setAlias(e.target.value)}
                    placeholder="e.g. Ararat"
                    required
                    minLength={2}
                    maxLength={40}
                    className={`w-full rounded-lg border bg-[#0A0F16] px-3.5 py-2 text-sm text-[#ECF1F7] focus:outline-none ${
                      aliasStatus === "taken"
                        ? "border-rose-500/70 focus:border-rose-400"
                        : "border-[#2A3A4F] focus:border-[#DFC07A]"
                    }`}
                  />
                  {alias.trim().toLowerCase() === RESERVED_FOUNDER_UID && (
                    <p className="mt-1 text-[10px] text-[#DFC07A]">
                      {RESERVED_FOUNDER_UID} is reserved as your Admin UID. Enter your name (e.g. Ararat), or click Admin Login at top right.
                    </p>
                  )}
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#92A5B9]">Bio (optional)</label>
                  <input
                    value={bio}
                    onChange={e => setBio(e.target.value)}
                    placeholder="Builder or node host"
                    className="w-full rounded-lg border border-[#2A3A4F] bg-[#0A0F16] px-3.5 py-2 text-sm text-[#ECF1F7] focus:border-[#DFC07A] focus:outline-none"
                  />
                </div>
              </div>

              {publicAdmin?.founderLocked && (
                <p className="text-[11px] text-[#8FA2B7]">
                  Admin registration is permanently sealed — new accounts are created strictly as standard User identities with unique UID &amp; AWE-ID.
                </p>
              )}

              <div>
                <div className="mb-1 flex items-center justify-between text-xs text-[#92A5B9]">
                  <label>Quick Login Passcode (works online &amp; offline, min 4 chars)</label>
                  {optPasscode.trim().length > 0 && (
                    <span
                      className={`text-[10px] font-semibold ${
                        optStrength.score >= 3
                          ? "text-[#4EC49F]"
                          : optStrength.score === 2
                            ? "text-[#DFC07A]"
                            : "text-rose-400"
                      }`}
                    >
                      {optStrength.label}
                    </span>
                  )}
                </div>
                <div className="relative">
                  <input
                    type={showOptPass ? "text" : "password"}
                    value={optPasscode}
                    onChange={e => setOptPasscode(e.target.value)}
                    placeholder="Lets you sign in anytime with Alias/UID + Passcode"
                    className="w-full rounded-lg border border-[#2A3A4F] bg-[#0A0F16] px-3.5 py-2 pr-10 text-xs text-[#ECF1F7] focus:border-[#DFC07A] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowOptPass(v => !v)}
                    aria-label={showOptPass ? "Hide passcode" : "Show passcode"}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#7E92A8] hover:text-[#ECF1F7]"
                  >
                    {showOptPass ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
                {optPasscode.trim().length > 0 && (
                  <div className="mt-1.5 grid grid-cols-4 gap-1">
                    {[1, 2, 3, 4].map(lvl => (
                      <div
                        key={lvl}
                        className={`h-1 rounded-full transition-colors ${
                          optStrength.score >= lvl
                            ? optStrength.score >= 3
                              ? "bg-[#4EC49F]"
                              : optStrength.score === 2
                                ? "bg-[#DFC07A]"
                                : "bg-rose-400"
                            : "bg-[#1E2C3D]"
                        }`}
                      />
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-[#28384D] bg-[#0D141D] p-3.5 space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#DFC07A]">
                  <Download className="h-3.5 w-3.5" />
                  Encrypted .netskl Backup Keyfile
                </div>
                <p className="text-[11px] leading-relaxed text-[#8FA2B7]">
                  Downloaded automatically on signup (and available to re-download in the backup modal right after). Leave blank to auto-generate a 36-char secret.
                </p>
                <input
                  type="password"
                  value={netsklPass}
                  onChange={e => setNetsklPass(e.target.value)}
                  placeholder="Custom .netskl encryption secret (optional)"
                  className="w-full rounded-lg border border-[#2A3A4F] bg-[#0A0F16] px-3.5 py-2 text-xs text-[#ECF1F7] focus:border-[#DFC07A] focus:outline-none"
                />
              </div>

              <p className="flex items-center gap-1.5 text-[11px] text-[#7E92A8]">
                <ShieldCheck className="h-3.5 w-3.5 text-[#4EC49F] shrink-0" />
                WebAuthn Passkeys &amp; Passcode updates are always available inside Profile.
              </p>

              <button
                type="submit"
                disabled={busy || aliasStatus === "taken"}
                className={`flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold transition-colors disabled:opacity-50 ${
                  localKeypair
                    ? "border border-[#32455D] bg-[#16202E] text-[#ECF1F7] hover:border-[#DFC07A]/60"
                    : "bg-[#DFC07A] text-[#111821] hover:bg-[#EBD296]"
                }`}
              >
                <KeyRound className="h-4 w-4" />
                {busy ? "Generating keypair & .netskl…" : "Create AWE-ID & Download .netskl"}
              </button>
            </form>
          )}

          {mode === "passcode" && (
            <form onSubmit={handlePasscodeLogin} className="space-y-4">
              <p className="text-xs leading-relaxed text-[#92A5B9]">
                Sign in instantly using your <span className="text-[#ECF1F7] font-medium">UID</span>, <span className="text-[#ECF1F7] font-medium">Alias</span>, or <span className="font-mono text-[#ECF1F7]">AWE-ID</span> with <span className="text-[#ECF1F7] font-medium">Passcode</span> or <span className="text-[#ECF1F7] font-medium">Fingerprint</span> — works identically online and without a server (PBKDF2-SHA256 + brute-force lockout).
              </p>

              {localAccounts.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#7E92A8]">
                    Sealed NETERs on this device
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {localAccounts.slice(0, 4).map(acc => {
                      const active = selectedLocalAweId === acc.aweId || pcIdentifier.trim().toLowerCase() === acc.uid.toLowerCase();
                      return (
                        <button
                          key={acc.aweId}
                          type="button"
                          onClick={() => {
                            setSelectedLocalAweId(acc.aweId);
                            setPcIdentifier(acc.uid || acc.alias);
                            setError("");
                          }}
                          className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[11px] transition-colors ${
                            active
                              ? "border-[#DFC07A]/70 bg-[#DFC07A]/10 text-[#F3F7FC]"
                              : "border-[#2A3A4F] bg-[#0D141D] text-[#A7B7C8] hover:border-[#3D526B]"
                          }`}
                        >
                          <span className="font-semibold text-[#ECF1F7]">{acc.alias}</span>
                          <span className="font-mono text-[10px] text-[#7E92A8]">@{acc.uid}</span>
                          {acc.passkeyCount > 0 && (
                            <Fingerprint className="h-3 w-3 text-[#4EC49F]" />
                          )}
                          {acc.hasPasscode && (
                            <Lock className="h-2.5 w-2.5 text-[#DFC07A]" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs text-[#92A5B9]">UID, Alias, or AWE-ID *</label>
                <input
                  value={pcIdentifier}
                  onChange={e => {
                    setPcIdentifier(e.target.value);
                    setSelectedLocalAweId(undefined);
                  }}
                  placeholder="e.g. ararat99 or Ararat"
                  required
                  className="w-full rounded-lg border border-[#2A3A4F] bg-[#0A0F16] px-3.5 py-2.5 text-sm text-[#ECF1F7] focus:border-[#DFC07A] focus:outline-none"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between text-xs text-[#92A5B9]">
                  <label>Passcode *</label>
                  {capsLockOn && (
                    <span className="text-[10px] font-medium text-amber-300">Caps Lock is ON</span>
                  )}
                </div>
                <div className="relative">
                  <input
                    type={showPcSecret ? "text" : "password"}
                    value={pcSecret}
                    onChange={e => setPcSecret(e.target.value)}
                    onKeyUp={e => setCapsLockOn(e.getModifierState?.("CapsLock") ?? false)}
                    onKeyDown={e => setCapsLockOn(e.getModifierState?.("CapsLock") ?? false)}
                    placeholder="Enter your account passcode"
                    required
                    className="w-full rounded-lg border border-[#2A3A4F] bg-[#0A0F16] px-3.5 py-2.5 pr-10 text-sm text-[#ECF1F7] focus:border-[#DFC07A] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPcSecret(v => !v)}
                    aria-label={showPcSecret ? "Hide passcode" : "Show passcode"}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#7E92A8] hover:text-[#ECF1F7]"
                  >
                    {showPcSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#DFC07A] px-4 py-2.5 text-sm font-semibold text-[#111821] hover:bg-[#EBD296] disabled:opacity-50"
              >
                <Lock className="h-4 w-4" />
                {busy
                  ? "Verifying passcode…"
                  : networkOffline
                    ? "Unlock Offline with Passcode"
                    : adminIntent
                      ? "Sign In & Open Admin Dash"
                      : "Sign In with Passcode"}
              </button>

              {biometricCaps.webauthnSupported && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleBiometricLogin(selectedLocalAweId)}
                  className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#4EC49F]/50 bg-[#10201C] px-4 py-2.5 text-xs font-semibold text-[#6EE7B7] hover:bg-[#143029] disabled:opacity-50"
                >
                  <Fingerprint className="h-4 w-4" />
                  {localAccounts.some(a => a.passkeyCount > 0)
                    ? "Sign In with Fingerprint / Passkey"
                    : "Fingerprint / Passkey (Enroll in Profile)"}
                </button>
              )}

              <p className="text-[11px] text-[#7E92A8]">
                Haven&apos;t set a passcode yet? Switch to <button type="button" onClick={() => setMode("keyfile")} className="text-[#DFC07A] underline">Keyfile (.netskl / .json)</button> to sign in and configure passcode or fingerprint inside Profile.
              </p>
            </form>
          )}

          {mode === "keyfile" && (
            <form onSubmit={handleImportSubmit} className="space-y-4">
              <p className="text-xs leading-relaxed text-[#92A5B9]">
                Accepts any backup file (<span className="font-mono text-[#ECF1F7]">.netskl</span>, <span className="font-mono text-[#ECF1F7]">.netpack</span>, <span className="font-mono text-[#ECF1F7]">.json</span>, <span className="font-mono text-[#ECF1F7]">.txt</span>, or any filename). File name does not matter; cryptographic content is auto-inspected.
              </p>

              <input
                ref={fileRef}
                type="file"
                accept="*/*"
                hidden
                onChange={e => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) void loadKeyfileObject(f);
                }}
              />

              <div
                onDragOver={e => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={e => {
                  e.preventDefault();
                  setDragActive(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) void loadKeyfileObject(f);
                }}
                onClick={() => fileRef.current?.click()}
                className={`cursor-pointer rounded-xl border border-dashed p-5 text-center transition-colors ${
                  dragActive
                    ? "border-[#DFC07A] bg-[#192434]"
                    : "border-[#2B3C52] bg-[#0D141D] hover:border-[#DFC07A]/60"
                }`}
              >
                {detected && detected.kind !== "invalid" ? (
                  <div className="space-y-1">
                    <CheckCircle2 className="mx-auto h-5 w-5 text-[#4EC49F]" />
                    <div className="text-xs font-semibold text-[#ECF1F7]">
                      {selectedFileName || "Pasted keyfile"}
                    </div>
                    <div className="font-mono text-[11px] text-[#4EC49F]">
                      {detected.kind === "netskl"
                        ? "Encrypted .netskl (AWENET-NETSKL-V1)"
                        : detected.kind === "vault"
                          ? "Encrypted JSON Vault"
                          : "Plain JSON Keyfile (no passphrase needed)"}
                      {detected.aweId ? ` · ${shortId(detected.aweId, 8, 5)}` : ""}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <FileKey2 className="mx-auto h-5 w-5 text-[#DFC07A]" />
                    <div className="text-xs font-medium text-[#ECF1F7]">
                      Click or drag your .netskl / .json keyfile here
                    </div>
                    <div className="text-[11px] text-[#7E92A8]">
                      Decrypted strictly on your device — private key is never uploaded
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end">
                <button
                  type="button"
                  onClick={() => setShowPaste(v => !v)}
                  className="text-[11px] text-[#8FA2B7] hover:text-[#DFC07A]"
                >
                  {showPaste ? "Hide text paste" : "Or paste keyfile JSON text"}
                </button>
              </div>

              {showPaste && (
                <textarea
                  rows={3}
                  value={keyfileText}
                  onChange={e => {
                    setSelectedFileName("");
                    setKeyfileText(e.target.value);
                  }}
                  placeholder='Paste contents of .netskl or .json file…'
                  className="w-full rounded-lg border border-[#2A3A4F] bg-[#0A0F16] p-3 font-mono text-[11px] text-[#ECF1F7]"
                />
              )}

              {(!detected || detected.encrypted || detected.kind === "invalid") && (
                <div>
                  <label className="mb-1 block text-xs text-[#92A5B9]">
                    Decryption Secret {detected?.encrypted ? "*" : "(required for encrypted files)"}
                  </label>
                  <input
                    type="password"
                    value={importPassphrase}
                    onChange={e => setImportPassphrase(e.target.value)}
                    placeholder="Enter your keyfile secret passphrase"
                    className="w-full rounded-lg border border-[#2A3A4F] bg-[#0A0F16] px-3.5 py-2.5 text-sm text-[#ECF1F7] focus:border-[#DFC07A] focus:outline-none"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#DFC07A] px-4 py-2.5 text-sm font-semibold text-[#111821] hover:bg-[#EBD296] disabled:opacity-50"
              >
                <Upload className="h-4 w-4" />
                {busy
                  ? "Decrypting & signing in…"
                  : keyfileText.trim()
                    ? adminIntent ? "Decrypt & Open Admin Dash" : "Decrypt & Sign In"
                    : "Choose Keyfile (.netskl / .json)"}
              </button>
            </form>
          )}
          </>
          )}

          {error && (
            <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
              {error}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
