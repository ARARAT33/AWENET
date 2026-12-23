import React, { useCallback, useEffect, useState } from "react";
import {
  Ban,
  Check,
  Crown,
  Eye,
  Globe,
  Lock,
  Palette,
  RefreshCw,
  Server,
  ShieldAlert,
  Sparkles,
  Trash2,
  Wand2
} from "lucide-react";
import { apiRequest } from "../../core/api";
import { useAwenet } from "../../context/AwenetContext";
import {
  createDefaultGeoPolicy,
  findRegionDescriptor,
  SEASONAL_UI_PRESETS,
  WORLD_CONTINENTS,
  WORLD_REGIONS,
  type GeoAccessMode,
  type GeoPolicyRecord,
  type RegionalParticleEffect
} from "../../core/geoControlEngine";

interface InspectPayload {
  region: { code: string; type: string; name: string; nameHy: string; continentCode: string };
  policy: GeoPolicyRecord;
  nodes: Array<{
    nodeId: string;
    ownerId: string;
    clusterName: string;
    regionBucket: string;
    protocol: string;
    status: string;
    tier: string;
    cpuCores: number;
    storageGb: number;
    reputationScore: number;
  }>;
  storageServers: Array<{ serverId: string; label: string; region: string; role: string }>;
  sites: Array<{ domain: string; ownerId: string; title: string; category: string; updatedAt: number }>;
  apps: Array<{ id: string; name: string; ownerId: string; category: string; status: string }>;
  operators: Array<{ aweId: string; uid: string; alias: string; role: string; status: string }>;
  recentLogs: Array<{
    id: string;
    countryCode: string;
    continentCode: string;
    method: string;
    path: string;
    actionTaken: string;
    actorId: string;
    createdAt: number;
  }>;
}

