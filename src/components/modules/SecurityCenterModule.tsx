import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Copy,
  KeyRound,
  Lock,
  QrCode,
  RefreshCw,
  Shield,
  ShieldCheck,
  Smartphone,
  Trash2
} from "lucide-react";
import { apiRequest } from "../../core/api";
import { useAwenet } from "../../context/AwenetContext";
import { SECURITY_STRINGS, type UiLang } from "../../i18n/strings";
import { AdvancedAuthPanel } from "../security/AdvancedAuthPanel";
import { PlatformEditionPanel } from "../desktop/PlatformEditionPanel";

interface PqcAlgorithm {
  id: string;
  standard: string;
  purpose: string;
  library: string;
  securityLevel: string;
  publicKeyBytes: number;
  signatureOrCiphertextBytes: number;
}

interface SecurityOverview {
  score: number;
  checks: Array<{ id: string; label: string; passed: boolean; weight: number }>;
  algorithm: string;
  role: string;
  unusedRecoveryCodes: number;
  passkeyCount: number;
  dailyLimitOnecoin: number;
  sessions: Array<{
    tokenPrefix: string;
    deviceLabel: string;
    platform: string;
    createdAt: number;
    current: boolean;
  }>;
  operationalKeys: Array<{
    id: string;
    purpose: string;
    algorithm: string;
    fingerprint: string;
    status: string;
    createdAt: number;
  }>;
  revokedKeys: Array<{ fingerprint: string; reason: string; revokedAt: number }>;
  recentEvents: Array<{ id: string; action: string; targetType: string; createdAt: number }>;
}

interface GenesisInfo {
  anchored: boolean;
  rootAweId?: string;
  algorithm?: string;
  manifestHash?: string;
  createdAt?: number;
  manifest?: { networkName: string; statement: string; combinedFingerprint: string; nodeIndependence: boolean } | null;
  latestSignedRules?: { version: number; rulesHash: string } | null;
}

interface SelfTestReport {
  allPassed: boolean;
  durationMs: number;
  caveat: string;
  results: Record<string, { roundTripOk?: boolean; verifyOk?: boolean; tamperRejected?: boolean }>;
}

