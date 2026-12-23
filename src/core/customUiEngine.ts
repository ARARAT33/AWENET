import type { ModuleId } from "../types/awenet";

export type CustomLayoutMode = "standard" | "top-dock" | "focus" | "custom-code";

export interface CustomNavLink {
  id: string;
  label: string;
  moduleId: ModuleId;
}

export interface LocalCustomUiConfig {
  version: 1;
  enabled: boolean;
  layoutMode: CustomLayoutMode;
  presetId: string;
  accentHex: string;
  tealHex: string;
  canvasBgHex: string;
  surfaceBgHex: string;
  textHex: string;
  fontFamily: "default" | "mono" | "serif" | "geometric";
  borderRadiusPx: number;
  glassBlurPx: number;
  hiddenModules: ModuleId[];
  customLabels: Partial<Record<ModuleId, string>>;
  customBrandTitle: string;
  customTagline: string;
  customCss: string;
  customShellHtml: string;
  customBannerText: string;
  updatedAt: number;
}

export const MODULE_CATALOG: Array<{
  id: ModuleId;
  label: string;
  group: "main" | "tools";
  summary: string;
}> = [
  { id: "browser", label: "Browser", group: "main", summary: "Browse the web and AWENET sites" },
  { id: "messenger", label: "Messenger", group: "main", summary: "Private & group chats by UID" },
  { id: "works", label: "WORKS", group: "main", summary: "Paid tasks with escrow & rewards" },
  { id: "cloud", label: "Cloud", group: "main", summary: "Compute, DB, buckets & billing" },
  { id: "meshnet", label: "Mesh / IPFS", group: "main", summary: "Replicas, Data Centers & Centers" },
  { id: "marketplace", label: "Store", group: "main", summary: "Buy & sell with ONECOIN" },
  { id: "storage", label: "Files", group: "main", summary: "Multi-server distributed files & vault" },
  { id: "onebank", label: "Wallet", group: "main", summary: "Balance & simple transfers" },
  { id: "payments", label: "Payments", group: "main", summary: "Checkout, 1–5% fees & Merchant API" },
  { id: "appstore", label: "Apps", group: "main", summary: "Discover & install apps" },
  { id: "knowledge", label: "Knowledge", group: "main", summary: "Universal search & encyclopedia" },
  { id: "social", label: "Social", group: "main", summary: "Public forums, feed & creators" },
  { id: "compute", label: "Compute", group: "main", summary: "Verifiable compute jobs & escrow" },
  { id: "awework", label: "Office & Docs", group: "main", summary: "Documents, slides, sheets & tasks" },
  { id: "security", label: "Security", group: "main", summary: "PQC, Genesis, recovery & QR" },
  { id: "aweid", label: "Profile", group: "main", summary: "UID, .netskl, passcode & passkeys" },
  { id: "governance", label: "Admin Dash", group: "tools", summary: "Founder Lock, Backups, ONEBANK & AI" },
  { id: "overview", label: "System", group: "tools", summary: "Backend health & audit trail" },
  { id: "twonode", label: "Node Dash", group: "tools", summary: "Network resources & node hosting" },
  { id: "nodesmap", label: "NODESMAP", group: "tools", summary: "Registered topology map" },
  { id: "developer", label: "Developer Dash", group: "tools", summary: "Publish sites, apps & teams" },
  { id: "protocol", label: "Protocol v1", group: "tools", summary: "Open spec, SDKs & conformance" }
];

