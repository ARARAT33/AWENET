import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  KeyRound,
  Laptop,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2
} from "lucide-react";
import { apiRequest } from "../../core/api";
import { useAwenet } from "../../context/AwenetContext";

interface AuthShieldData {
  version: string;
  totp: {
    enabled: boolean;
    pendingSetup: boolean;
    confirmedAt: number | null;
  };
  policy: {
    require2faForTransfers: boolean;
    require2faForAdmin: boolean;
    sessionTtlHours: number;
    idleLockMinutes: number;
  };
  trustedDevices: Array<{
    id: string;
    label: string;
    platform: string;
    fingerprintPrefix: string;
    lastSeenAt: number;
    createdAt: number;
  }>;
  activeSessionsCount: number;
  shieldLevel: "Standard" | "Strong" | "Maximum";
}

export function AdvancedAuthPanel() {
  const { notify } = useAwenet();
  const [data, setData] = useState<AuthShieldData | null>(null);
  const [loading, setLoading] = useState(true);
  const [setupInfo, setSetupInfo] = useState<{ secretBase32: string; otpauthUri: string } | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [verifyResult, setVerifyResult] = useState<string | null>(null);
  const [deviceLabel, setDeviceLabel] = useState("");
  const [devicePlatform, setDevicePlatform] = useState<"Web" | "Mobile" | "Desktop" | "CLI">("Web");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<AuthShieldData>("GET", "/api/security/auth-shield");
      setData(res);
    } catch {
      // ignore if unauthenticated
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleStartSetup = async () => {
    setBusy("setup");
    try {
      const res = await apiRequest<{ secretBase32: string; otpauthUri: string }>("POST", "/api/security/totp/setup", {});
      setSetupInfo(res);
      setTotpCode("");
      notify("Authenticator key generated. Add it to Google Authenticator, Authy, or Bitwarden and confirm with the 6-digit code.");
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not start 2FA setup.");
    } finally {
      setBusy(null);
    }
  };

  const handleConfirmTotp = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy("confirm");
    try {
      await apiRequest("POST", "/api/security/totp/confirm", { code: totpCode.trim() });
      setSetupInfo(null);
      setTotpCode("");
      notify("2FA Authenticator is now active on your account.");
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Invalid 6-digit code.");
    } finally {
      setBusy(null);
    }
  };

  const handleVerifyStepUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy("verify");
    try {
      const res = await apiRequest<{ receipt: string }>("POST", "/api/security/totp/verify", { code: totpCode.trim() });
      setVerifyResult(`Verified · Receipt ${res.receipt}`);
      setTotpCode("");
      notify("Step-up 2FA check verified.");
    } catch (err) {
      setVerifyResult(null);
      notify(err instanceof Error ? err.message : "Verification failed.");
    } finally {
      setBusy(null);
    }
  };

  const handleDisableTotp = async () => {
    setBusy("disable");
    try {
      await apiRequest("POST", "/api/security/totp/disable", { code: totpCode.trim() });
      setTotpCode("");
      setVerifyResult(null);
      notify("2FA disabled.");
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Enter your current 6-digit code to disable 2FA.");
    } finally {
      setBusy(null);
    }
  };

  const handleTogglePolicy = async (key: "require2faForTransfers" | "require2faForAdmin", val: boolean) => {
    try {
      await apiRequest("PUT", "/api/security/policy", { [key]: val });
      notify("Security policy updated.");
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Policy update failed.");
    }
  };

  const handleTrustDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest("POST", "/api/security/devices/trust", { label: deviceLabel, platform: devicePlatform });
      setDeviceLabel("");
      notify("Device added to trusted list.");
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not trust device.");
    }
  };

  const handleRemoveDevice = async (id: string) => {
    try {
      await apiRequest("DELETE", `/api/security/devices/${id}`);
      notify("Trusted device removed.");
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not remove device.");
    }
  };

  const handlePanicLock = async () => {
    setBusy("panic");
    try {
      const res = await apiRequest<{ revokedSessions: number; message: string }>("POST", "/api/security/panic-lock", {});
      notify(`Emergency lockdown complete: ${res.revokedSessions} other sessions terminated.`);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Panic lock failed.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="rounded-xl border border-[#223042] bg-[#111924] p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-display text-lg font-bold text-[#F3F7FC]">
            <ShieldCheck className="h-5 w-5 text-[#4EC49F]" />
            Multi-Factor &amp; Access Shield
          </h2>
          <p className="mt-1 text-xs text-[#8FA2B7]">
            Real RFC 6238 TOTP 2FA authenticator, step-up policies, trusted devices, and instant emergency lockdown.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="font-mono text-xs text-[#DFC07A]">
            {data ? `Shield: ${data.shieldLevel} · ${data.activeSessionsCount} active session(s)` : "Loading…"}
          </span>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="rounded-lg border border-[#223042] p-1.5 text-[#8FA2B7] hover:text-[#ECF1F7]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        {/* TOTP 2FA Authenticator */}
        <div className="rounded-xl border border-[#223042] bg-[#0B1119]/75 p-4 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#ECF1F7]">
              <KeyRound className="h-4 w-4 text-[#DFC07A]" />
              Authenticator App (TOTP 2FA)
            </div>
            <span className={`text-xs font-medium ${data?.totp.enabled ? "text-[#4EC49F]" : "text-[#8FA2B7]"}`}>
              {data?.totp.enabled ? "Enabled" : "Not enabled"}
            </span>
          </div>

          {!data?.totp.enabled && !setupInfo && (
            <button
              type="button"
              disabled={busy === "setup"}
              onClick={() => void handleStartSetup()}
              className="inline-flex items-center gap-2 rounded-lg bg-[#DFC07A] px-4 py-2 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296] disabled:opacity-50"
            >
              <Lock className="h-3.5 w-3.5" />
              Set up 2FA Authenticator
            </button>
          )}

          {setupInfo && (
            <div className="space-y-3 rounded-lg border border-[#DFC07A]/35 bg-[#DFC07A]/10 p-3 text-xs">
              <div className="font-semibold text-[#DFC07A]">1. Add this key to your authenticator app</div>
              <div className="flex items-center justify-between gap-2 rounded bg-[#0B1119] px-2.5 py-2 font-mono text-[11px] text-[#ECF1F7]">
                <span className="truncate">{setupInfo.secretBase32}</span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(setupInfo.secretBase32);
                    notify("TOTP secret copied.");
                  }}
                  className="inline-flex items-center gap-1 text-[#4EC49F] shrink-0"
                >
                  <Copy className="h-3 w-3" />
                  Copy
                </button>
              </div>
              <form onSubmit={handleConfirmTotp} className="flex gap-2">
                <input
                  required
                  maxLength={6}
                  pattern="\d{6}"
                  value={totpCode}
                  onChange={e => setTotpCode(e.target.value.replace(/\D/g, ""))}
                  placeholder="6-digit code"
                  className="flex-1 rounded-lg border border-[#223042] bg-[#0B1119] px-3 py-2 font-mono text-xs text-[#ECF1F7]"
                />
                <button
                  type="submit"
                  disabled={busy === "confirm"}
                  className="rounded-lg bg-[#4EC49F] px-3.5 py-2 text-xs font-semibold text-[#081216] disabled:opacity-50"
                >
                  Activate
                </button>
              </form>
            </div>
          )}

          {data?.totp.enabled && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs text-[#4EC49F]">
                <CheckCircle2 className="h-4 w-4" />
                Protected with replay-safe 30s HMAC-SHA1 codes.
              </div>
              <form onSubmit={handleVerifyStepUp} className="flex flex-wrap gap-2">
                <input
                  required
                  maxLength={6}
                  pattern="\d{6}"
                  value={totpCode}
                  onChange={e => setTotpCode(e.target.value.replace(/\D/g, ""))}
                  placeholder="6-digit code"
                  className="w-36 rounded-lg border border-[#223042] bg-[#111924] px-3 py-2 font-mono text-xs text-[#ECF1F7]"
                />
                <button
                  type="submit"
                  disabled={busy === "verify"}
                  className="rounded-lg bg-[#DFC07A] px-3 py-2 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296] disabled:opacity-50"
                >
                  Verify now
                </button>
                <button
                  type="button"
                  disabled={busy === "disable" || totpCode.length !== 6}
                  onClick={() => void handleDisableTotp()}
                  className="rounded-lg border border-rose-400/40 px-3 py-2 text-xs font-medium text-rose-300 disabled:opacity-40"
                >
                  Disable 2FA
                </button>
              </form>
              {verifyResult && <div className="font-mono text-[11px] text-[#4EC49F]">{verifyResult}</div>}
            </div>
          )}

          {/* Policies */}
          {data && (
            <div className="space-y-2 border-t border-[#1E2C3D] pt-3 text-xs">
              <label className="flex items-center justify-between gap-2 text-[#ECF1F7]">
                <span>Require 2FA step-up for large transfers</span>
                <input
                  type="checkbox"
                  checked={data.policy.require2faForTransfers}
                  onChange={e => void handleTogglePolicy("require2faForTransfers", e.target.checked)}
                />
              </label>
              <label className="flex items-center justify-between gap-2 text-[#ECF1F7]">
                <span>Require 2FA step-up for Admin actions</span>
                <input
                  type="checkbox"
                  checked={data.policy.require2faForAdmin}
                  onChange={e => void handleTogglePolicy("require2faForAdmin", e.target.checked)}
                />
              </label>
            </div>
          )}
        </div>

        {/* Trusted Devices + Emergency Lockdown */}
        <div className="rounded-xl border border-[#223042] bg-[#0B1119]/75 p-4 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#ECF1F7]">
            <Laptop className="h-4 w-4 text-[#6FA8DC]" />
            Trusted Devices &amp; Panic Lock
          </div>

          <form onSubmit={handleTrustDevice} className="flex flex-wrap gap-2">
            <input
              required
              value={deviceLabel}
              onChange={e => setDeviceLabel(e.target.value)}
              placeholder="Device name (e.g. Ararat MacBook)"
              className="flex-1 min-w-[140px] rounded-lg border border-[#223042] bg-[#111924] px-3 py-2 text-xs text-[#ECF1F7]"
            />
            <select
              value={devicePlatform}
              onChange={e => setDevicePlatform(e.target.value as "Web" | "Mobile" | "Desktop" | "CLI")}
              className="rounded-lg border border-[#223042] bg-[#111924] px-2.5 py-2 text-xs text-[#ECF1F7]"
            >
              <option value="Web">Web</option>
              <option value="Mobile">Mobile</option>
              <option value="Desktop">Desktop</option>
              <option value="CLI">CLI</option>
            </select>
            <button
              type="submit"
              className="inline-flex items-center gap-1 rounded-lg bg-[#DFC07A] px-3 py-2 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296]"
            >
              <Plus className="h-3.5 w-3.5" />
              Trust
            </button>
          </form>

          <div className="divide-y divide-[#1E2C3D] text-xs">
            {!data || data.trustedDevices.length === 0 ? (
              <p className="py-2 text-[#7E92A8]">No trusted devices registered yet.</p>
            ) : (
              data.trustedDevices.map(d => (
                <div key={d.id} className="flex items-center justify-between gap-2 py-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {d.platform === "Mobile" ? (
                      <Smartphone className="h-3.5 w-3.5 text-[#4EC49F] shrink-0" />
                    ) : (
                      <Laptop className="h-3.5 w-3.5 text-[#6FA8DC] shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="truncate font-medium text-[#ECF1F7]">{d.label}</div>
                      <div className="font-mono text-[11px] text-[#7E92A8]">
                        {d.platform} · {d.fingerprintPrefix}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRemoveDevice(d.id)}
                    className="rounded border border-[#223042] p-1 text-rose-300 hover:bg-[#16202E]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>

          <div className="border-t border-[#1E2C3D] pt-3">
            <button
              type="button"
              disabled={busy === "panic"}
              onClick={() => void handlePanicLock()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-rose-400/40 bg-rose-500/10 px-4 py-2.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
            >
              <AlertTriangle className="h-4 w-4" />
              {busy === "panic" ? "Locking…" : "Emergency Lock — Terminate All Other Sessions"}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
