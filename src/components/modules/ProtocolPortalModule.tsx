import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Code2,
  FileCode2,
  Network,
  Play,
  ShieldAlert,
  ShieldCheck
} from "lucide-react";
import { useAwenet } from "../../context/AwenetContext";
import { apiRequest } from "../../core/api";

interface FeatureEntry {
  id: string;
  domain: string;
  title: string;
  status: string;
  platforms: string[];
  apiContract: string[];
  securityRequirements: string[];
  testEvidence: string;
  notes?: string;
}

interface ThreatItem {
  id: string;
  threat: string;
  mitigation: string;
  status: string;
}

const STATUS_STYLE: Record<string, string> = {
  IMPLEMENTED_AND_VERIFIED: "text-[#4EC49F] border-[#4EC49F]/40",
  IMPLEMENTED_BUT_NOT_VERIFIED: "text-[#DFC07A] border-[#DFC07A]/40",
  PARTIALLY_IMPLEMENTED: "text-amber-300 border-amber-400/40",
  NOT_IMPLEMENTED: "text-[#8FA2B7] border-[#2B3C52]",
  BLOCKED: "text-rose-400 border-rose-500/40"
};

export function ProtocolPortalModule() {
  const { notify } = useAwenet();
  const [tab, setTab] = useState<"features" | "manifest" | "conformance" | "security">("features");
  const [manifest, setManifest] = useState<Record<string, unknown> | null>(null);
  const [features, setFeatures] = useState<FeatureEntry[]>([]);
  const [summary, setSummary] = useState<Record<string, number>>({});
  const [statusFilter, setStatusFilter] = useState("");
  const [vectors, setVectors] = useState<Record<string, unknown> | null>(null);
  const [threats, setThreats] = useState<ThreatItem[]>([]);
  const [integrity, setIntegrity] = useState<Record<string, unknown> | null>(null);

  // Interactive negotiator state
  const [clientLang, setClientLang] = useState("python3");
  const [reqVersion, setReqVersion] = useState("1.0.0");
  const [reqAlg, setReqAlg] = useState("Ed25519");
  const [negResult, setNegResult] = useState<string>("");

  const loadAll = useCallback(async () => {
    try {
      const [m, f, v, t, integ] = await Promise.all([
        apiRequest<Record<string, unknown>>("GET", "/api/protocol/v1/manifest"),
        apiRequest<{ features: FeatureEntry[]; summary: Record<string, number> }>("GET", "/api/protocol/v1/features"),
        apiRequest<Record<string, unknown>>("GET", "/api/protocol/v1/test-vectors"),
        apiRequest<{ threats: ThreatItem[] }>("GET", "/api/security/threat-model"),
        apiRequest<Record<string, unknown>>("GET", "/api/security/audit/integrity")
      ]);
      setManifest(m);
      setFeatures(f.features || []);
      setSummary(f.summary || {});
      setVectors(v);
      setThreats(t.threats || []);
      setIntegrity(integ);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const runNegotiate = async () => {
    try {
      const res = await fetch("/api/protocol/v1/negotiate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientName: "portal-tester",
          clientLanguage: clientLang,
          versions: [reqVersion],
          algorithms: [reqAlg]
        })
      });
      const json = await res.json();
      setNegResult(`HTTP ${res.status}\n${JSON.stringify(json, null, 2)}`);
      notify(res.ok ? "Protocol version negotiated successfully." : `Rejected cleanly (HTTP ${res.status}).`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Negotiation call failed.");
    }
  };

  const visibleFeatures = statusFilter ? features.filter(f => f.status === statusFilter) : features;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#F3F7FC]">Open Protocol v1.0 &amp; Interoperability Portal</h1>
        <p className="mt-1 text-sm text-[#8FA2B7]">
          Language-agnostic gateway, machine-readable feature registry, cross-language SDK test vectors, and live security integrity audit.
        </p>
      </div>

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-5 text-xs">
        {[
          { key: "IMPLEMENTED_AND_VERIFIED", label: "Verified", color: "text-[#4EC49F]" },
          { key: "IMPLEMENTED_BUT_NOT_VERIFIED", label: "Unverified", color: "text-[#DFC07A]" },
          { key: "PARTIALLY_IMPLEMENTED", label: "Partial", color: "text-amber-300" },
          { key: "NOT_IMPLEMENTED", label: "Not Built", color: "text-[#8FA2B7]" },
          { key: "BLOCKED", label: "Blocked", color: "text-rose-400" }
        ].map((card, idx) => (
          <button
            key={card.key}
            type="button"
            onClick={() => {
              setTab("features");
              setStatusFilter(statusFilter === card.key ? "" : card.key);
            }}
            className={`${idx === 4 ? "col-span-2 lg:col-span-1" : ""} rounded-xl border border-[#223042] bg-[#111924] p-3.5 text-left hover:border-[#DFC07A]/40`}
          >
            <div className="text-[11px] text-[#7E92A8]">{card.label}</div>
            <div className={`mt-1 font-mono text-xl font-bold tabular-nums ${card.color}`}>
              {summary[card.key] ?? 0}
            </div>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap gap-1.5 rounded-xl border border-[#223042] bg-[#0D141D] p-1.5">
        {[
          { id: "features", label: "Feature Registry", icon: Network },
          { id: "manifest", label: "Protocol Manifest & SDKs", icon: Code2 },
          { id: "conformance", label: "Handshake & Test Vectors", icon: FileCode2 },
          { id: "security", label: "Threat Model & DB Locks", icon: ShieldCheck }
        ].map(t => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                tab === t.id ? "bg-[#1A2636] text-[#DFC07A]" : "text-[#9EB0C3]"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {tab === "features" && (
        <div className="space-y-3">
          {statusFilter && (
            <div className="flex items-center justify-between text-xs text-[#8FA2B7]">
              <span>Filtered by <span className="font-mono text-[#DFC07A]">{statusFilter}</span></span>
              <button type="button" onClick={() => setStatusFilter("")} className="underline">Clear filter</button>
            </div>
          )}
          <div className="space-y-2.5">
            {visibleFeatures.map(f => (
              <div key={f.id} className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-mono text-[10px] text-[#7E92A8]">{f.domain} · {f.id}</div>
                    <div className="text-sm font-semibold text-[#F3F7FC]">{f.title}</div>
                  </div>
                  <span className={`rounded-md border px-2 py-0.5 font-mono text-[10px] ${STATUS_STYLE[f.status] || "text-[#8FA2B7] border-[#2B3C52]"}`}>
                    {f.status}
                  </span>
                </div>
                <div className="text-[11px] text-[#9EB0C3]">
                  <span className="text-[#7E92A8]">Evidence:</span> {f.testEvidence}
                </div>
                {f.notes && <div className="text-[11px] text-amber-300/90">{f.notes}</div>}
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "manifest" && (
        <div className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3 text-xs">
            {[
              { lang: "JavaScript / TypeScript", path: "sdk/js/awenet-client.ts", badge: "Verified" },
              { lang: "Python 3 (stdlib)", path: "sdk/python/awenet_client.py", badge: "Verified" },
              { lang: "Rust (reference crate)", path: "sdk/rust/src/lib.rs", badge: "Blocked: no rustc" }
            ].map(s => (
              <div key={s.lang} className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#F3F7FC]">{s.lang}</span>
                  <span className="font-mono text-[10px] text-[#DFC07A]">{s.badge}</span>
                </div>
                <div className="font-mono text-[11px] text-[#4EC49F]">{s.path}</div>
              </div>
            ))}
          </div>
          <pre className="overflow-x-auto rounded-xl border border-[#223042] bg-[#0D141D] p-4 font-mono text-[11px] text-[#ECF1F7]">
            {manifest ? JSON.stringify(manifest, null, 2) : "Loading manifest…"}
          </pre>
        </div>
      )}

      {tab === "conformance" && (
        <div className="space-y-5">
          <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
            <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">Live Protocol Version Negotiator</h2>
            <div className="flex flex-wrap gap-2">
              <input value={clientLang} onChange={e => setClientLang(e.target.value)} placeholder="Language" className="rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]" />
              <input value={reqVersion} onChange={e => setReqVersion(e.target.value)} placeholder="Version (try 1.0.0 or 99.0)" className="rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 font-mono text-xs text-[#ECF1F7]" />
              <select value={reqAlg} onChange={e => setReqAlg(e.target.value)} className="rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]">
                <option value="Ed25519">Ed25519</option>
                <option value="ECDSA-P256">ECDSA-P256</option>
                <option value="RSA-1024">RSA-1024 (test reject)</option>
              </select>
              <button
                type="button"
                onClick={() => void runNegotiate()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#DFC07A] px-4 py-2 text-xs font-semibold text-[#0B1017]"
              >
                <Play className="h-3.5 w-3.5" />
                Run Handshake
              </button>
            </div>
            {negResult && (
              <pre className="overflow-x-auto rounded-lg border border-[#1E2C3D] bg-[#0D141D] p-3 font-mono text-[11px] text-[#4EC49F]">
                {negResult}
              </pre>
            )}
          </section>

          <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-2">
            <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">Deterministic Cross-Language Test Vectors</h2>
            <pre className="overflow-x-auto rounded-lg border border-[#1E2C3D] bg-[#0D141D] p-3 font-mono text-[11px] text-[#ECF1F7]">
              {vectors ? JSON.stringify(vectors, null, 2) : "Loading vectors…"}
            </pre>
          </section>
        </div>
      )}

      {tab === "security" && (
        <div className="space-y-4">
          {integrity && (
            <div className="grid gap-3 sm:grid-cols-4 text-xs">
              <div className="rounded-xl border border-[#223042] bg-[#111924] p-4">
                <div className="text-[#7E92A8]">SQLite Integrity</div>
                <div className="mt-1 flex items-center gap-1 font-semibold text-[#4EC49F]">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {integrity.sqliteIntegrityOk ? "Verified OK" : "Error"}
                </div>
              </div>
              <div className="rounded-xl border border-[#223042] bg-[#111924] p-4">
                <div className="text-[#7E92A8]">Schema Version</div>
                <div className="mt-1 font-mono font-bold text-[#F3F7FC]">v{String(integrity.schemaVersion)}</div>
              </div>
              <div className="rounded-xl border border-[#223042] bg-[#111924] p-4">
                <div className="text-[#7E92A8]">Active DB Triggers</div>
                <div className="mt-1 font-mono font-bold text-[#DFC07A]">{String(integrity.activeTriggersCount)}</div>
              </div>
              <div className="rounded-xl border border-[#223042] bg-[#111924] p-4">
                <div className="text-[#7E92A8]">Single-Admin Lock</div>
                <div className="mt-1 font-semibold text-[#4EC49F]">
                  {integrity.singleAdminGuaranteed ? "Enforced" : "Check"}
                </div>
              </div>
            </div>
          )}

          <div className="space-y-2.5">
            {threats.map(t => (
              <div key={t.id} className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
                    <ShieldAlert className="h-4 w-4 text-[#DFC07A]" />
                    {t.id} · {t.threat}
                  </span>
                  <span className="font-mono text-[10px] uppercase text-[#4EC49F]">{t.status}</span>
                </div>
                <p className="text-xs leading-relaxed text-[#9EB0C3]">{t.mitigation}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
