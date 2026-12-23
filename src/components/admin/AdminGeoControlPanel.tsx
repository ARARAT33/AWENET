import React, { useCallback, useEffect, useState } from "react";
import {
  Check,
  Crown,
  Droplets,
  Eye,
  Flame,
  Flower2,
  Globe,
  Leaf,
  Lock,
  Palette,
  RefreshCw,
  Send,
  Server,
  ShieldAlert,
  Snowflake,
  Sparkles,
  Sun,
  Trash2,
  Wand2,
  X
} from "lucide-react";
import { apiRequest } from "../../core/api";
import { useAwenet } from "../../context/AwenetContext";
import {
  APP_ICON_PRESETS,
  resolveAppIconConfig,
  type AppIconConfig,
  type AppIconVariant
} from "../../core/appIconEngine";
import { countryFlagEmoji } from "../../core/worldCountries";
import {
  createDefaultGeoPolicy,
  findRegionDescriptor,
  SEASONAL_UI_PRESETS,
  WORLD_REGIONS,
  type GeoAccessMode,
  type GeoPolicyRecord,
  type RegionalParticleEffect
} from "../../core/geoControlEngine";
import { AwenetAnimatedLogo } from "../AwenetAnimatedLogo";
import { AdminWorldMap, type CountryQuickAction } from "./AdminWorldMap";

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

function getPresetIcon(id: string) {
  switch (id) {
    case "winter":
      return Snowflake;
    case "spring":
      return Flower2;
    case "summer":
      return Sun;
    case "autumn":
      return Leaf;
    case "new_year":
      return Sparkles;
    case "vardavar":
      return Droplets;
    case "armenian_heritage":
      return Flame;
    default:
      return Palette;
  }
}