export const CUSTOM_UI_PRESETS: Array<{
  id: string;
  name: string;
  description: string;
  patch: Partial<LocalCustomUiConfig>;
}> = [
  {
    id: "obsidian_gold",
    name: "Obsidian Gold",
    description: "Classic AWENET dark obsidian & warm sovereign gold",
    patch: {
      accentHex: "#DFC07A",
      tealHex: "#4EC49F",
      canvasBgHex: "#0A0F16",
      surfaceBgHex: "#111924",
      textHex: "#ECF1F7",
      fontFamily: "default",
      borderRadiusPx: 14,
      glassBlurPx: 22
    }
  },
  {
    id: "emerald_cyber",
    name: "Neon Terminal",
    description: "Monospace cyberpunk shell with crisp emerald telemetry",
    patch: {
      accentHex: "#34D399",
      tealHex: "#38BDF8",
      canvasBgHex: "#050A0E",
      surfaceBgHex: "#0B141A",
      textHex: "#E2F8F0",
      fontFamily: "mono",
      borderRadiusPx: 8,
      glassBlurPx: 14
    }
  },
  {
    id: "armenia_tufa",
    name: "Armenian Apricot",
    description: "Warm sunset terracotta & apricot gold inspired by Yerevan",
    patch: {
      accentHex: "#F59E0B",
      tealHex: "#E07A5F",
      canvasBgHex: "#150E0C",
      surfaceBgHex: "#201613",
      textHex: "#FAF2EE",
      fontFamily: "serif",
      borderRadiusPx: 18,
      glassBlurPx: 24
    }
  },
  {
    id: "cobalt_studio",
    name: "Cobalt Workspace",
    description: "Focused slate cobalt for developers & node operators",
    patch: {
      accentHex: "#60A5FA",
      tealHex: "#A78BFA",
      canvasBgHex: "#090D18",
      surfaceBgHex: "#101729",
      textHex: "#EEF2FF",
      fontFamily: "geometric",
      borderRadiusPx: 12,
      glassBlurPx: 20
    }
  }
];

export const DEFAULT_CUSTOM_UI_CONFIG: LocalCustomUiConfig = {
  version: 1,
  enabled: false,
  layoutMode: "standard",
  presetId: "obsidian_gold",
  accentHex: "#DFC07A",
  tealHex: "#4EC49F",
  canvasBgHex: "#0A0F16",
  surfaceBgHex: "#111924",
  textHex: "#ECF1F7",
  fontFamily: "default",
  borderRadiusPx: 14,
  glassBlurPx: 22,
  hiddenModules: [],
  customLabels: {},
  customBrandTitle: "AWENET",
  customTagline: "",
  customCss: "",
  customShellHtml: `<div class="aw-custom-shell">
  <div class="aw-custom-header">
    <div>
      <strong>{{brand}}</strong> · <span>{{alias}}</span> (<code>{{uid}}</code>)
    </div>
    <div>Balance: <strong>{{balance}} ONE</strong></div>
  </div>
  <nav class="aw-custom-nav">
    <button data-aw-nav="browser">Browser</button>
    <button data-aw-nav="messenger">Messenger</button>
    <button data-aw-nav="works">WORKS</button>
    <button data-aw-nav="cloud">Cloud</button>
    <button data-aw-nav="onebank">Wallet</button>
    <button data-aw-nav="aweid">Profile</button>
  </nav>
</div>`,
  customBannerText: "",
  updatedAt: 0
};

export function customUiStorageKey(aweId?: string | null): string {
  const clean = (aweId || "guest").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64) || "guest";
  return `awenet.uiStudio.v1.${clean}`;
}

export function sanitizeHexColor(raw: unknown, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed) || /^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    return trimmed;
  }
  return fallback;
}

/**
 * Strips dangerous patterns from user-written custom CSS while keeping full local styling freedom.
 * Note: This CSS runs strictly on the user's own local browser session ("մենակ իր մոտ").
 */
export function sanitizeLocalCss(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .slice(0, 24000)
    .replace(/@import\b/gi, "/* blocked-import */")
    .replace(/expression\s*\(/gi, "/* blocked-expr */(")
    .replace(/javascript\s*:/gi, "/* blocked-js */:")
    .replace(/<\/style/gi, "/* blocked-close-style */");
}

/**
 * Sanitizes optional custom shell HTML for 100% client-local UI replacement mode.
 * Strips scripts and inline event handlers while keeping semantic layout, buttons with data-aw-nav, and CSS classes.
 */
export function sanitizeLocalShellHtml(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .slice(0, 24000)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/javascript\s*:/gi, "");
}