export function AdminGeoControlPanel({
  notify,
  lang = "en"
}: {
  notify: (msg: string) => void;
  lang?: "en" | "hy";
}) {
  const isHy = lang === "hy";
  const { geoPreviewCode, setGeoPreviewCode, refreshGeoPolicy, openBrowserTarget } = useAwenet();

  const [selectedCode, setSelectedCode] = useState<string>("AM");
  const [policies, setPolicies] = useState<GeoPolicyRecord[]>([]);
  const [stats, setStats] = useState<Record<string, { allowed: number; blocked: number; restricted: number }>>({});
  const [inspectData, setInspectData] = useState<InspectPayload | null>(null);
  const [draft, setDraft] = useState<GeoPolicyRecord>(() => createDefaultGeoPolicy(findRegionDescriptor("AM")!));
  const [subTab, setSubTab] = useState<"firewall" | "assets" | "ui">("firewall");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiBusy, setAiBusy] = useState(false);

  const loadPolicies = useCallback(async () => {
    try {
      const res = await apiRequest<{
        policies: GeoPolicyRecord[];
        stats: Record<string, { allowed: number; blocked: number; restricted: number }>;
      }>("GET", "/api/admin/geo/policies");
      setPolicies(res.policies || []);
      setStats(res.stats || {});
    } catch {
      // handled on inspect
    }
  }, []);

  const loadInspect = useCallback(
    async (code: string) => {
      setLoading(true);
      try {
        const res = await apiRequest<InspectPayload>(
          "GET",
          `/api/admin/geo/inspect?code=${encodeURIComponent(code)}`
        );
        setInspectData(res);
        setDraft(res.policy);
        setAiPrompt(res.policy.uiTheme.aiPrompt || "");
      } catch (err) {
        notify(err instanceof Error ? err.message : "Failed to inspect region.");
      } finally {
        setLoading(false);
      }
    },
    [notify]
  );

  useEffect(() => {
    void loadPolicies();
  }, [loadPolicies]);

  useEffect(() => {
    void loadInspect(selectedCode);
  }, [selectedCode, loadInspect]);

  const policyMap = new Map<string, GeoPolicyRecord>();
  for (const p of policies) policyMap.set(p.regionCode.toUpperCase(), p);

  const getRegionBadgeColor = (code: string) => {
    const p = policyMap.get(code.toUpperCase());
    if (!p) return { fill: "#182433", stroke: "#32455D", dot: "#6B8098" };
    if (p.accessMode === "block_requests") return { fill: "#3B131B", stroke: "#F43F5E", dot: "#FB7185" };
    if (p.accessMode === "read_only") return { fill: "#38240E", stroke: "#F59E0B", dot: "#FBBF24" };
    if (p.accessMode === "privileged_vip") return { fill: "#302810", stroke: "#DFC07A", dot: "#F5C563" };
    if (p.uiTheme.presetId !== "default") return { fill: "#0F2B28", stroke: "#4EC49F", dot: "#34D399" };
    return { fill: "#162638", stroke: "#60A5FA", dot: "#60A5FA" };
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const desc = findRegionDescriptor(selectedCode)!;
      await apiRequest("PUT", `/api/admin/geo/policies/${encodeURIComponent(selectedCode)}`, {
        regionName: desc.name,
        regionType: desc.type,
        continentCode: desc.continentCode,
        accessMode: draft.accessMode,
        restrictions: draft.restrictions,
        privileges: draft.privileges,
        uiTheme: draft.uiTheme
      });
      await Promise.all([loadPolicies(), loadInspect(selectedCode), refreshGeoPolicy(geoPreviewCode || selectedCode)]);
      notify(isHy ? `${desc.nameHy} կանոնները պահպանվեցին։` : `Saved policy & UI theme for ${desc.name}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to save geo policy.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeletePolicy = async () => {
    try {
      await apiRequest("DELETE", `/api/admin/geo/policies/${encodeURIComponent(selectedCode)}`);
      await Promise.all([loadPolicies(), loadInspect(selectedCode), refreshGeoPolicy()]);
      notify(`Reset policy for ${selectedCode} to default.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not delete policy.");
    }
  };

  const applyPreset = (presetId: string) => {
    const p = SEASONAL_UI_PRESETS.find(item => item.id === presetId);
    if (!p) return;
    setDraft(prev => ({
      ...prev,
      uiTheme: {
        ...prev.uiTheme,
        presetId: p.id,
        customName: isHy ? p.labelHy : p.label,
        accentHex: p.accentHex,
        tealHex: p.tealHex,
        canvasBgHex: p.canvasBgHex,
        surfaceBgHex: p.surfaceBgHex,
        textHex: p.textHex,
        particleEffect: p.particleEffect,
        greeting: p.greeting,
        customCss: p.customCss
      }
    }));
  };

  const handleGenerateAiTheme = async () => {
    if (aiPrompt.trim().length < 3) {
      notify("Enter a prompt describing the regional holiday or UI style (3+ chars).");
      return;
    }
    setAiBusy(true);
    try {
      const desc = findRegionDescriptor(selectedCode)!;
      const res = await apiRequest<{ ok: boolean; uiTheme: GeoPolicyRecord["uiTheme"] }>(
        "POST",
        "/api/admin/geo/ai-theme",
        {
          regionCode: desc.code,
          regionName: desc.name,
          prompt: aiPrompt.trim()
        }
      );
      setDraft(prev => ({ ...prev, uiTheme: res.uiTheme }));
      notify("AI generated a regional theme! Review colors & click Save & Apply.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "AI theme generator failed.");
    } finally {
      setAiBusy(false);
    }
  };

  const selectedDesc = findRegionDescriptor(selectedCode) || WORLD_REGIONS[0];
  const countries = WORLD_REGIONS.filter(r => r.type === "country");

  return (
    <div className="space-y-6">
      {/* Interactive World Map */}
      <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Globe className="h-5 w-5 text-[#DFC07A]" />
            <div>
              <h2 className="font-display text-base font-bold text-[#F3F7FC]">
                {isHy
                  ? "Գլոբալ Քարտեզ, Տարածաշրջանային Վահանակ և Տոնական UI"
                  : "Interactive World Control Map, Firewall & Regional UI"}
              </h2>
              <p className="text-xs text-[#8FA2B7]">
                {isHy
                  ? "Ընտրեք մայրցամաք կամ պետություն քարտեզի վրա՝ արգելափակելու, առավելություններ տալու, սերվերները ստուգելու և սեզոնային կամ AI UI նշանակելու համար։"
                  : "Select any continent or country to inspect its servers/sites, enforce request rules, grant perks, or assign seasonal/AI UI themes."}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedCode("GLOBAL")}
              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                selectedCode === "GLOBAL"
                  ? "border-[#DFC07A] bg-[#DFC07A] text-[#0B1017]"
                  : "border-[#223042] bg-[#0D141D] text-[#ECF1F7]"
              }`}
            >
              GLOBAL ({policies.length} rules)
            </button>
            <button
              type="button"
              onClick={() => {
                const next = geoPreviewCode === selectedCode ? null : selectedCode;
                setGeoPreviewCode(next);
                void refreshGeoPolicy(next || undefined);
                notify(next ? `Previewing ${selectedCode} UI on your screen.` : "Exited regional preview.");
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                geoPreviewCode === selectedCode
                  ? "border-[#4EC49F] bg-[#4EC49F]/15 text-[#4EC49F]"
                  : "border-[#2B3C52] bg-[#0D141D] text-[#DFC07A]"
              }`}
            >
              <Eye className="h-3.5 w-3.5" />
              {geoPreviewCode === selectedCode ? "Exit UI Preview" : `Preview ${selectedCode} UI`}
            </button>
          </div>
        </div>

        {/* Interactive World SVG Map */}
        <div className="relative overflow-hidden rounded-2xl border border-[#1E2C3D] bg-[#080D14] p-2 sm:p-4">
          <svg
            viewBox="0 0 960 460"
            className="h-auto w-full select-none"
            role="img"
            aria-label="Interactive AWENET World Regions Map"
          >
            {/* Subtle Latitude / Longitude Grid */}
            <g stroke="#162232" strokeWidth="1" strokeDasharray="3 5">
              {[90, 180, 270, 360].map(y => (
                <line key={`lat-${y}`} x1="0" y1={y} x2="960" y2={y} />
              ))}
              {[160, 320, 480, 640, 800].map(x => (
                <line key={`lon-${x}`} x1={x} y1="0" x2={x} y2="460" />
              ))}
            </g>

            {/* Continents */}
            {WORLD_CONTINENTS.map(cont => {
              const colors = getRegionBadgeColor(cont.code);
              const isSelected = selectedCode === cont.code;
              return (
                <g
                  key={cont.code}
                  onClick={() => setSelectedCode(cont.code)}
                  className="cursor-pointer transition-opacity hover:opacity-95"
                >
                  <path
                    d={cont.svgPath}
                    fill={colors.fill}
                    stroke={isSelected ? "#DFC07A" : colors.stroke}
                    strokeWidth={isSelected ? 2.8 : 1.4}
                    strokeLinejoin="round"
                  />
                  <text
                    x={cont.labelX}
                    y={cont.labelY}
                    textAnchor="middle"
                    className="fill-[#8FA2B7] font-mono text-[11px] font-bold pointer-events-none"
                  >
                    {cont.code}
                  </text>
                </g>
              );
            })}

            {/* Country Pins */}
            {countries.map(c => {
              const colors = getRegionBadgeColor(c.code);
              const isSelected = selectedCode === c.code;
              const hasRule = policyMap.has(c.code);
              return (
                <g
                  key={c.code}
                  onClick={e => {
                    e.stopPropagation();
                    setSelectedCode(c.code);
                  }}
                  className="cursor-pointer"
                >
                  {(hasRule || isSelected) && (
                    <circle
                      cx={c.x}
                      cy={c.y}
                      r={isSelected ? 14 : 11}
                      fill="none"
                      stroke={isSelected ? "#DFC07A" : colors.dot}
                      strokeOpacity="0.45"
                      strokeWidth="1.5"
                    />
                  )}
                  <circle
                    cx={c.x}
                    cy={c.y}
                    r={isSelected ? 7.5 : 5.5}
                    fill={isSelected ? "#DFC07A" : colors.dot}
                    stroke="#0A0F16"
                    strokeWidth="1.6"
                  />
                  <text
                    x={c.x}
                    y={c.y - 10}
                    textAnchor="middle"
                    className={`font-mono text-[10px] font-bold ${
                      isSelected ? "fill-[#DFC07A]" : "fill-[#ECF1F7]"
                    }`}
                  >
                    {c.code}
                  </text>
                </g>
              );
            })}
          </svg>

          {/* Legend */}
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 px-2 text-[11px] text-[#8FA2B7]">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[#34D399]" /> Custom / Seasonal UI
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[#F5C563]" /> VIP Privileges
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[#FBBF24]" /> Read-Only
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[#FB7185]" /> Blocked Requests
              </span>
            </div>
            <div className="flex flex-wrap gap-1">
              {["AM", "US", "EU", "DE", "JP", "AE", "GLOBAL"].map(quick => (
                <button
                  key={quick}
                  type="button"
                  onClick={() => setSelectedCode(quick)}
                  className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${
                    selectedCode === quick ? "bg-[#DFC07A] text-[#0B1017]" : "bg-[#141E2B] text-[#9EB0C3]"
                  }`}
                >
                  {quick}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Selected Region Workbench */}
      <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E2C3D] pb-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md bg-[#DFC07A]/15 border border-[#DFC07A]/35 px-2 py-0.5 font-mono text-xs font-bold text-[#DFC07A]">
                {selectedDesc.code}
              </span>
              <h3 className="font-display text-lg font-bold text-[#F3F7FC]">
                {isHy ? selectedDesc.nameHy : selectedDesc.name}
              </h3>
              <span className="rounded bg-[#182433] px-2 py-0.5 text-[10px] uppercase tracking-wider text-[#8FA2B7]">
                {selectedDesc.type} · {selectedDesc.continentCode}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-4 text-xs text-[#8FA2B7]">
              <span>
                Nodes: <strong className="text-[#4EC49F]">{inspectData?.nodes.length ?? 0}</strong>
              </span>
              <span>
                Storage Pools: <strong className="text-[#ECF1F7]">{inspectData?.storageServers.length ?? 0}</strong>
              </span>
              <span>
                Sites: <strong className="text-[#DFC07A]">{inspectData?.sites.length ?? 0}</strong>
              </span>
              <span>
                Blocked hits: <strong className="text-rose-300">{stats[selectedCode]?.blocked ?? 0}</strong>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadInspect(selectedCode)}
              disabled={loading}
              className="inline-flex items-center gap-1 rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-1.5 text-xs text-[#ECF1F7]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              Inspect
            </button>
            {policyMap.has(selectedCode) && (
              <button
                type="button"
                onClick={() => void handleDeletePolicy()}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Reset Rule
              </button>
            )}
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#DFC07A] px-4 py-1.5 text-xs font-bold text-[#0B1017] hover:bg-[#EBD296] disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" />
              {saving ? "Saving…" : isHy ? "Պահպանել տարածաշրջանը" : "Save & Enforce Region"}
            </button>
          </div>
        </div>

        {/* Subtabs */}
        <div className="flex flex-wrap gap-1.5 rounded-xl bg-[#0D141D] p-1">
          {[
            { id: "firewall", label: isHy ? "Արգելքներ և Առավելություններ" : "Firewall, Locks & Perks", icon: Lock },
            { id: "assets", label: isHy ? "Սերվերներ, Կայքեր և Լոգեր" : "Servers, Sites & Traffic", icon: Server },
            { id: "ui", label: isHy ? "Սեզոնային / AI UI Դիզայն" : "Seasonal, Holiday & AI UI", icon: Palette }
          ].map(t => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id as typeof subTab)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                  subTab === t.id ? "bg-[#192434] text-[#DFC07A]" : "text-[#8FA2B7] hover:text-[#ECF1F7]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        {subTab === "firewall" && (
          <div className="grid gap-5 lg:grid-cols-2">
            {/* Access Mode + Feature Locks */}
            <div className="rounded-xl border border-[#1E2C3D] bg-[#0D141D] p-4 space-y-4">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#F3F7FC]">
                <ShieldAlert className="h-4 w-4 text-rose-400" />
                <span>Request Routing &amp; Regional Restrictions</span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { id: "allow", label: "Allow Normal Access", desc: "Full standard network access" },
                    { id: "privileged_vip", label: "Privileged VIP", desc: "Fee discounts & priority relay" },
                    { id: "read_only", label: "Read-Only Mode", desc: "Blocks all writes/mutations" },
                    { id: "block_requests", label: "Block Requests (451)", desc: "Admin still bypasses safely" }
                  ] as Array<{ id: GeoAccessMode; label: string; desc: string }>
                ).map(mode => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setDraft({ ...draft, accessMode: mode.id })}
                    className={`rounded-xl border p-3 text-left transition-colors ${
                      draft.accessMode === mode.id
                        ? mode.id === "block_requests"
                          ? "border-rose-400 bg-rose-500/15"
                          : "border-[#DFC07A] bg-[#192434]"
                        : "border-[#223042] bg-[#0A0F16]"
                    }`}
                  >
                    <div className="text-xs font-bold text-[#F3F7FC]">{mode.label}</div>
                    <div className="mt-0.5 text-[10.5px] text-[#8FA2B7]">{mode.desc}</div>
                  </button>
                ))}
              </div>

              <div className="grid gap-2 sm:grid-cols-2 text-xs pt-2 border-t border-[#1E2C3D]">
                {[
                  { key: "disableApps", label: "Lock App Store Installs" },
                  { key: "disablePublishing", label: "Lock Site Publishing" },
                  { key: "disableStore", label: "Lock Marketplace Orders" },
                  { key: "disableMessenger", label: "Lock Messenger Sends" },
                  { key: "disableCloud", label: "Lock Cloud Deploys" }
                ].map(item => (
                  <label
                    key={item.key}
                    className="flex cursor-pointer items-center justify-between rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-[#ECF1F7]"
                  >
                    <span>{item.label}</span>
                    <input
                      type="checkbox"
                      checked={Boolean(draft.restrictions[item.key as keyof typeof draft.restrictions])}
                      onChange={e =>
                        setDraft({
                          ...draft,
                          restrictions: { ...draft.restrictions, [item.key]: e.target.checked }
                        })
                      }
                      className="accent-rose-400"
                    />
                  </label>
                ))}
              </div>

              <label className="block space-y-1 text-xs text-[#8FA2B7]">
                <span>Notice shown to blocked users</span>
                <input
                  value={draft.restrictions.blockedNotice}
                  onChange={e =>
                    setDraft({
                      ...draft,
                      restrictions: { ...draft.restrictions, blockedNotice: e.target.value }
                    })
                  }
                  className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
                />
              </label>
            </div>

            {/* Regional Privileges */}
            <div className="rounded-xl border border-[#1E2C3D] bg-[#0D141D] p-4 space-y-4">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#F3F7FC]">
                <Crown className="h-4 w-4 text-[#DFC07A]" />
                <span>Regional Privileges &amp; Economic Perks</span>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-xs text-[#8FA2B7]">
                  <span className="flex justify-between">
                    <span>Fee Discount (%)</span>
                    <span className="font-mono text-[#DFC07A]">{draft.privileges.feeDiscountPct}%</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={draft.privileges.feeDiscountPct}
                    onChange={e =>
                      setDraft({
                        ...draft,
                        privileges: { ...draft.privileges, feeDiscountPct: Number(e.target.value) }
                      })
                    }
                    className="w-full accent-[#DFC07A]"
                  />
                </label>

                <label className="space-y-1 text-xs text-[#8FA2B7]">
                  <span className="flex justify-between">
                    <span>Compute / Task Multiplier</span>
                    <span className="font-mono text-[#4EC49F]">{draft.privileges.rewardMultiplier.toFixed(1)}x</span>
                  </span>
                  <input
                    type="range"
                    min={1}
                    max={3}
                    step={0.1}
                    value={draft.privileges.rewardMultiplier}
                    onChange={e =>
                      setDraft({
                        ...draft,
                        privileges: { ...draft.privileges, rewardMultiplier: Number(e.target.value) }
                      })
                    }
                    className="w-full accent-[#4EC49F]"
                  />
                </label>
              </div>

              <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[#223042] bg-[#0A0F16] px-3.5 py-2.5 text-xs text-[#ECF1F7]">
                <span>Priority Federation Mesh Relay Routing</span>
                <input
                  type="checkbox"
                  checked={draft.privileges.priorityRelay}
                  onChange={e =>
                    setDraft({
                      ...draft,
                      privileges: { ...draft.privileges, priorityRelay: e.target.checked }
                    })
                  }
                  className="accent-[#4EC49F]"
                />
              </label>

              <label className="block space-y-1 text-xs text-[#8FA2B7]">
                <span>Regional Header Badge Label (e.g. &quot;Yerevan VIP&quot; or &quot;Priority Zone&quot;)</span>
                <input
                  value={draft.privileges.badgeLabel}
                  onChange={e =>
                    setDraft({
                      ...draft,
                      privileges: { ...draft.privileges, badgeLabel: e.target.value }
                    })
                  }
                  placeholder="Optional perk badge shown to users in this region…"
                  className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
                />
              </label>
            </div>
          </div>
        )}

        {subTab === "assets" && (
          <div className="grid gap-4 lg:grid-cols-2">
            {/* Nodes & Storage */}
            <div className="rounded-xl border border-[#1E2C3D] bg-[#0D141D] p-4 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#F3F7FC]">
                Servers &amp; Storage Pools in {selectedCode} ({(inspectData?.nodes.length || 0) + (inspectData?.storageServers.length || 0)})
              </h4>
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {inspectData?.nodes.map(n => (
                  <div key={n.nodeId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#223042] bg-[#0A0F16] p-2.5 text-xs">
                    <div>
                      <div className="font-mono font-semibold text-[#ECF1F7]">{n.clusterName} ({n.nodeId})</div>
                      <div className="text-[11px] text-[#8FA2B7]">{n.regionBucket} · {n.protocol} · {n.cpuCores}c / {n.storageGb}GB</div>
                    </div>
                    <span className={`rounded px-2 py-0.5 text-[10px] font-bold ${n.status === "online" ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300"}`}>
                      {n.status}
                    </span>
                  </div>
                ))}
                {inspectData?.storageServers.map(s => (
                  <div key={s.serverId} className="flex items-center justify-between gap-2 rounded-lg border border-[#223042] bg-[#0A0F16] p-2.5 text-xs">
                    <div>
                      <div className="font-semibold text-[#DFC07A]">{s.label}</div>
                      <div className="text-[11px] text-[#8FA2B7]">{s.region} · {s.role}</div>
                    </div>
                    <span className="rounded bg-[#182433] px-2 py-0.5 font-mono text-[10px] text-[#4EC49F]">storage pool</span>
                  </div>
                ))}
                {(inspectData?.nodes.length || 0) === 0 && (inspectData?.storageServers.length || 0) === 0 && (
                  <p className="text-xs text-[#7E92A8]">No nodes or storage pools currently pinned to {selectedCode}.</p>
                )}
              </div>
            </div>

            {/* Sites, Apps & Recent Geo Traffic */}
            <div className="rounded-xl border border-[#1E2C3D] bg-[#0D141D] p-4 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#F3F7FC]">
                Published Sites ({inspectData?.sites.length ?? 0}) &amp; Live Request Log ({inspectData?.recentLogs.length ?? 0})
              </h4>
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {inspectData?.sites.map(site => (
                  <div key={site.domain} className="flex items-center justify-between gap-2 rounded-lg border border-[#223042] bg-[#0A0F16] p-2.5 text-xs">
                    <div>
                      <div className="font-mono font-semibold text-[#4EC49F]">{site.domain}</div>
                      <div className="text-[11px] text-[#8FA2B7]">{site.title} · {site.category}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => openBrowserTarget(`awe://${site.domain}`)}
                      className="rounded border border-[#2B3C52] px-2.5 py-1 text-[11px] text-[#DFC07A] hover:border-[#DFC07A]"
                    >
                      Open Site
                    </button>
                  </div>
                ))}
                {inspectData?.recentLogs.slice(0, 15).map(log => (
                  <div key={log.id} className="flex items-center justify-between gap-2 rounded border border-[#1E2C3D] bg-[#0A0F16] px-2.5 py-1.5 font-mono text-[10.5px]">
                    <span className="truncate text-[#ECF1F7]">{log.countryCode} · {log.method} {log.path}</span>
                    <span className={log.actionTaken === "blocked" ? "text-rose-400" : log.actionTaken === "restricted" ? "text-amber-300" : "text-[#4EC49F]"}>
                      {log.actionTaken}
                    </span>
                  </div>
                ))}
                {(inspectData?.sites.length || 0) === 0 && (inspectData?.recentLogs.length || 0) === 0 && (
                  <p className="text-xs text-[#7E92A8]">No regional traffic or site activity recorded yet for {selectedCode}.</p>
                )}
              </div>
            </div>
          </div>
        )}

        {subTab === "ui" && (
          <div className="space-y-4">
            {/* Built-in Seasonal / Holiday Presets */}
            <div className="grid gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
              {SEASONAL_UI_PRESETS.map(p => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyPreset(p.id)}
                  className={`rounded-xl border p-3 text-left transition-colors ${
                    draft.uiTheme.presetId === p.id
                      ? "border-[#DFC07A] bg-[#192434]"
                      : "border-[#223042] bg-[#0D141D] hover:border-[#32455D]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-bold text-[#F3F7FC] truncate">{isHy ? p.labelHy : p.label}</span>
                    <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: p.accentHex }} />
                  </div>
                  <div className="mt-1 font-mono text-[10px] text-[#4EC49F]">effect: {p.particleEffect}</div>
                </button>
              ))}
            </div>

            {/* AI Regional UI Generator */}
            <div className="rounded-xl border border-[#DFC07A]/35 bg-[#DFC07A]/8 p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-[#DFC07A]">
                <Wand2 className="h-4 w-4" />
                <span>AI Regional UI Designer (Powered by server-side Gemini AI)</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  value={aiPrompt}
                  onChange={e => setAiPrompt(e.target.value)}
                  placeholder="e.g. Սարքիր հայկական տոնական Վարդավառ թեմա կապույտ ջրի կաթիլներով և ոսկե տառերով…"
                  className="min-w-[260px] flex-1 rounded-lg border border-[#2B3C52] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
                />
                <button
                  type="button"
                  disabled={aiBusy}
                  onClick={() => void handleGenerateAiTheme()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#DFC07A] px-4 py-2 text-xs font-bold text-[#0B1017] hover:bg-[#EBD296] disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {aiBusy ? "AI Designing…" : "Ask AI to Design UI"}
                </button>
              </div>
            </div>

            {/* Fine-grained Regional Theme Controls */}
            <div className="grid gap-3 sm:grid-cols-3 rounded-xl border border-[#1E2C3D] bg-[#0D141D] p-4">
              <label className="space-y-1 text-xs text-[#8FA2B7]">
                <span>Regional Particle Effect</span>
                <select
                  value={draft.uiTheme.particleEffect}
                  onChange={e =>
                    setDraft({
                      ...draft,
                      uiTheme: { ...draft.uiTheme, particleEffect: e.target.value as RegionalParticleEffect }
                    })
                  }
                  className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
                >
                  <option value="none">None (Standard Motes)</option>
                  <option value="snow">Snowflakes (Ամանոր / Ձմեռ)</option>
                  <option value="petals">Spring Petals (Գարուն)</option>
                  <option value="leaves">Autumn Leaves (Աշուն)</option>
                  <option value="sunbeams">Golden Sunbeams (Ամառ)</option>
                  <option value="frost">Arctic Frost Crystals</option>
                  <option value="waterdrops">Waterdrops (Վարդավառ)</option>
                  <option value="sparks">Festival Golden Sparks</option>
                  <option value="aurora">Cyber Aurora</option>
                </select>
              </label>

              <label className="space-y-1 text-xs text-[#8FA2B7]">
                <span>Accent &amp; Teal Colors</span>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={draft.uiTheme.accentHex}
                    onChange={e => setDraft({ ...draft, uiTheme: { ...draft.uiTheme, accentHex: e.target.value } })}
                    className="h-9 w-12 rounded border border-[#223042] bg-transparent"
                  />
                  <input
                    type="color"
                    value={draft.uiTheme.tealHex}
                    onChange={e => setDraft({ ...draft, uiTheme: { ...draft.uiTheme, tealHex: e.target.value } })}
                    className="h-9 w-12 rounded border border-[#223042] bg-transparent"
                  />
                  <input
                    type="color"
                    value={draft.uiTheme.canvasBgHex}
                    onChange={e => setDraft({ ...draft, uiTheme: { ...draft.uiTheme, canvasBgHex: e.target.value } })}
                    className="h-9 w-12 rounded border border-[#223042] bg-transparent"
                  />
                </div>
              </label>

              <label className="space-y-1 text-xs text-[#8FA2B7]">
                <span>Regional Greeting / Holiday Banner</span>
                <input
                  value={draft.uiTheme.greeting}
                  onChange={e => setDraft({ ...draft, uiTheme: { ...draft.uiTheme, greeting: e.target.value } })}
                  placeholder="Greeting shown at top of AWENET in this region…"
                  className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
                />
              </label>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