export function SecurityCenterModule() {
  const { adminStatus, notify } = useAwenet();
  const [lang, setLang] = useState<UiLang>("en");
  const t = SECURITY_STRINGS[lang];

  const [overview, setOverview] = useState<SecurityOverview | null>(null);
  const [pqcRegistry, setPqcRegistry] = useState<PqcAlgorithm[]>([]);
  const [pqcNotice, setPqcNotice] = useState("");
  const [selfTest, setSelfTest] = useState<SelfTestReport | null>(null);
  const [genesis, setGenesis] = useState<GenesisInfo | null>(null);
  const [genesisVerify, setGenesisVerify] = useState<{
    verified: boolean;
    ed25519Valid: boolean;
    mlDsa65Valid: boolean;
    hashMatch: boolean;
  } | null>(null);
  const [oneTimeCodes, setOneTimeCodes] = useState<string[] | null>(null);
  const [oneTimeKey, setOneTimeKey] = useState<{ algorithm: string; fingerprint: string; secret: string } | null>(null);
  const [qrChallenge, setQrChallenge] = useState<{ code: string; qrPayload: string; expiresAt: number } | null>(null);
  const [approveCode, setApproveCode] = useState("");
  const [limitInput, setLimitInput] = useState("10000");
  const [keyAlgo, setKeyAlgo] = useState<"ML-DSA-65" | "ML-KEM-768" | "SLH-DSA-SHA2-128s">("ML-DSA-65");
  const [busy, setBusy] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [ov, reg, gen] = await Promise.all([
        apiRequest<SecurityOverview>("GET", "/api/security/overview"),
        apiRequest<{ algorithms: PqcAlgorithm[]; honestNotice: string }>("GET", "/api/pqc/registry"),
        apiRequest<GenesisInfo>("GET", "/api/genesis/manifest")
      ]);
      setOverview(ov);
      setLimitInput(String(ov.dailyLimitOnecoin));
      setPqcRegistry(reg.algorithms || []);
      setPqcNotice(reg.honestNotice || "");
      setGenesis(gen);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to load security center");
    }
  }, [notify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSelfTest = async () => {
    setBusy("selftest");
    try {
      const res = await apiRequest<SelfTestReport>("POST", "/api/pqc/self-test");
      setSelfTest(res);
      notify(res.allPassed ? `All PQC tests passed (${res.durationMs}ms)` : "PQC self-test reported failure");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Self-test failed");
    } finally {
      setBusy(null);
    }
  };

  const handleAnchorGenesis = async () => {
    setBusy("genesis");
    try {
      await apiRequest("POST", "/api/genesis/anchor", {
        networkName: "AWENET Mainnet v1.0",
        statement: "Independent Founder Root of Trust decoupled from any single active node."
      });
      notify("Genesis Authority manifest anchored permanently with Hybrid Ed25519+ML-DSA-65");
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not anchor Genesis");
    } finally {
      setBusy(null);
    }
  };

  const handleVerifyGenesis = async () => {
    setBusy("verify");
    try {
      const res = await apiRequest<{ verified: boolean; ed25519Valid: boolean; mlDsa65Valid: boolean; hashMatch: boolean }>(
        "POST",
        "/api/genesis/verify"
      );
      setGenesisVerify(res);
      notify(res.verified ? "Genesis Hybrid signature verified OK" : "Genesis verification failed!");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Verification error");
    } finally {
      setBusy(null);
    }
  };

  const handleGenerateCodes = async () => {
    setBusy("codes");
    try {
      const res = await apiRequest<{ codes: string[] }>("POST", "/api/security/recovery-codes/generate");
      setOneTimeCodes(res.codes);
      notify("8 one-time recovery codes generated — store them safely");
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not generate codes");
    } finally {
      setBusy(null);
    }
  };

  const handleRotateKey = async () => {
    setBusy("rotate");
    try {
      const purpose = keyAlgo === "ML-KEM-768" ? "kem" : "signing";
      const res = await apiRequest<{ algorithm: string; fingerprint: string; oneTimeSecretKeyB64: string }>(
        "POST",
        "/api/security/keys/rotate",
        { purpose, algorithm: keyAlgo }
      );
      setOneTimeKey({ algorithm: res.algorithm, fingerprint: res.fingerprint, secret: res.oneTimeSecretKeyB64 });
      notify(`New ${res.algorithm} operational key activated`);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Key rotation failed");
    } finally {
      setBusy(null);
    }
  };

  const handleRevokeKey = async (id: string) => {
    try {
      await apiRequest("POST", `/api/security/keys/${encodeURIComponent(id)}/revoke`, {
        reason: "Revoked via Security Center"
      });
      notify("Key permanently revoked");
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Revocation failed");
    }
  };

  const handleRevokeSession = async (prefix: string) => {
    try {
      await apiRequest("DELETE", `/api/security/sessions/${encodeURIComponent(prefix)}`);
      notify("Session revoked immediately");
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not revoke session");
    }
  };

  const handleRevokeOthers = async () => {
    try {
      const res = await apiRequest<{ revokedCount: number }>("POST", "/api/security/sessions/revoke-others");
      notify(`Signed out ${res.revokedCount} other session(s)`);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Action failed");
    }
  };

  const handleCreateQr = async () => {
    try {
      const res = await apiRequest<{ code: string; qrPayload: string; expiresAt: number }>(
        "POST",
        "/api/auth/qr/challenge",
        { deviceLabel: "Paired Browser Device", platform: "PWA" }
      );
      setQrChallenge(res);
      notify("QR pairing challenge created (valid 3 min)");
    } catch (err) {
      notify(err instanceof Error ? err.message : "QR challenge failed");
    }
  };

  const handleApproveQr = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!approveCode.trim()) return;
    try {
      const clean = approveCode.trim().replace(/^awenet:\/\/pair\?code=/, "");
      const res = await apiRequest<{ approvedDevice: string }>("POST", "/api/auth/qr/approve", { code: clean });
      notify(`Authorized device: ${res.approvedDevice}`);
      setApproveCode("");
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "QR approval failed");
    }
  };

  const handleSaveLimit = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(limitInput);
    if (!Number.isFinite(num) || num < 1) return;
    try {
      await apiRequest("PUT", "/api/security/limits", { dailyLimitOnecoin: num });
      notify(`Daily spending limit updated to ${num} ONECOIN`);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Limit update failed");
    }
  };

  return (
    <div className="space-y-6">
      {/* Header + Language Toggle */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#223042] pb-4">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold text-[#F3F7FC] flex items-center gap-2.5">
            <ShieldCheck className="h-6 w-6 text-[#4EC49F] shrink-0" />
            <span>{t.title}</span>
          </h1>
          <p className="mt-1 text-sm text-[#8FA2B7]">{t.subtitle}</p>
        </div>
        <div className="flex items-center gap-1.5 rounded-xl border border-[#223042] bg-[#111924] p-1">
          {(["hy", "en", "ru"] as UiLang[]).map(code => (
            <button
              key={code}
              type="button"
              onClick={() => setLang(code)}
              className={`rounded-lg px-2.5 py-1 text-xs font-semibold uppercase transition-colors ${
                lang === code ? "bg-[#DFC07A] text-[#0D141D]" : "text-[#8FA2B7] hover:text-[#F3F7FC]"
              }`}
            >
              {code}
            </button>
          ))}
        </div>
      </div>

      {/* Security Score Summary */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="rounded-2xl border border-[#223042] bg-[#111924] p-5 md:col-span-2">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-[#7E92A8]">{t.securityScore}</p>
              <p className="mt-1 font-display text-3xl font-bold text-[#F3F7FC] tabular-nums">
                {overview ? `${overview.score}/100` : "—"}
              </p>
            </div>
            <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-[#2A3A4F] bg-[#182433] text-[#4EC49F]">
              <Shield className="h-6 w-6" />
            </div>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {(overview?.checks || []).map(chk => (
              <div
                key={chk.id}
                className="flex items-center gap-2 rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-2 text-xs"
              >
                <CheckCircle2 className={`h-4 w-4 shrink-0 ${chk.passed ? "text-[#4EC49F]" : "text-[#7E92A8]"}`} />
                <span className={chk.passed ? "text-[#F3F7FC]" : "text-[#8FA2B7]"}>{chk.label}</span>
              </div>
            ))}
          </div>
        </div>

        <form onSubmit={handleSaveLimit} className="rounded-2xl border border-[#223042] bg-[#111924] p-5 flex flex-col justify-between gap-3">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-[#7E92A8]">{t.limitTitle}</p>
            <p className="mt-1 text-xs text-[#8FA2B7]">Caps daily production ONECOIN payment spend per identity.</p>
            <input
              type="number"
              min={1}
              max={1000000}
              value={limitInput}
              onChange={e => setLimitInput(e.target.value)}
              className="mt-3 w-full rounded-xl border border-[#2A3A4F] bg-[#0D141D] px-3 py-2 text-sm text-[#F3F7FC] focus:border-[#DFC07A] focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="w-full rounded-xl bg-[#DFC07A] py-2 text-xs font-semibold text-[#0D141D] hover:opacity-90"
          >
            {t.saveLimit}
          </button>
        </form>
      </div>

      {/* Post-Quantum Cryptography Registry & Live Self-Test */}
      <section className="rounded-2xl border border-[#223042] bg-[#111924] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-[#F3F7FC] flex items-center gap-2">
              <Lock className="h-4 w-4 text-[#DFC07A]" />
              {t.pqcTitle}
            </h2>
            <p className="mt-0.5 text-xs text-[#8FA2B7]">{pqcNotice}</p>
          </div>
          <button
            type="button"
            disabled={busy === "selftest"}
            onClick={handleSelfTest}
            className="inline-flex items-center gap-2 rounded-xl bg-[#4EC49F] px-4 py-2 text-xs font-semibold text-[#0D141D] hover:opacity-90 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy === "selftest" ? "animate-spin" : ""}`} />
            {t.runSelfTest}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {pqcRegistry.map(alg => (
            <div key={alg.id} className="rounded-xl border border-[#223042] bg-[#0D141D] p-3.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-bold text-[#DFC07A] truncate">{alg.id}</span>
                <span className="text-[10px] font-semibold text-[#4EC49F] uppercase shrink-0">
                  {alg.purpose === "hybrid_signature" ? "HYBRID" : alg.purpose}
                </span>
              </div>
              <p className="text-[11px] text-[#ECF1F7]">{alg.standard}</p>
              <p className="text-[11px] text-[#8FA2B7]">{alg.securityLevel}</p>
              <p className="font-mono text-[10px] text-[#7E92A8]">
                PK {alg.publicKeyBytes}B · Sig/CT {alg.signatureOrCiphertextBytes}B
              </p>
            </div>
          ))}
        </div>

        {selfTest && (
          <div className="rounded-xl border border-[#2A3A4F] bg-[#14202F] p-4 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className={`font-semibold ${selfTest.allPassed ? "text-[#4EC49F]" : "text-rose-400"}`}>
                {selfTest.allPassed ? "ALL STANDARDIZED PQC CHECKS PASSED" : "CHECK FAILED"} · {selfTest.durationMs}ms
              </span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {Object.entries(selfTest.results).map(([name, val]) => (
                <div key={name} className="rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-2 font-mono text-[11px] text-[#ECF1F7]">
                  <div className="text-[#DFC07A]">{name}</div>
                  <div className="text-[#4EC49F]">
                    {val.roundTripOk !== undefined
                      ? `KEM: ${val.roundTripOk ? "OK" : "FAIL"}`
                      : `Verify: ${val.verifyOk ? "OK" : "FAIL"} · Tamper blocked: ${val.tamperRejected ? "YES" : "NO"}`}
                  </div>
                </div>
              ))}
            </div>
            <p className="text-[11px] text-[#8FA2B7]">{selfTest.caveat}</p>
          </div>
        )}
      </section>

      {/* Independent Genesis Authority */}
      <section className="rounded-2xl border border-[#223042] bg-[#111924] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-[#F3F7FC]">{t.genesisTitle}</h2>
            <p className="text-xs text-[#8FA2B7]">
              Root of trust decoupled from any single active Node, anchored with Hybrid Ed25519 + ML-DSA-65.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {genesis?.anchored && (
              <button
                type="button"
                disabled={busy === "verify"}
                onClick={handleVerifyGenesis}
                className="rounded-xl border border-[#2A3A4F] bg-[#182433] px-3.5 py-2 text-xs font-semibold text-[#ECF1F7] hover:border-[#4EC49F]"
              >
                {t.verifyGenesis}
              </button>
            )}
            {!genesis?.anchored && adminStatus?.isFounder && (
              <button
                type="button"
                disabled={busy === "genesis"}
                onClick={handleAnchorGenesis}
                className="rounded-xl bg-[#DFC07A] px-3.5 py-2 text-xs font-semibold text-[#0D141D] hover:opacity-90"
              >
                {t.anchorGenesis}
              </button>
            )}
          </div>
        </div>

        {genesis?.anchored ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 text-xs">
            <div className="rounded-xl border border-[#223042] bg-[#0D141D] p-3.5 space-y-1">
              <div className="text-[#7E92A8]">Root AWE-ID</div>
              <div className="font-mono text-[#ECF1F7] break-all">{genesis.rootAweId}</div>
              <div className="pt-1 text-[#7E92A8]">Algorithm</div>
              <div className="font-mono text-[#DFC07A]">{genesis.algorithm}</div>
            </div>
            <div className="rounded-xl border border-[#223042] bg-[#0D141D] p-3.5 space-y-1">
              <div className="text-[#7E92A8]">Manifest SHA-256</div>
              <div className="font-mono text-[#ECF1F7] break-all">{genesis.manifestHash}</div>
              {genesisVerify && (
                <div className="pt-1.5 font-mono text-[11px] text-[#4EC49F]">
                  Verified: {genesisVerify.verified ? "TRUE" : "FALSE"} (Ed25519: {genesisVerify.ed25519Valid ? "OK" : "FAIL"} · ML-DSA-65: {genesisVerify.mlDsa65Valid ? "OK" : "FAIL"})
                </div>
              )}
            </div>
          </div>
        ) : (
          <p className="text-xs text-[#8FA2B7]">
            {adminStatus?.isFounder
              ? "Not yet anchored. Click Anchor Genesis Manifest to permanently lock the immutable Hybrid Ed25519 + ML-DSA-65 root."
              : "Genesis manifest has not been anchored yet by the Founder."}
          </p>
        )}
      </section>

      {/* Recovery Codes & QR Device Pairing */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="rounded-2xl border border-[#223042] bg-[#111924] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-[#F3F7FC] flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-[#DFC07A]" />
                {t.recoveryTitle}
              </h2>
              <p className="text-xs text-[#8FA2B7]">Unused codes available: {overview?.unusedRecoveryCodes ?? 0}</p>
            </div>
            <button
              type="button"
              disabled={busy === "codes"}
              onClick={handleGenerateCodes}
              className="rounded-xl bg-[#DFC07A] px-3 py-1.5 text-xs font-semibold text-[#0D141D]"
            >
              {t.generateCodes}
            </button>
          </div>
          {oneTimeCodes && (
            <div className="rounded-xl border border-[#2A3A4F] bg-[#0D141D] p-3 space-y-2">
              <div className="flex items-center justify-between text-[11px] text-[#DFC07A]">
                <span>Save these now — shown once only</span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(oneTimeCodes.join("\n"));
                    notify("Copied recovery codes");
                  }}
                  className="inline-flex items-center gap-1 hover:underline"
                >
                  <Copy className="h-3 w-3" /> Copy
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5 font-mono text-xs text-[#F3F7FC]">
                {oneTimeCodes.map(c => (
                  <div key={c} className="rounded-lg border border-[#223042] bg-[#14202F] px-2.5 py-1.5 text-center">
                    {c}
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-[#223042] bg-[#111924] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-base font-bold text-[#F3F7FC] flex items-center gap-2">
              <QrCode className="h-4 w-4 text-[#4EC49F]" />
              {t.qrTitle}
            </h2>
            <button
              type="button"
              onClick={handleCreateQr}
              className="rounded-xl border border-[#2A3A4F] bg-[#182433] px-3 py-1.5 text-xs font-semibold text-[#ECF1F7]"
            >
              {t.createQr}
            </button>
          </div>
          {qrChallenge && (
            <div className="rounded-xl border border-[#223042] bg-[#0D141D] p-3 text-xs space-y-1">
              <div className="text-[#7E92A8]">Pairing URI (expires in 3 min):</div>
              <code className="block break-all font-mono text-[#4EC49F]">{qrChallenge.qrPayload}</code>
            </div>
          )}
          <form onSubmit={handleApproveQr} className="flex flex-wrap gap-2">
            <input
              value={approveCode}
              onChange={e => setApproveCode(e.target.value)}
              placeholder="Paste awenet://pair?code=... to approve"
              className="flex-1 min-w-[180px] rounded-xl border border-[#2A3A4F] bg-[#0D141D] px-3 py-2 text-xs text-[#F3F7FC] focus:border-[#DFC07A] focus:outline-none"
            />
            <button
              type="submit"
              className="rounded-xl bg-[#4EC49F] px-3.5 py-2 text-xs font-semibold text-[#0D141D]"
            >
              Approve
            </button>
          </form>
        </section>
      </div>

      {/* Key Rotation & Active Sessions */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="rounded-2xl border border-[#223042] bg-[#111924] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-base font-bold text-[#F3F7FC]">{t.keysTitle}</h2>
            <div className="flex items-center gap-2">
              <select
                value={keyAlgo}
                onChange={e => setKeyAlgo(e.target.value as "ML-DSA-65" | "ML-KEM-768" | "SLH-DSA-SHA2-128s")}
                className="rounded-lg border border-[#2A3A4F] bg-[#0D141D] px-2.5 py-1.5 text-xs text-[#F3F7FC]"
              >
                <option value="ML-DSA-65">ML-DSA-65</option>
                <option value="ML-KEM-768">ML-KEM-768</option>
                <option value="SLH-DSA-SHA2-128s">SLH-DSA-SHA2-128s</option>
              </select>
              <button
                type="button"
                disabled={busy === "rotate"}
                onClick={handleRotateKey}
                className="rounded-xl bg-[#DFC07A] px-3 py-1.5 text-xs font-semibold text-[#0D141D]"
              >
                {t.rotateKey}
              </button>
            </div>
          </div>

          {oneTimeKey && (
            <div className="rounded-xl border border-[#2A3A4F] bg-[#0D141D] p-3 text-xs space-y-1">
              <div className="text-[#DFC07A] font-semibold">One-time {oneTimeKey.algorithm} secret ({oneTimeKey.fingerprint})</div>
              <p className="font-mono text-[10px] break-all text-[#8FA2B7] max-h-20 overflow-y-auto">{oneTimeKey.secret}</p>
            </div>
          )}

          <div className="space-y-2 max-h-56 overflow-y-auto">
            {(overview?.operationalKeys || []).length === 0 ? (
              <p className="text-xs text-[#8FA2B7]">No rotated operational keys yet.</p>
            ) : (
              (overview?.operationalKeys || []).map(k => (
                <div key={k.id} className="flex items-center justify-between gap-2 rounded-xl border border-[#223042] bg-[#0D141D] px-3 py-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-mono text-[#ECF1F7] truncate">{k.algorithm} · {k.fingerprint}</div>
                    <div className="text-[11px] text-[#7E92A8]">{k.purpose} · {k.status}</div>
                  </div>
                  {k.status === "active" && (
                    <button
                      type="button"
                      onClick={() => handleRevokeKey(k.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#2A3A4F] px-2.5 py-1 text-[11px] text-rose-400 hover:bg-[#182433] shrink-0"
                    >
                      <Trash2 className="h-3 w-3" /> Revoke
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </section>

        <section className="rounded-2xl border border-[#223042] bg-[#111924] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-base font-bold text-[#F3F7FC] flex items-center gap-2">
              <Smartphone className="h-4 w-4 text-[#4EC49F]" />
              {t.sessionsTitle}
            </h2>
            <button
              type="button"
              onClick={handleRevokeOthers}
              className="rounded-xl border border-[#2A3A4F] bg-[#182433] px-3 py-1.5 text-xs font-semibold text-[#ECF1F7]"
            >
              {t.revokeOthers}
            </button>
          </div>
          <div className="space-y-2 max-h-56 overflow-y-auto">
            {(overview?.sessions || []).map(s => (
              <div key={s.tokenPrefix} className="flex items-center justify-between gap-2 rounded-xl border border-[#223042] bg-[#0D141D] px-3 py-2 text-xs">
                <div className="min-w-0">
                  <div className="font-medium text-[#ECF1F7] truncate">
                    {s.deviceLabel} {s.current && <span className="ml-1 font-mono text-[10px] text-[#4EC49F]">(current)</span>}
                  </div>
                  <div className="font-mono text-[11px] text-[#7E92A8]">
                    {s.platform} · {s.tokenPrefix}
                  </div>
                </div>
                {!s.current && (
                  <button
                    type="button"
                    onClick={() => handleRevokeSession(s.tokenPrefix)}
                    className="rounded-lg border border-[#2A3A4F] px-2.5 py-1 text-[11px] text-rose-400 hover:bg-[#182433] shrink-0"
                  >
                    Revoke
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>

      <AdvancedAuthPanel />
      <PlatformEditionPanel />
    </div>
  );
}