export function normalizeCustomUiConfig(input: unknown): LocalCustomUiConfig {
  const src = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const layoutMode: CustomLayoutMode =
    src.layoutMode === "top-dock" ||
    src.layoutMode === "focus" ||
    src.layoutMode === "custom-code"
      ? src.layoutMode
      : "standard";
  const fontFamily =
    src.fontFamily === "mono" || src.fontFamily === "serif" || src.fontFamily === "geometric"
      ? src.fontFamily
      : "default";

  const validModuleIds = new Set<string>(MODULE_CATALOG.map(m => m.id));
  const hiddenModules: ModuleId[] = Array.isArray(src.hiddenModules)
    ? Array.from(
        new Set(
          src.hiddenModules
            .filter((x): x is ModuleId => typeof x === "string" && validModuleIds.has(x))
        )
      )
    : [];

  const customLabels: Partial<Record<ModuleId, string>> = {};
  if (src.customLabels && typeof src.customLabels === "object") {
    for (const [k, v] of Object.entries(src.customLabels as Record<string, unknown>)) {
      if (validModuleIds.has(k) && typeof v === "string" && v.trim()) {
        customLabels[k as ModuleId] = v.trim().slice(0, 32);
      }
    }
  }

  return {
    version: 1,
    enabled: Boolean(src.enabled),
    layoutMode,
    presetId: typeof src.presetId === "string" ? src.presetId.slice(0, 48) : "obsidian_gold",
    accentHex: sanitizeHexColor(src.accentHex, DEFAULT_CUSTOM_UI_CONFIG.accentHex),
    tealHex: sanitizeHexColor(src.tealHex, DEFAULT_CUSTOM_UI_CONFIG.tealHex),
    canvasBgHex: sanitizeHexColor(src.canvasBgHex, DEFAULT_CUSTOM_UI_CONFIG.canvasBgHex),
    surfaceBgHex: sanitizeHexColor(src.surfaceBgHex, DEFAULT_CUSTOM_UI_CONFIG.surfaceBgHex),
    textHex: sanitizeHexColor(src.textHex, DEFAULT_CUSTOM_UI_CONFIG.textHex),
    fontFamily,
    borderRadiusPx: Math.max(4, Math.min(28, Number(src.borderRadiusPx) || DEFAULT_CUSTOM_UI_CONFIG.borderRadiusPx)),
    glassBlurPx: Math.max(0, Math.min(36, Number(src.glassBlurPx) || DEFAULT_CUSTOM_UI_CONFIG.glassBlurPx)),
    hiddenModules,
    customLabels,
    customBrandTitle:
      typeof src.customBrandTitle === "string" && src.customBrandTitle.trim()
        ? src.customBrandTitle.trim().slice(0, 28)
        : "AWENET",
    customTagline: typeof src.customTagline === "string" ? src.customTagline.slice(0, 120) : "",
    customCss: sanitizeLocalCss(src.customCss),
    customShellHtml: sanitizeLocalShellHtml(src.customShellHtml) || DEFAULT_CUSTOM_UI_CONFIG.customShellHtml,
    customBannerText: typeof src.customBannerText === "string" ? src.customBannerText.slice(0, 140) : "",
    updatedAt: Number(src.updatedAt) || Date.now()
  };
}