export function AdminGeoControlPanel({
  notify,
  lang = "en"
}: {
  notify: (msg: string) => void;
  lang?: "en" | "hy";
}) {
  const isHy = lang === "hy";
  const {
    geoPreviewCode,
    setGeoPreviewCode,
    refreshGeoPolicy,
    openBrowserTarget,
    appearance,
    refreshAppearance,
    activeAppIcon
  } = useAwenet();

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

  // Global Branding / App Icon Studio state
  const [globalBrandTitle, setGlobalBrandTitle] = useState(appearance.brandTitle || "AWENET");
  const [globalBadgeText, setGlobalBadgeText] = useState(appearance.badgeText || "NET");
  const [globalPreset, setGlobalPreset] = useState(appearance.seasonalPreset || "default");
  const [globalIconVariant, setGlobalIconVariant] = useState<AppIconVariant>(
    (appearance.appIconVariant as AppIconVariant) || "default"
  );
  const [globalIconColorA, setGlobalIconColorA] = useState(appearance.appIconColorA || "#8F4F43");
  const [globalIconColorB, setGlobalIconColorB] = useState(appearance.appIconColorB || "#DFC07A");
  const [globalIconBg, setGlobalIconBg] = useState(appearance.appIconBg || "#FFFBF9");
  const [globalIconSymbol, setGlobalIconSymbol] = useState<AppIconConfig["symbol"]>(
    (appearance.appIconSymbol as AppIconConfig["symbol"]) || "mesh"
  );
  const [savingGlobal, setSavingGlobal] = useState(false);

  // Inline regional banner broadcast modal
  const [noticeModal, setNoticeModal] = useState<{ code: string; name: string; message: string } | null>(null);

  useEffect(() => {
    setGlobalBrandTitle(appearance.brandTitle || "AWENET");
    setGlobalBadgeText(appearance.badgeText || "NET");
    setGlobalPreset(appearance.seasonalPreset || "default");
    setGlobalIconVariant((appearance.appIconVariant as AppIconVariant) || "default");
    setGlobalIconColorA(appearance.appIconColorA || "#8F4F43");
    setGlobalIconColorB(appearance.appIconColorB || "#DFC07A");
    setGlobalIconBg(appearance.appIconBg || "#FFFBF9");
    setGlobalIconSymbol((appearance.appIconSymbol as AppIconConfig["symbol"]) || "mesh");
  }, [appearance]);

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

  const upsertCountryPolicy = async (code: string, nextPolicy: GeoPolicyRecord, successMsg: string) => {
    const desc = findRegionDescriptor(code);
    if (!desc) {
      notify(`Unknown region code: ${code}`);
      return;
    }
    await apiRequest("PUT", `/api/admin/geo/policies/${encodeURIComponent(desc.code)}`, {
      regionName: desc.name,
      regionType: desc.type,
      continentCode: desc.continentCode,
      accessMode: nextPolicy.accessMode,
      restrictions: nextPolicy.restrictions,
      privileges: nextPolicy.privileges,
      uiTheme: nextPolicy.uiTheme
    });
    await Promise.all([loadPolicies(), loadInspect(desc.code), refreshGeoPolicy(geoPreviewCode || desc.code)]);
    notify(successMsg);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const desc = findRegionDescriptor(selectedCode)!;
      await upsertCountryPolicy(
        selectedCode,
        draft,
        isHy ? `${desc.nameHy} կանոնները պահպանվեցին։` : `Saved policy & UI theme for ${desc.name}.`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to save geo policy.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeletePolicy = async (code = selectedCode) => {
    try {
      await apiRequest("DELETE", `/api/admin/geo/policies/${encodeURIComponent(code)}`);
      await Promise.all([loadPolicies(), loadInspect(code), refreshGeoPolicy()]);
      notify(`Reset policy for ${code} to Global Default.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not delete policy.");
    }
  };

  // Handler for all actions from the OpenStreetMap English Right-Click Context Menu
  const handleQuickAction = async (action: CountryQuickAction) => {
    const desc = findRegionDescriptor(action.code);
    if (!desc) return;
    setSelectedCode(action.code);
    const existing = policyMap.get(action.code.toUpperCase()) || createDefaultGeoPolicy(desc);

    try {
      if (action.type === "select") {
        document.getElementById("aw-geo-workbench")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        return;
      }

      if (action.type === "preview") {
        const next = geoPreviewCode === action.code ? null : action.code;
        setGeoPreviewCode(next);
        void refreshGeoPolicy(next || undefined);
        notify(next ? `Previewing ${action.name} (${action.code}) UI on your screen.` : "Exited regional preview.");
        return;
      }

      if (action.type === "set_mode" && action.mode) {
        const next: GeoPolicyRecord = {
          ...existing,
          accessMode: action.mode,
          privileges:
            action.mode === "privileged_vip"
              ? {
                  ...existing.privileges,
                  feeDiscountPct: Math.max(25, existing.privileges.feeDiscountPct || 0),
                  rewardMultiplier: Math.max(1.5, existing.privileges.rewardMultiplier || 1),
                  priorityRelay: true,
                  badgeLabel: existing.privileges.badgeLabel || `${action.code} VIP`
                }
              : existing.privileges
        };
        await upsertCountryPolicy(
          action.code,
          next,
          `${action.name} (${action.code}) set to ${action.mode.replace(/_/g, " ").toUpperCase()}.`
        );
        return;
      }

      if (action.type === "quarantine") {
        const next: GeoPolicyRecord = {
          ...existing,
          accessMode: "block_requests",
          restrictions: {
            ...existing.restrictions,
            disableApps: true,
            disablePublishing: true,
            disableStore: true,
            disableMessenger: true,
            disableCloud: true,
            blockedNotice: `${action.name} is temporarily quarantined by AWENET Governance.`
          }
        };
        await upsertCountryPolicy(action.code, next, `Quarantined ${action.name} (${action.code}) — all requests & features locked.`);
        return;
      }

      if (action.type === "toggle_restriction" && action.restrictionKey) {
        const prevVal = Boolean(existing.restrictions[action.restrictionKey]);
        const next: GeoPolicyRecord = {
          ...existing,
          restrictions: {
            ...existing.restrictions,
            [action.restrictionKey]: !prevVal
          }
        };
        await upsertCountryPolicy(
          action.code,
          next,
          `${!prevVal ? "Locked" : "Unlocked"} ${action.restrictionKey.replace("disable", "")} in ${action.name}.`
        );
        return;
      }

      if (action.type === "apply_theme" && action.presetId) {
        const preset = SEASONAL_UI_PRESETS.find(p => p.id === action.presetId);
        if (!preset) return;
        const next: GeoPolicyRecord = {
          ...existing,
          uiTheme: {
            ...existing.uiTheme,
            presetId: preset.id,
            customName: preset.label,
            accentHex: preset.accentHex,
            tealHex: preset.tealHex,
            canvasBgHex: preset.canvasBgHex,
            surfaceBgHex: preset.surfaceBgHex,
            textHex: preset.textHex,
            particleEffect: preset.particleEffect,
            greeting: preset.greeting,
            customCss: preset.customCss
          }
        };
        setGeoPreviewCode(action.code);
        await upsertCountryPolicy(
          action.code,
          next,
          `Applied ${preset.label.replace(/\s*\([^)]*\)/, "")} theme to ${action.name} (live preview enabled).`
        );
        return;
      }

      if (action.type === "reset_theme") {
        const def = SEASONAL_UI_PRESETS[0];
        const next: GeoPolicyRecord = {
          ...existing,
          uiTheme: {
            ...existing.uiTheme,
            presetId: "default",
            customName: "",
            accentHex: def.accentHex,
            tealHex: def.tealHex,
            canvasBgHex: def.canvasBgHex,
            surfaceBgHex: def.surfaceBgHex,
            textHex: def.textHex,
            particleEffect: "none",
            greeting: "",
            customCss: ""
          }
        };
        await upsertCountryPolicy(action.code, next, `Cleared theme for ${action.name}.`);
        return;
      }

      if (action.type === "reset_policy") {
        await handleDeletePolicy(action.code);
        return;
      }

      if (action.type === "broadcast") {
        setNoticeModal({
          code: action.code,
          name: action.name,
          message: existing.uiTheme.greeting || `Important network notice for ${action.name} (${action.code})`
        });
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : "Action failed.");
    }
  };

  const handleSaveGlobalAppearance = async (override?: Partial<{
    seasonalPreset: string;
    appIconVariant: AppIconVariant;
    appIconColorA: string;
    appIconColorB: string;
    appIconBg: string;
    appIconSymbol: AppIconConfig["symbol"];
  }>) => {
    setSavingGlobal(true);
    try {
      await apiRequest("PUT", "/api/admin/appearance", {
        brandTitle: globalBrandTitle.trim() || "AWENET",
        badgeText: globalBadgeText.trim(),
        seasonalPreset: override?.seasonalPreset ?? globalPreset,
        appIconVariant: override?.appIconVariant ?? globalIconVariant,
        appIconColorA: override?.appIconColorA ?? globalIconColorA,
        appIconColorB: override?.appIconColorB ?? globalIconColorB,
        appIconBg: override?.appIconBg ?? globalIconBg,
        appIconSymbol: override?.appIconSymbol ?? globalIconSymbol,
        defaultTheme: "light"
      });
      await refreshAppearance();
      notify("Global theme, animations & app icon updated live for everyone!");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to update global appearance.");
    } finally {
      setSavingGlobal(false);
    }
  };

  const applyGlobalSeasonOneClick = async (presetId: string) => {
    const p = SEASONAL_UI_PRESETS.find(item => item.id === presetId);
    const iconCfg = APP_ICON_PRESETS[(p?.iconVariant || "default") as Exclude<AppIconVariant, "custom">] || APP_ICON_PRESETS.default;
    setGlobalPreset(presetId);
    setGlobalIconVariant(iconCfg.variant);
    setGlobalIconColorA(iconCfg.colorA);
    setGlobalIconColorB(iconCfg.colorB);
    setGlobalIconBg(iconCfg.bgHex);
    setGlobalIconSymbol(iconCfg.symbol);
    await handleSaveGlobalAppearance({
      seasonalPreset: presetId,
      appIconVariant: iconCfg.variant,
      appIconColorA: iconCfg.colorA,
      appIconColorB: iconCfg.colorB,
      appIconBg: iconCfg.bgHex,
      appIconSymbol: iconCfg.symbol
    });
  };

  const applyPresetToRegion = (presetId: string) => {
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
      notify("AI generated a bright regional theme! Review colors & click Save & Enforce Region.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "AI theme generator failed.");
    } finally {
      setAiBusy(false);
    }
  };

  const selectedDesc = findRegionDescriptor(selectedCode) || WORLD_REGIONS[0];
  const previewIconConfig = resolveAppIconConfig({
    appIconVariant: globalIconVariant,
    appIconColorA: globalIconColorA,
    appIconColorB: globalIconColorB,
    appIconBg: globalIconBg,
    appIconSymbol: globalIconSymbol,
    seasonalPreset: globalPreset
  });

  return (
    <div className="space-y-6">
      {/* Global Bright Seasonal Themes & Dynamic App Icon Studio */}
      <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <AwenetAnimatedLogo
              size="md"
              iconConfig={previewIconConfig}
              brandTitle={globalBrandTitle || "AWENET"}
              badgeText={globalBadgeText}
            />
            <div>
              <h2 className="font-display text-base font-bold text-[#F3F7FC]">
                {isHy
                  ? "Սեզոնային Բաց Թեմաներ և Դինամիկ Հավելվածի Իկոն"
                  : "Global Seasonal Themes & Dynamic App Icon Studio"}
              </h2>
              <p className="text-xs text-[#8FA2B7]">
                {isHy
                  ? "1 քլիկով փոխեք ամբողջ AWENET-ի տեսքը, անիմացիաները (փաթիլներ, ծաղիկներ, տերևներ, աստղեր) և անգամ հավելվածի իկոնը։"
                  : "One-click bright seasonal UI themes with vector animations (snowflakes, petals, leaves, stars, sunbeams) that also swap the live app icon & favicon."}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={savingGlobal}
            onClick={() => void handleSaveGlobalAppearance()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#DFC07A] px-4 py-2 text-xs font-bold text-[#0B1017] hover:bg-[#EBD296] disabled:opacity-50"
          >
            <Check className="h-3.5 w-3.5" />
            {savingGlobal ? "Applying…" : "Save Global Icon & Theme"}
          </button>
        </div>

        {/* One-Click Bright Seasonal Theme Cards */}
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5">
          {SEASONAL_UI_PRESETS.map(p => {
            const Icon = getPresetIcon(p.id);
            const active = globalPreset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                disabled={savingGlobal}
                onClick={() => void applyGlobalSeasonOneClick(p.id)}
                className={`group relative overflow-hidden rounded-xl border p-3 text-left transition-all ${
                  active
                    ? "ring-2 ring-offset-1 ring-[#DFC07A] border-[#DFC07A]"
                    : "border-[#223042] hover:border-[#32455D]"
                }`}
                style={{
                  background: `linear-gradient(135deg, ${p.canvasBgHex} 0%, ${p.surfaceBgHex} 100%)`,
                  color: p.textHex
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="flex h-8 w-8 items-center justify-center rounded-lg border shadow-xs"
                    style={{ backgroundColor: "#FFFFFF", borderColor: `${p.accentHex}44`, color: p.accentHex }}
                  >
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="h-2.5 w-2.5 rounded-full border border-black/10" style={{ backgroundColor: p.accentHex }} />
                    <span className="h-2.5 w-2.5 rounded-full border border-black/10" style={{ backgroundColor: p.tealHex }} />
                  </span>
                </div>
                <div className="mt-2.5 text-xs font-bold leading-snug">
                  {isHy ? p.labelHy : p.label.replace(/\s*\([^)]*\)/, "")}
                </div>
                <div className="mt-0.5 font-mono text-[10px] opacity-70">
                  fx: {p.particleEffect} {active ? "· LIVE" : ""}
                </div>
              </button>
            );
          })}
        </div>

        {/* Custom App Icon & Branding Controls */}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 rounded-xl border border-[#1E2C3D] bg-[#0D141D] p-3.5 text-xs">
          <label className="space-y-1 text-[#8FA2B7]">
            <span>App Brand Title</span>
            <input
              value={globalBrandTitle}
              onChange={e => setGlobalBrandTitle(e.target.value)}
              className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-1.5 text-xs text-[#ECF1F7]"
            />
          </label>
          <label className="space-y-1 text-[#8FA2B7]">
            <span>Logo Badge Text</span>
            <input
              value={globalBadgeText}
              onChange={e => setGlobalBadgeText(e.target.value)}
              maxLength={10}
              className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-1.5 text-xs text-[#ECF1F7]"
            />
          </label>
          <label className="space-y-1 text-[#8FA2B7]">
            <span>App Icon Symbol</span>
            <select
              value={globalIconSymbol}
              onChange={e => {
                setGlobalIconVariant("custom");
                setGlobalIconSymbol(e.target.value as AppIconConfig["symbol"]);
              }}
              className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-1.5 text-xs text-[#ECF1F7]"
            >
              <option value="mesh">AWENET Mesh Globe</option>
              <option value="snowflake">Winter Snowflake</option>
              <option value="blossom">Spring Blossom</option>
              <option value="sun">Summer Sun</option>
              <option value="leaf">Autumn Maple Leaf</option>
              <option value="star">New Year Star</option>
              <option value="droplet">Water Splash</option>
              <option value="ararat">Mount Ararat</option>
              <option value="aurora">Opal Aurora</option>
              <option value="shield">Sovereign Shield</option>
            </select>
          </label>
          <label className="space-y-1 text-[#8FA2B7]">
            <span>Icon Gradient &amp; Background</span>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={globalIconColorA}
                onChange={e => {
                  setGlobalIconVariant("custom");
                  setGlobalIconColorA(e.target.value);
                }}
                title="Primary Icon Color"
                className="h-8 w-10 rounded border border-[#223042] bg-transparent"
              />
              <input
                type="color"
                value={globalIconColorB}
                onChange={e => {
                  setGlobalIconVariant("custom");
                  setGlobalIconColorB(e.target.value);
                }}
                title="Secondary Icon Color"
                className="h-8 w-10 rounded border border-[#223042] bg-transparent"
              />
              <input
                type="color"
                value={globalIconBg}
                onChange={e => {
                  setGlobalIconVariant("custom");
                  setGlobalIconBg(e.target.value);
                }}
                title="Icon Background Color"
                className="h-8 w-10 rounded border border-[#223042] bg-transparent"
              />
            </div>
          </label>
          <div className="flex items-end">
            <div className="flex w-full items-center gap-2.5 rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-1.5">
              <AwenetAnimatedLogo size="sm" iconConfig={activeAppIcon} />
              <div className="min-w-0">
                <div className="text-[10.5px] font-bold text-[#F3F7FC] truncate">Live Tab Icon</div>
                <div className="font-mono text-[9.5px] text-[#4EC49F] truncate">
                  {activeAppIcon.symbol} · synced
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Real OpenStreetMap World Control Map (All 241 Countries Individually) */}
      <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Globe className="h-5 w-5 text-[#DFC07A]" />
            <div>
              <h2 className="font-display text-base font-bold text-[#F3F7FC]">
                {isHy
                  ? "Իրական OpenStreetMap Աշխարհի Քարտեզ (Բոլոր Երկրները)"
                  : "Real OpenStreetMap World Control Map (All Countries)"}
              </h2>
              <p className="text-xs text-[#8FA2B7]">
                {isHy
                  ? "Ձախ քլիկով ընտրեք երկիրը, աջ քլիկով բացեք անգլալեզու հատուկ ընտրացանկը՝ արգելելու, կարանտին անելու, VIP տալու կամ սեզոնային թեմա դնելու համար։"
                  : "Left-click any country to inspect its servers & sites. Right-click any country for the full English actions menu (Block, Quarantine, VIP, Feature Locks, Seasonal Themes, Notice)."}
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

        <AdminWorldMap
          selectedCode={selectedCode}
          policies={policies}
          stats={stats}
          onSelectCountry={code => setSelectedCode(code)}
          onQuickAction={action => void handleQuickAction(action)}
        />
      </section>

      {/* Selected Country / Region Workbench */}
      <section id="aw-geo-workbench" className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E2C3D] pb-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xl leading-none">{countryFlagEmoji(selectedDesc.code)}</span>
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
            { id: "ui", label: isHy ? "Սեզոնային / AI UI Դիզայն" : "Regional Seasonal & AI UI", icon: Palette }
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
                <span>Regional Header Badge Label</span>
                <input
                  value={draft.privileges.badgeLabel}
                  onChange={e =>
                    setDraft({
                      ...draft,
                      privileges: { ...draft.privileges, badgeLabel: e.target.value }
                    })
                  }
                  placeholder="Optional perk badge shown to users in this country…"
                  className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
                />
              </label>
            </div>
          </div>
        )}

        {subTab === "assets" && (
          <div className="grid gap-4 lg:grid-cols-2">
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
            <div className="grid gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
              {SEASONAL_UI_PRESETS.map(p => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyPresetToRegion(p.id)}
                  className={`rounded-xl border p-3 text-left transition-colors ${
                    draft.uiTheme.presetId === p.id
                      ? "ring-2 ring-[#DFC07A] border-[#DFC07A]"
                      : "border-[#223042] hover:border-[#32455D]"
                  }`}
                  style={{
                    background: `linear-gradient(135deg, ${p.canvasBgHex}, ${p.surfaceBgHex})`,
                    color: p.textHex
                  }}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-bold truncate">{isHy ? p.labelHy : p.label.replace(/\s*\([^)]*\)/, "")}</span>
                    <span className="h-3 w-3 shrink-0 rounded-full border border-black/15" style={{ backgroundColor: p.accentHex }} />
                  </div>
                  <div className="mt-1 font-mono text-[10px] opacity-75">effect: {p.particleEffect}</div>
                </button>
              ))}
            </div>

            <div className="rounded-xl border border-[#DFC07A]/35 bg-[#DFC07A]/8 p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-[#DFC07A]">
                <Wand2 className="h-4 w-4" />
                <span>AI Regional UI Designer (Bright Seasonal Palettes)</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  value={aiPrompt}
                  onChange={e => setAiPrompt(e.target.value)}
                  placeholder="e.g. Bright pastel cherry blossom spring theme with soft pink petals and crisp green accents…"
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

            <div className="grid gap-3 sm:grid-cols-3 rounded-xl border border-[#1E2C3D] bg-[#0D141D] p-4">
              <label className="space-y-1 text-xs text-[#8FA2B7]">
                <span>Regional Particle Animation</span>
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
                  <option value="snow">Snowflakes (Ձմեռ / Winter)</option>
                  <option value="newyear">New Year Stars &amp; Snow (Ամանորյա)</option>
                  <option value="petals">Sakura Petals (Գարուն / Spring)</option>
                  <option value="leaves">Maple Leaves (Աշուն / Autumn)</option>
                  <option value="sunbeams">Golden Sunbeams (Ամառ / Summer)</option>
                  <option value="frost">Arctic Frost Crystals</option>
                  <option value="waterdrops">Waterdrops (Վարդավառ)</option>
                  <option value="sparks">Festival Golden Sparks</option>
                  <option value="aurora">Opal Aurora</option>
                </select>
              </label>

              <label className="space-y-1 text-xs text-[#8FA2B7]">
                <span>Accent, Teal &amp; Background</span>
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
                  placeholder="Greeting shown at top of AWENET in this country…"
                  className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
                />
              </label>
            </div>
          </div>
        )}
      </section>

      {/* Regional Banner Notice Modal triggered from right-click menu */}
      {noticeModal && (
        <div
          className="fixed inset-0 z-[2100] flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setNoticeModal(null)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 text-slate-800 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-xl">{countryFlagEmoji(noticeModal.code)}</span>
                <h3 className="font-display text-sm font-bold text-slate-900">
                  Send Banner Notice to {noticeModal.name}
                </h3>
              </div>
              <button type="button" onClick={() => setNoticeModal(null)} className="text-slate-400 hover:text-slate-700">
                <X className="h-4 w-4" />
              </button>
            </div>
            <textarea
              rows={3}
              value={noticeModal.message}
              onChange={e => setNoticeModal({ ...noticeModal, message: e.target.value })}
              placeholder="Write the banner greeting or alert shown to users in this country…"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-900 focus:border-sky-500 focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNoticeModal(null)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const desc = findRegionDescriptor(noticeModal.code);
                  if (!desc) return;
                  const existing = policyMap.get(noticeModal.code) || createDefaultGeoPolicy(desc);
                  await upsertCountryPolicy(
                    noticeModal.code,
                    {
                      ...existing,
                      uiTheme: { ...existing.uiTheme, greeting: noticeModal.message.trim() }
                    },
                    `Banner notice published for ${noticeModal.name}.`
                  );
                  setNoticeModal(null);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-bold text-white hover:bg-slate-800"
              >
                <Send className="h-3.5 w-3.5" />
                Publish Notice
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
