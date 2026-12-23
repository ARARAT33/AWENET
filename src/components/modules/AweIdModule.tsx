import React, { useEffect, useState } from "react";
import {
  AtSign,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  Lock,
  LogOut,
  Moon,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sun,
  Trash2
} from "lucide-react";
import { useAwenet } from "../../context/AwenetContext";
import { apiRequest } from "../../core/api";
import {
  buildNetsklKeyfile,
  generateNetsklSecret,
  shortId,
  triggerFileDownload
} from "../../core/crypto";
import { evaluatePasscodeStrength, RESERVED_FOUNDER_UID } from "../../core/localAccountVault";
import { PWAInstallButton } from "../PWAInstallButton";
import { usePWAInstall } from "../../hooks/usePWAInstall";
import { UserComplaintsPanel } from "../complaints/UserComplaintsPanel";

function base64UrlEncode(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function AweIdModule() {
  const {
    identity,
    localKeypair,
    advancedMode,
    setAdvancedMode,
    setActiveModule,
    updateProfile,
    updateUid,
    addDevice,
    revokeDevice,
    signArbitrary,
    logout,
    notify,
    theme,
    toggleTheme,
    authFactors,
    refreshAuthFactors,
    saveLocalPasscode,
    enrollBiometric,
    removeBiometric,
    exportPortableNeterBundle,
    importPortableNeterBundle,
    biometricCaps,
    adminStatus
  } = useAwenet();
  const { isStandalone } = usePWAInstall();

  const [alias, setAlias] = useState(identity?.alias || "");
  const [bio, setBio] = useState(identity?.bio || "");
  const [uidInput, setUidInput] = useState(identity?.uid || "");
  const [showNewPass, setShowNewPass] = useState(false);
  const [bundlePass, setBundlePass] = useState("");
  const [bundleSyncCode, setBundleSyncCode] = useState("");
  const [bundleBusy, setBundleBusy] = useState(false);
  const [copiedSyncCode, setCopiedSyncCode] = useState(false);
  const [restoreInput, setRestoreInput] = useState("");
  const [restorePass, setRestorePass] = useState("");
  const [savingUid, setSavingUid] = useState(false);
  const [copiedUid, setCopiedUid] = useState(false);
  const [devLabel, setDevLabel] = useState("");
  const [devPlatform, setDevPlatform] = useState("Desktop");
  const [netsklPass, setNetsklPass] = useState("");
  const [lastGenSecret, setLastGenSecret] = useState("");
  const [newPasscode, setNewPasscode] = useState("");
  const [passkeyLabel, setPasskeyLabel] = useState("This Device Passkey");
  const [signInput, setSignInput] = useState("");
  const [signOutput, setSignOutput] = useState("");
  const [busyFactor, setBusyFactor] = useState(false);
  const [uidAvailability, setUidAvailability] = useState<"idle" | "available" | "taken" | "invalid">("idle");
  const [aliasAvailability, setAliasAvailability] = useState<"idle" | "available" | "taken">("idle");

  useEffect(() => {
    if (!identity) return;
    const cleaned = uidInput.trim().toLowerCase();
    if (!cleaned || cleaned === (identity.uid || "")) {
      setUidAvailability("idle");
      return;
    }
    if (!/^[a-z0-9]{8,10}$/.test(cleaned)) {
      setUidAvailability("invalid");
      return;
    }
    if (cleaned === RESERVED_FOUNDER_UID && identity.role !== "founder") {
      setUidAvailability("taken");
      return;
    }
    const timer = window.setTimeout(() => {
      apiRequest<{ uidAvailable: boolean }>(
        "GET",
        `/api/auth/check-availability?uid=${encodeURIComponent(cleaned)}&excludeAweId=${encodeURIComponent(identity.aweId)}`
      )
        .then(res => setUidAvailability(res.uidAvailable ? "available" : "taken"))
        .catch(() => setUidAvailability("idle"));
    }, 240);
    return () => window.clearTimeout(timer);
  }, [identity, uidInput]);

  useEffect(() => {
    if (!identity) return;
    const cleaned = alias.trim();
    if (cleaned.length < 2 || cleaned.toLowerCase() === identity.alias.toLowerCase()) {
      setAliasAvailability("idle");
      return;
    }
    const timer = window.setTimeout(() => {
      apiRequest<{ aliasAvailable: boolean }>(
        "GET",
        `/api/auth/check-availability?alias=${encodeURIComponent(cleaned)}&excludeAweId=${encodeURIComponent(identity.aweId)}`
      )
        .then(res => setAliasAvailability(res.aliasAvailable ? "available" : "taken"))
        .catch(() => setAliasAvailability("idle"));
    }, 240);
    return () => window.clearTimeout(timer);
  }, [alias, identity]);

  if (!identity) return null;

  const handleSaveUid = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = uidInput.trim().toLowerCase();
    if (!/^[a-z0-9]{8,10}$/.test(cleaned)) {
      notify("UID must be 8–10 lowercase letters or digits (a–z, 0–9).");
      return;
    }
    setSavingUid(true);
    try {
      const updated = await updateUid(cleaned);
      setUidInput(updated);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not update UID.");
    } finally {
      setSavingUid(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await updateProfile(alias.trim(), bio.trim());
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to save profile.");
    }
  };

  const handleAddDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!devLabel.trim()) return;
    try {
      await addDevice(devLabel.trim(), devPlatform);
      setDevLabel("");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to register device.");
    }
  };

  const handleExportNetskl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!localKeypair) return notify("Local private key unavailable.");
    try {
      const secret = netsklPass.trim() || (await generateNetsklSecret());
      const content = await buildNetsklKeyfile(localKeypair, secret);
      const safeAlias = identity.alias.toLowerCase().replace(/[^a-z0-9_-]+/g, "-") || "user";
      const filename = `${safeAlias}-${identity.aweId.slice(-6)}.netskl`;
      triggerFileDownload(content, filename, "application/octet-stream");
      await apiRequest("POST", "/api/auth/netskl-issued", {});
      await refreshAuthFactors();
      if (!netsklPass.trim()) setLastGenSecret(secret);
      setNetsklPass("");
      notify(`Downloaded encrypted ${filename} keyfile.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : ".netskl export failed.");
    }
  };

  const handleSavePasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPasscode.trim().length < 4) {
      notify("Passcode must be at least 4 characters.");
      return;
    }
    setBusyFactor(true);
    try {
      await saveLocalPasscode(newPasscode.trim());
      setNewPasscode("");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to save passcode.");
    } finally {
      setBusyFactor(false);
    }
  };

  const handleAddPasskey = async () => {
    setBusyFactor(true);
    try {
      await enrollBiometric(passkeyLabel.trim() || "Device Fingerprint");
      setPasskeyLabel("");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Fingerprint / Passkey registration was blocked or cancelled.");
    } finally {
      setBusyFactor(false);
    }
  };

  const handleDeletePasskey = async (id: string) => {
    try {
      await removeBiometric(id);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to remove passkey.");
    }
  };

  const passcodeStrength = evaluatePasscodeStrength(newPasscode);

  const handleSign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!signInput.trim()) return;
    try {
      const sig = await signArbitrary(signInput);
      setSignOutput(sig);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Signing failed.");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="font-display text-2xl font-bold text-[#F3F7FC]">NETER Profile &amp; Security</h1>
            <span className="rounded bg-[#DFC07A]/15 border border-[#DFC07A]/35 px-2 py-0.5 font-mono text-[10px] font-bold tracking-wider text-[#DFC07A]">NETER</span>
          </div>
          <p className="mt-1 text-sm text-[#8FA2B7]">
            Self-sovereign {identity.algorithm} NETER identity. Your immutable IDs, <span className="font-mono text-[#ECF1F7]">.netpack</span> portable vault, Passcode &amp; Fingerprint work on all devices with zero server.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleTheme}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#2B3C52] bg-[#111924] px-3 py-2 text-xs text-[#ECF1F7] hover:border-[#DFC07A]/60"
          >
            {theme === "dark" ? <Sun className="h-3.5 w-3.5 text-[#DFC07A]" /> : <Moon className="h-3.5 w-3.5 text-[#DFC07A]" />}
            {theme === "dark" ? "Light Theme" : "Dark Theme"}
          </button>
          <button
            type="button"
            onClick={() => void logout()}
            className="inline-flex items-center gap-2 rounded-lg border border-[#2B3C52] bg-[#111924] px-3.5 py-2 text-xs text-[#ECF1F7] hover:border-rose-400/50"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </div>

      <section className="rounded-xl border border-[#223042] bg-[#111924] p-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
            <Fingerprint className="h-4 w-4 text-[#DFC07A]" />
            Active Identity Record
          </div>
          <span className="inline-flex items-center gap-1 rounded-md border border-[#4EC49F]/30 bg-[#0D141D] px-2.5 py-0.5 font-mono text-[10px] text-[#4EC49F]">
            <Lock className="h-2.5 w-2.5" />
            All System IDs Fixed Forever · Only UID Editable
          </span>
        </div>
        <div className="grid gap-3 md:grid-cols-2 text-xs">
          <div className="rounded-lg border border-[#1E2C3D] bg-[#0D141D] p-3">
            <div className="flex items-center justify-between text-[#7E92A8]">
              <span>AWE-ID</span>
              <span className="font-mono text-[10px] text-[#DFC07A]">Permanent · Immutable</span>
            </div>
            <div className="mt-1 break-all font-mono text-[#ECF1F7]">{identity.aweId}</div>
          </div>
          <div className="rounded-lg border border-[#1E2C3D] bg-[#0D141D] p-3">
            <div className="flex items-center justify-between text-[#7E92A8]">
              <span>Algorithm · Role · Fingerprint</span>
              <span className="font-mono text-[10px] text-[#4EC49F]">Immutable</span>
            </div>
            <div className="mt-1 font-mono text-[#4EC49F]">
              {identity.algorithm} · {identity.role} · {shortId(identity.fingerprint, 10, 6)}
            </div>
          </div>
        </div>

        <form onSubmit={handleSaveUid} className="rounded-lg border border-[#1E2C3D] bg-[#0D141D] p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="flex items-center gap-1.5 font-semibold text-[#F3F7FC]">
              <AtSign className="h-3.5 w-3.5 text-[#DFC07A]" />
              {identity.role === "founder" && (identity.uid || "").toLowerCase() === RESERVED_FOUNDER_UID
                ? `Permanent Founder Admin ID (${RESERVED_FOUNDER_UID} · Locked Forever)`
                : "Messenger UID (8–10 chars, unique per NETER)"}
            </span>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(identity.uid || uidInput);
                setCopiedUid(true);
                setTimeout(() => setCopiedUid(false), 1600);
              }}
              className="inline-flex items-center gap-1 text-[11px] text-[#8FA2B7] hover:text-[#DFC07A]"
            >
              {copiedUid ? <Check className="h-3 w-3 text-[#4EC49F]" /> : <Copy className="h-3 w-3" />}
              {copiedUid ? "Copied" : "Copy UID"}
            </button>
          </div>
          <div className="flex gap-2">
            <input
              value={uidInput}
              readOnly={identity.role === "founder" && (identity.uid || "").toLowerCase() === RESERVED_FOUNDER_UID}
              onChange={e => setUidInput(e.target.value.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 10))}
              placeholder="e.g. ararat2026"
              minLength={8}
              maxLength={10}
              className={`min-w-0 flex-1 rounded-lg border bg-[#0A0F16] px-3 py-2 font-mono text-xs text-[#ECF1F7] ${
                uidAvailability === "taken" ? "border-rose-500/70" : "border-[#223042]"
              } ${identity.role === "founder" && (identity.uid || "").toLowerCase() === RESERVED_FOUNDER_UID ? "opacity-80 cursor-not-allowed" : ""}`}
            />
            {!(identity.role === "founder" && (identity.uid || "").toLowerCase() === RESERVED_FOUNDER_UID) && (
              <button
                type="submit"
                disabled={savingUid || uidAvailability === "taken" || uidAvailability === "invalid"}
                className="rounded-lg bg-[#DFC07A] px-4 py-2 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296] disabled:opacity-50"
              >
                {savingUid ? "Saving…" : "Save UID"}
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="text-[#7E92A8]">
              {identity.role === "founder" && (identity.uid || "").toLowerCase() === RESERVED_FOUNDER_UID
                ? `Your Admin ID (${RESERVED_FOUNDER_UID}) is permanently fixed in SQLite and Firestore and cannot be claimed by any other user.`
                : "Every UID is strictly unique across AWENET. Permanent ID ararat33 is exclusively reserved for Founder Admin."}
            </span>
            {uidAvailability === "available" && <span className="text-[#4EC49F]">UID unique &amp; available ✓</span>}
            {uidAvailability === "taken" && (
              <span className="text-rose-400">
                {uidInput.trim().toLowerCase() === RESERVED_FOUNDER_UID
                  ? `Reserved exclusively for Founder Admin (${RESERVED_FOUNDER_UID})`
                  : "UID already registered by another operator"}
              </span>
            )}
            {uidAvailability === "invalid" && <span className="text-amber-300">Must be 8–10 lowercase a-z / 0-9</span>}
          </div>
        </form>
      </section>

      {/* Multi-Factor Security: Mandatory .netskl + Optional Passcode + Optional Passkey */}
      <div className="grid gap-6 lg:grid-cols-3">
        <form onSubmit={handleExportNetskl} className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
              <KeyRound className="h-4 w-4 text-[#DFC07A]" />
              .netskl Keyfile
            </span>
            <span className="text-[10px] font-semibold uppercase tracking-wide text-[#4EC49F]">Required</span>
          </div>
          <p className="text-xs leading-relaxed text-[#8FA2B7]">
            AES-256-GCM encrypted backup. Leave passphrase blank to auto-generate a new secret.
            {authFactors?.netsklIssuedAt && (
              <span className="mt-1 block text-[#7E92A8]">
                Last issued: {new Date(authFactors.netsklIssuedAt).toLocaleDateString()}
              </span>
            )}
          </p>
          <input
            type="password"
            value={netsklPass}
            onChange={e => setNetsklPass(e.target.value)}
            placeholder="Custom passphrase (optional)"
            className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
          />
          {lastGenSecret && (
            <div className="rounded-lg border border-[#DFC07A]/35 bg-[#0A0F16] p-2.5 text-[11px]">
              <div className="text-[#7E92A8]">Auto-generated secret (copy now):</div>
              <code className="break-all font-mono text-[#DFC07A]">{lastGenSecret}</code>
            </div>
          )}
          <button
            type="submit"
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#DFC07A] py-2 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296]"
          >
            <Download className="h-3.5 w-3.5" />
            Download .netskl
          </button>
        </form>

        <form onSubmit={handleSavePasscode} className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
              <Lock className="h-4 w-4 text-[#DFC07A]" />
              Quick Passcode
            </span>
            <span className={`text-[10px] font-semibold uppercase tracking-wide ${authFactors?.hasPasscode ? "text-[#4EC49F]" : "text-[#7E92A8]"}`}>
              {authFactors?.hasPasscode ? "Active (Offline Ready)" : "Optional"}
            </span>
          </div>
          <p className="text-xs leading-relaxed text-[#8FA2B7]">
            Sealed locally with salted <span className="font-mono">PBKDF2-SHA256</span> + brute-force lockout (and synced via <span className="font-mono">scrypt</span> when online). Always works with zero server.
          </p>
          <div className="space-y-1.5">
            <div className="relative">
              <input
                type={showNewPass ? "text" : "password"}
                value={newPasscode}
                onChange={e => setNewPasscode(e.target.value)}
                placeholder={authFactors?.hasPasscode ? "Enter new passcode to update" : "Set passcode (min 4 chars)"}
                className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 pr-9 text-xs text-[#ECF1F7]"
              />
              <button
                type="button"
                onClick={() => setShowNewPass(v => !v)}
                aria-label={showNewPass ? "Hide passcode" : "Show passcode"}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#7E92A8] hover:text-[#ECF1F7]"
              >
                {showNewPass ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
            {newPasscode.trim().length > 0 && (
              <div className="flex items-center gap-2">
                <div className="grid flex-1 grid-cols-4 gap-1">
                  {[1, 2, 3, 4].map(lvl => (
                    <div
                      key={lvl}
                      className={`h-1 rounded-full ${
                        passcodeStrength.score >= lvl
                          ? passcodeStrength.score >= 3
                            ? "bg-[#4EC49F]"
                            : passcodeStrength.score === 2
                              ? "bg-[#DFC07A]"
                              : "bg-rose-400"
                          : "bg-[#1E2C3D]"
                      }`}
                    />
                  ))}
                </div>
                <span className="text-[10px] font-medium text-[#A7B7C8]">{passcodeStrength.label}</span>
              </div>
            )}
          </div>
          <button
            type="submit"
            disabled={busyFactor}
            className="w-full rounded-lg border border-[#2B3C52] bg-[#1A2636] py-2 text-xs font-semibold text-[#ECF1F7] hover:border-[#DFC07A]/60 disabled:opacity-50"
          >
            {authFactors?.hasPasscode ? "Update Passcode" : "Enable Passcode"}
          </button>
        </form>

        <div className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
              <Fingerprint className="h-4 w-4 text-[#4EC49F]" />
              Fingerprint &amp; Passkeys
            </span>
            <span className={`text-[10px] font-semibold uppercase tracking-wide ${biometricCaps.platformAuthenticatorAvailable ? "text-[#4EC49F]" : "text-[#7E92A8]"}`}>
              {biometricCaps.platformAuthenticatorAvailable ? "Biometric Ready" : biometricCaps.webauthnSupported ? "WebAuthn" : "Unavailable"}
            </span>
          </div>
          <p className="text-[11px] leading-relaxed text-[#8FA2B7]">
            Touch ID, Face ID, Fingerprint, or Windows Hello — stored in your local vault so unlocking works with or without a server.
          </p>
          <div className="flex gap-2">
            <input
              value={passkeyLabel}
              onChange={e => setPasskeyLabel(e.target.value)}
              placeholder="e.g. Phone Fingerprint"
              className="flex-1 min-w-0 rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-1.5 text-xs text-[#ECF1F7]"
            />
            <button
              type="button"
              disabled={busyFactor || !biometricCaps.webauthnSupported}
              onClick={() => void handleAddPasskey()}
              className="rounded-lg border border-[#4EC49F]/50 bg-[#1A2636] px-3 py-1.5 text-xs font-semibold text-[#4EC49F] disabled:opacity-50 shrink-0"
            >
              Enroll
            </button>
          </div>
          <div className="space-y-1.5 text-xs max-h-28 overflow-y-auto">
            {(authFactors?.passkeys || []).length === 0 ? (
              <p className="text-[11px] text-[#7E92A8]">No WebAuthn passkeys registered yet.</p>
            ) : (
              authFactors!.passkeys.map(pk => (
                <div key={pk.id} className="flex items-center justify-between rounded-lg bg-[#0D141D] px-2.5 py-1.5">
                  <span className="flex items-center gap-1.5 truncate text-[#ECF1F7]">
                    <CheckCircle2 className="h-3 w-3 text-[#4EC49F] shrink-0" />
                    <span className="truncate">{pk.label}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleDeletePasskey(pk.id)}
                    className="text-[#7E92A8] hover:text-rose-400"
                    aria-label="Remove passkey"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <section className="rounded-xl border border-[#DFC07A]/30 bg-[#111924] p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">NETER Portable Vault (.netpack)</h2>
              <span className="rounded bg-[#4EC49F]/15 border border-[#4EC49F]/35 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#4EC49F]">
                ALL DEVICES · ZERO SERVER
              </span>
            </div>
            <p className="mt-1 text-xs text-[#8FA2B7]">
              Carry 100% of your immutable NETER profile, UID, passcode, passkeys, documents &amp; tasks to any phone, laptop, or desktop — encrypted with PBKDF2-SHA256 + AES-256-GCM.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <form
            onSubmit={async e => {
              e.preventDefault();
              if (bundlePass.trim().length < 6) {
                notify("Bundle passphrase must be at least 6 characters.");
                return;
              }
              setBundleBusy(true);
              try {
                const res = await exportPortableNeterBundle(bundlePass.trim());
                setBundleSyncCode(res.syncCode);
                setBundlePass("");
              } catch (err) {
                notify(err instanceof Error ? err.message : "Export failed.");
              } finally {
                setBundleBusy(false);
              }
            }}
            className="rounded-xl border border-[#223042] bg-[#0D141D] p-4 space-y-3"
          >
            <div className="text-xs font-semibold text-[#DFC07A]">Export Full NETER Bundle</div>
            <input
              type="password"
              value={bundlePass}
              onChange={e => setBundlePass(e.target.value)}
              placeholder="Encryption passphrase (min 6 chars)"
              className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
            />
            <button
              type="submit"
              disabled={bundleBusy}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#DFC07A] py-2 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296] disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              {bundleBusy ? "Encrypting .netpack…" : "Download .netpack & Sync Code"}
            </button>
            {bundleSyncCode && (
              <div className="rounded-lg border border-[#4EC49F]/35 bg-[#0A0F16] p-2.5 space-y-2">
                <div className="flex items-center justify-between text-[11px] text-[#8FA2B7]">
                  <span>Encrypted Cross-Device Sync Code</span>
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(bundleSyncCode).catch(() => {});
                      setCopiedSyncCode(true);
                      window.setTimeout(() => setCopiedSyncCode(false), 1800);
                    }}
                    className="inline-flex items-center gap-1 text-[#4EC49F] font-semibold"
                  >
                    {copiedSyncCode ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    {copiedSyncCode ? "Copied" : "Copy"}
                  </button>
                </div>
                <code className="block max-h-16 overflow-y-auto break-all font-mono text-[10px] text-[#ECF1F7]">
                  {bundleSyncCode.slice(0, 140)}…
                </code>
              </div>
            )}
          </form>

          <form
            onSubmit={async e => {
              e.preventDefault();
              if (!restoreInput.trim() || !restorePass.trim()) {
                notify("Paste a NETER1: sync code and passphrase.");
                return;
              }
              setBundleBusy(true);
              try {
                await importPortableNeterBundle(restoreInput.trim(), restorePass.trim());
                setRestoreInput("");
                setRestorePass("");
              } catch (err) {
                notify(err instanceof Error ? err.message : "Restore failed.");
              } finally {
                setBundleBusy(false);
              }
            }}
            className="rounded-xl border border-[#223042] bg-[#0D141D] p-4 space-y-3"
          >
            <div className="text-xs font-semibold text-[#4EC49F]">Restore on This Device (Zero Server)</div>
            <textarea
              value={restoreInput}
              onChange={e => setRestoreInput(e.target.value)}
              rows={2}
              placeholder="Paste NETER1:... sync code or .netpack JSON"
              className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 font-mono text-[11px] text-[#ECF1F7]"
            />
            <input
              type="password"
              value={restorePass}
              onChange={e => setRestorePass(e.target.value)}
              placeholder="Bundle decryption passphrase"
              className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
            />
            <button
              type="submit"
              disabled={bundleBusy}
              className="w-full rounded-lg border border-[#4EC49F]/50 bg-[#10201C] py-2 text-xs font-semibold text-[#6EE7B7] hover:bg-[#143029] disabled:opacity-50"
            >
              Verify Seal &amp; Restore NETER
            </button>
          </form>
        </div>
      </section>

      <section className="rounded-xl border border-[#223042] bg-[#111924] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <SlidersHorizontal className="mt-0.5 h-4 w-4 text-[#DFC07A] shrink-0" />
            <div>
              <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">Dashboards &amp; Developer Tools</h2>
              <p className="mt-0.5 text-xs text-[#8FA2B7]">
                Available identically on Web, PWA, and Desktop: System, Node Dash, NODESMAP, Developer Dash, and Admin Dash.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {adminStatus?.isFounder && (
              <button
                type="button"
                onClick={() => setActiveModule("governance")}
                className="rounded-full bg-[#DFC07A] px-4 py-1.5 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296]"
              >
                Open Admin Dash
              </button>
            )}
            <button
              type="button"
              onClick={() => setAdvancedMode(!advancedMode)}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-colors ${
                advancedMode
                  ? "border border-[#DFC07A]/50 bg-[#192434] text-[#DFC07A]"
                  : "border border-[#2B3C52] bg-[#0D141D] text-[#ECF1F7] hover:border-[#DFC07A]/60"
              }`}
            >
              {advancedMode ? "All Tools Shown" : "Show All Tools"}
            </button>
            <button
              type="button"
              onClick={() => setActiveModule("developer")}
              className="text-xs text-[#4EC49F] hover:underline"
            >
              Developer Dash
            </button>
          </div>
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <form onSubmit={handleSaveProfile} className="rounded-xl border border-[#223042] bg-[#111924] p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-semibold text-[#F3F7FC]">Profile Details</h2>
            {aliasAvailability === "available" && <span className="text-[11px] text-[#4EC49F]">Alias unique ✓</span>}
            {aliasAvailability === "taken" && <span className="text-[11px] text-rose-400">Alias already taken</span>}
          </div>
          <input
            value={alias}
            onChange={e => setAlias(e.target.value)}
            placeholder="Display alias"
            minLength={2}
            maxLength={40}
            className={`w-full rounded-lg border bg-[#0A0F16] px-3 py-2 text-sm text-[#ECF1F7] ${
              aliasAvailability === "taken" ? "border-rose-500/70" : "border-[#223042]"
            }`}
          />
          <textarea
            value={bio}
            onChange={e => setBio(e.target.value)}
            rows={3}
            placeholder="Operator bio"
            className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] p-3 text-sm text-[#ECF1F7]"
          />
          <button
            type="submit"
            disabled={aliasAvailability === "taken"}
            className="w-full rounded-lg bg-[#DFC07A] py-2.5 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296] disabled:opacity-50"
          >
            Save Profile to Database
          </button>
        </form>

        <section className="rounded-xl border border-[#223042] bg-[#111924] p-6 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
            <Smartphone className="h-4 w-4 text-[#DFC07A]" />
            Registered Devices ({identity.devices.length})
          </div>
          <form onSubmit={handleAddDevice} className="flex flex-wrap gap-2">
            <input
              value={devLabel}
              onChange={e => setDevLabel(e.target.value)}
              placeholder="Device label"
              className="flex-1 min-w-[140px] rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
            />
            <select
              value={devPlatform}
              onChange={e => setDevPlatform(e.target.value)}
              className="rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-2 text-xs text-[#ECF1F7]"
            >
              <option>Desktop</option>
              <option>Laptop</option>
              <option>Mobile</option>
              <option>Server</option>
            </select>
            <button type="submit" className="rounded-lg bg-[#DFC07A] px-3.5 py-2 text-xs font-semibold text-[#0B1017]">
              Add
            </button>
          </form>
          <div className="divide-y divide-[#1E2C3D] text-xs max-h-40 overflow-y-auto">
            {identity.devices.map(d => (
              <div key={d.id} className="flex items-center justify-between py-2">
                <div>
                  <span className="font-medium text-[#ECF1F7]">{d.label}</span>
                  <span className="ml-2 text-[#7E92A8]">({d.platform})</span>
                  {d.revokedAt && <span className="ml-2 text-rose-400">Revoked</span>}
                </div>
                {!d.revokedAt && (
                  <button
                    type="button"
                    onClick={() => void revokeDevice(d.id)}
                    className="inline-flex items-center gap-1 text-[#8FA2B7] hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Revoke
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>

      <form onSubmit={handleSign} className="rounded-xl border border-[#223042] bg-[#111924] p-6 space-y-3">
        <h2 className="font-display text-base font-semibold text-[#F3F7FC]">Sign Arbitrary Statement</h2>
        <div className="flex gap-2">
          <input
            value={signInput}
            onChange={e => setSignInput(e.target.value)}
            placeholder="Text payload to sign with local private key…"
            className="min-w-0 flex-1 rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
          />
          <button type="submit" className="shrink-0 rounded-lg border border-[#2B3C52] bg-[#1A2636] px-4 py-2 text-xs font-medium text-[#DFC07A]">
            Sign
          </button>
        </div>
        {signOutput && (
          <textarea
            readOnly
            rows={2}
            value={signOutput}
            className="w-full rounded-lg border border-[#1E2C3D] bg-[#0A0F16] p-2.5 font-mono text-[11px] text-[#4EC49F]"
          />
        )}
      </form>

      <div id="aw-complaints-section">
        <UserComplaintsPanel />
      </div>
    </div>
  );
}
