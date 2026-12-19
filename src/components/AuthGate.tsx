import React, { useRef, useState } from "react";
import { ArrowRight, Download, Fingerprint, KeyRound, Moon, ShieldCheck, Sun, Upload } from "lucide-react";
import heroMeshImg from "../assets/images/awenet_hero_mesh_1797702336195.jpg";
import { useAwenet } from "../context/AwenetContext";
import { shortId } from "../core/crypto";
import { PWAInstallButton } from "./PWAInstallButton";

export function AuthGate() {
  const {
    localKeypair,
    health,
    theme,
    toggleTheme,
    appearance,
    registerWithNewKey,
    signInWithStoredKey,
    importVaultAndLogin
  } = useAwenet();
  const [mode, setMode] = useState<"register" | "netskl">("register");
  const [alias, setAlias] = useState(localKeypair?.alias || "");
  const [bio, setBio] = useState("");
  const [netsklPass, setNetsklPass] = useState("");
  const [optPasscode, setOptPasscode] = useState("");
  const [importPassphrase, setImportPassphrase] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (optPasscode.trim() && optPasscode.trim().length < 4) {
      setError("Optional quick passcode must be at least 4 characters.");
      return;
    }
    setBusy(true);
    try {
      await registerWithNewKey(alias.trim() || "Operator", bio, {
        netsklPassphrase: netsklPass.trim() || undefined,
        optionalPasscode: optPasscode.trim() || undefined
      });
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
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not authenticate stored key. Restore your .netskl keyfile or create a new AWE-ID."
      );
    } finally {
      setBusy(false);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!importPassphrase.trim()) {
      setError("Enter the secret passphrase used to encrypt your .netskl keyfile.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const json = await file.text();
      await importVaultAndLogin(json, importPassphrase.trim(), alias || "Operator");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not decrypt .netskl keyfile. Check passphrase and file.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-[#0A0F16] text-[#ECF1F7] flex items-center justify-center p-5 relative">
      <div className="absolute right-5 top-5 flex items-center gap-2">
        <PWAInstallButton compact label="Install App" />
        <button
          type="button"
          onClick={toggleTheme}
          aria-label="Toggle theme"
          className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[#2A3A4F] bg-[#111924] px-3 text-xs font-medium text-[#A7B7C8] hover:text-[#DFC07A] transition-colors"
        >
          {theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          <span>{theme === "dark" ? "Light" : "Dark"}</span>
        </button>
      </div>

      <div className="grid w-full max-w-4xl grid-cols-1 overflow-hidden rounded-2xl border border-[#223042] bg-[#111924] lg:grid-cols-12">
        {/* Visual Side */}
        <div className="relative min-h-[240px] bg-slate-950 lg:col-span-5 flex flex-col justify-between">
          <img
            src={heroMeshImg}
            alt="AWENET cryptographic mesh sculpture"
            referrerPolicy="no-referrer"
            className="absolute inset-0 h-full w-full object-cover opacity-80"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/45 to-black/15" />
          <div className="relative z-10 flex items-center gap-3 p-7">
            <img src="/awenet.svg" alt="AWENET" referrerPolicy="no-referrer" className="h-9 w-9 rounded-lg border border-white/25" />
            <span className="font-display text-lg font-bold tracking-[0.14em] text-white">AWENET</span>
          </div>
          <div className="relative z-10 p-7 space-y-2.5">
            <h1 className="font-display text-2xl font-bold leading-tight text-white">
              Sovereign Identity. Encrypted .netskl Keyfile.
            </h1>
            <p className="text-xs leading-relaxed text-white/80">
              {appearance.tagline || "Zero email required. Every account generates a mandatory AES-256-GCM encrypted .netskl keyfile alongside optional Passcode & Passkey."}
            </p>
            {health && (
              <p className="pt-1 font-mono text-[11px] text-white/65">
                DB: {health.database} · {health.counts.identities} identities · {health.counts.nodes} nodes
              </p>
            )}
          </div>
        </div>

        {/* Auth Form Side */}
        <div className="p-7 lg:p-9 lg:col-span-7 space-y-5">
          {localKeypair && (
            <div className="rounded-xl border border-[#2B3C52] bg-[#0D141D] p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs text-[#8FA2B7]">Stored local AWE-ID</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-[#DFC07A] truncate">
                    {shortId(localKeypair.aweId, 12, 8)}
                  </div>
                  <div className="text-xs text-[#7E92A8]">
                    {localKeypair.alias} · {localKeypair.algorithm}
                  </div>
                </div>
                <Fingerprint className="h-5 w-5 text-[#DFC07A] shrink-0" />
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSignIn()}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#DFC07A] px-4 py-2.5 text-xs font-semibold text-[#111821] hover:bg-[#EBD296] disabled:opacity-50"
              >
                Sign Challenge &amp; Enter
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <div className="inline-flex rounded-lg border border-[#223042] bg-[#0A0F16] p-1">
            <button
              type="button"
              onClick={() => { setMode("register"); setError(""); }}
              className={`rounded-md px-3.5 py-1.5 text-xs font-medium ${
                mode === "register" ? "bg-[#1A2636] text-[#DFC07A]" : "text-[#A7B7C8]"
              }`}
            >
              Create Account + .netskl
            </button>
            <button
              type="button"
              onClick={() => { setMode("netskl"); setError(""); }}
              className={`rounded-md px-3.5 py-1.5 text-xs font-medium ${
                mode === "netskl" ? "bg-[#1A2636] text-[#DFC07A]" : "text-[#A7B7C8]"
              }`}
            >
              Sign in with .netskl
            </button>
          </div>

          {mode === "register" ? (
            <form onSubmit={handleRegister} className="space-y-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs text-[#92A5B9]">Display Alias *</label>
                  <input
                    value={alias}
                    onChange={e => setAlias(e.target.value)}
                    placeholder="e.g. Ararat"
                    required
                    className="w-full rounded-lg border border-[#2A3A4F] bg-[#0A0F16] px-3.5 py-2 text-sm text-[#ECF1F7] focus:border-[#DFC07A] focus:outline-none"
                  />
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

              <div className="rounded-xl border border-[#28384D] bg-[#0D141D] p-3.5 space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#DFC07A]">
                  <Download className="h-3.5 w-3.5" />
                  Mandatory Encrypted .netskl Keyfile
                </div>
                <p className="text-[11px] leading-relaxed text-[#8FA2B7]">
                  Auto-generated and downloaded when your account is created. Leave blank for a random 36-char secret (shown once after login), or enter your own encryption passphrase.
                </p>
                <input
                  type="password"
                  value={netsklPass}
                  onChange={e => setNetsklPass(e.target.value)}
                  placeholder="Custom .netskl passphrase (optional)"
                  className="w-full rounded-lg border border-[#2A3A4F] bg-[#0A0F16] px-3.5 py-2 text-xs text-[#ECF1F7] focus:border-[#DFC07A] focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-3">
                <div className="flex-1">
                  <label className="mb-1 block text-xs text-[#92A5B9]">Optional Quick Passcode (min 4 chars)</label>
                  <input
                    type="password"
                    value={optPasscode}
                    onChange={e => setOptPasscode(e.target.value)}
                    placeholder="Optional second factor"
                    className="w-full rounded-lg border border-[#2A3A4F] bg-[#0A0F16] px-3.5 py-2 text-xs text-[#ECF1F7] focus:border-[#DFC07A] focus:outline-none"
                  />
                </div>
              </div>

              <p className="flex items-center gap-1.5 text-[11px] text-[#7E92A8]">
                <ShieldCheck className="h-3.5 w-3.5 text-[#4EC49F] shrink-0" />
                WebAuthn Passkeys can be added anytime inside Profile after signing in.
              </p>

              <button
                type="submit"
                disabled={busy}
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
          ) : (
            <div className="space-y-4">
              <p className="text-xs leading-relaxed text-[#92A5B9]">
                Upload your encrypted <span className="font-mono text-[#ECF1F7]">.netskl</span> keyfile (or legacy <span className="font-mono text-[#ECF1F7]">.awenet-id.json</span>) to decrypt your private key locally and sign in.
              </p>
              <div>
                <label className="mb-1 block text-xs text-[#92A5B9]">Keyfile Decryption Secret *</label>
                <input
                  type="password"
                  value={importPassphrase}
                  onChange={e => setImportPassphrase(e.target.value)}
                  placeholder="Enter your .netskl secret passphrase"
                  className="w-full rounded-lg border border-[#2A3A4F] bg-[#0A0F16] px-3.5 py-2.5 text-sm text-[#ECF1F7] focus:border-[#DFC07A] focus:outline-none"
                />
              </div>
              <input ref={fileRef} type="file" accept=".netskl,.json" hidden onChange={e => void handleImportFile(e)} />
              <button
                type="button"
                disabled={busy}
                onClick={() => fileRef.current?.click()}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#DFC07A] px-4 py-2.5 text-sm font-semibold text-[#111821] hover:bg-[#EBD296] disabled:opacity-50"
              >
                <Upload className="h-4 w-4" />
                {busy ? "Decrypting & authenticating…" : "Select .netskl File & Sign In"}
              </button>
            </div>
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