export function buildLocalUiCssBlock(cfg: LocalCustomUiConfig): string {
  if (!cfg.enabled) return "";
  const fontMap: Record<LocalCustomUiConfig["fontFamily"], string> = {
    default: `"DM Sans", "Segoe UI", system-ui, sans-serif`,
    mono: `"JetBrains Mono", ui-monospace, SFMono-Regular, monospace`,
    serif: `Georgia, "Times New Roman", serif`,
    geometric: `"Manrope", "Inter", system-ui, sans-serif`
  };
  return `
:root,
:root[data-theme="dark"],
:root[data-theme="light"] {
  --aw-accent: ${cfg.accentHex};
  --aw-teal: ${cfg.tealHex};
  --aw-bg: ${cfg.canvasBgHex};
  --aw-surface: ${cfg.surfaceBgHex};
  --aw-text: ${cfg.textHex};
  --aw-glass-blur: ${cfg.glassBlurPx}px;
  --aw-custom-radius: ${cfg.borderRadiusPx}px;
}
body, #root,
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root {
  font-family: ${fontMap[cfg.fontFamily]} !important;
  background-color: ${cfg.canvasBgHex} !important;
  color: ${cfg.textHex} !important;
}
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .bg-\\[\\#0A0F16\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .bg-\\[\\#0A0F16\\]\\/90,
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .bg-\\[\\#0B1119\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .bg-\\[\\#090E15\\] {
  background-color: ${cfg.canvasBgHex} !important;
}
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .bg-\\[\\#0D141D\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .bg-\\[\\#0D141D\\]\\/95,
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .bg-\\[\\#0E1520\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .bg-\\[\\#0F1722\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .bg-\\[\\#111924\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .bg-\\[\\#111924\\]\\/95,
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .bg-\\[\\#111A26\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .bg-\\[\\#131C28\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .bg-\\[\\#14202F\\] {
  background-color: ${cfg.surfaceBgHex} !important;
}
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .bg-\\[\\#16202E\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .bg-\\[\\#182433\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .bg-\\[\\#192434\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .bg-\\[\\#1A2636\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .bg-\\[\\#1B2738\\] {
  background-color: color-mix(in srgb, ${cfg.surfaceBgHex} 82%, ${cfg.accentHex} 18%) !important;
}
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root section.rounded-xl,
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root form.rounded-xl,
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .aw-glass {
  background: color-mix(in srgb, ${cfg.surfaceBgHex} 86%, transparent) !important;
  backdrop-filter: blur(${cfg.glassBlurPx}px) saturate(145%) !important;
  -webkit-backdrop-filter: blur(${cfg.glassBlurPx}px) saturate(145%) !important;
  border-color: color-mix(in srgb, ${cfg.accentHex} 24%, transparent) !important;
  border-radius: ${cfg.borderRadiusPx}px !important;
}
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root aside,
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root header {
  background-color: color-mix(in srgb, ${cfg.canvasBgHex} 88%, ${cfg.surfaceBgHex} 12%) !important;
  backdrop-filter: blur(${cfg.glassBlurPx}px) saturate(145%) !important;
  -webkit-backdrop-filter: blur(${cfg.glassBlurPx}px) saturate(145%) !important;
  border-color: color-mix(in srgb, ${cfg.textHex} 15%, transparent) !important;
}
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .text-\\[\\#ECF1F7\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .text-\\[\\#F3F7FC\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .text-\\[\\#F5F8FC\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .text-\\[\\#E4ECF5\\] {
  color: ${cfg.textHex} !important;
}
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .text-\\[\\#B2C2D4\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .text-\\[\\#A7B7C8\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .text-\\[\\#9EB0C3\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .text-\\[\\#92A5B9\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .text-\\[\\#8FA2B7\\] {
  color: color-mix(in srgb, ${cfg.textHex} 76%, ${cfg.surfaceBgHex}) !important;
}
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .text-\\[\\#7E92A8\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .text-\\[\\#6B8098\\] {
  color: color-mix(in srgb, ${cfg.textHex} 58%, ${cfg.surfaceBgHex}) !important;
}
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .text-\\[\\#DFC07A\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .text-\\[\\#EBD296\\] {
  color: ${cfg.accentHex} !important;
}
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .text-\\[\\#4EC49F\\] {
  color: ${cfg.tealHex} !important;
}
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .bg-\\[\\#DFC07A\\] {
  background-color: ${cfg.accentHex} !important;
  color: ${cfg.canvasBgHex} !important;
}
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root input,
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root textarea,
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root select {
  color: ${cfg.textHex} !important;
  background-color: ${cfg.canvasBgHex} !important;
  border-color: color-mix(in srgb, ${cfg.textHex} 22%, transparent) !important;
}
${cfg.customCss}
`.trim();
}

export function renderInterpolatedShellHtml(
  template: string,
  tokens: { brand: string; alias: string; uid: string; balance: string; activeModule: string }
): string {
  const esc = (s: string) =>
    s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  return sanitizeLocalShellHtml(template)
    .replace(/\{\{\s*brand\s*\}\}/gi, esc(tokens.brand))
    .replace(/\{\{\s*alias\s*\}\}/gi, esc(tokens.alias))
    .replace(/\{\{\s*uid\s*\}\}/gi, esc(tokens.uid))
    .replace(/\{\{\s*balance\s*\}\}/gi, esc(tokens.balance))
    .replace(/\{\{\s*activeModule\s*\}\}/gi, esc(tokens.activeModule));
}

export function isSafeUiQueryActive(searchStr: string): boolean {
  try {
    const params = new URLSearchParams(searchStr);
    return params.get("safe_ui") === "1" || params.get("safe_ui") === "true";
  } catch {
    return false;
  }
}
