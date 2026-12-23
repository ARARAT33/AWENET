export type GeoRegionType = "global" | "continent" | "country";

export type GeoAccessMode = "allow" | "read_only" | "block_requests" | "privileged_vip";

export type RegionalParticleEffect =
  | "none"
  | "snow"
  | "petals"
  | "leaves"
  | "sunbeams"
  | "frost"
  | "sparks"
  | "waterdrops"
  | "aurora";

export interface GeoRegionDescriptor {
  code: string;
  type: GeoRegionType;
  name: string;
  nameHy: string;
  continentCode: string;
  /** Pin coordinate on our 960x480 interactive world map */
  x: number;
  y: number;
  /** Keywords matching server/node regionBucket strings (e.g. "EU-Frankfurt", "AM-Yerevan") */
  matchTokens: string[];
}

export interface GeoRestrictionsConfig {
  disableApps: boolean;
  disablePublishing: boolean;
  disableStore: boolean;
  disableMessenger: boolean;
  disableCloud: boolean;
  transferLimitOne: number; // 0 = unlimited
  blockedNotice: string;
}

export interface GeoPrivilegesConfig {
  feeDiscountPct: number; // 0..100
  rewardMultiplier: number; // 1.0..5.0
  priorityRelay: boolean;
  badgeLabel: string;
}

export interface GeoUiThemeConfig {
  presetId: string;
  customName: string;
  accentHex: string;
  tealHex: string;
  canvasBgHex: string;
  surfaceBgHex: string;
  textHex: string;
  particleEffect: RegionalParticleEffect;
  greeting: string;
  customCss: string;
  aiPrompt?: string;
}

export interface GeoPolicyRecord {
  regionCode: string;
  regionType: GeoRegionType;
  regionName: string;
  continentCode: string;
  accessMode: GeoAccessMode;
  restrictions: GeoRestrictionsConfig;
  privileges: GeoPrivilegesConfig;
  uiTheme: GeoUiThemeConfig;
  updatedBy: string;
  updatedAt: number;
}

export interface SeasonalUiPreset {
  id: string;
  label: string;
  labelHy: string;
  particleEffect: RegionalParticleEffect;
  accentHex: string;
  tealHex: string;
  canvasBgHex: string;
  surfaceBgHex: string;
  textHex: string;
  greeting: string;
  customCss: string;
}

export const WORLD_CONTINENTS: Array<{
  code: string;
  name: string;
  nameHy: string;
  labelX: number;
  labelY: number;
  svgPath: string;
}> = [
  {
    code: "NA",
    name: "North America",
    nameHy: "Հյուսիսային Ամերիկա",
    labelX: 142,
    labelY: 142,
    svgPath:
      "M62,74 L132,48 L220,52 L286,78 L296,120 L254,158 L234,200 L195,232 L152,216 L124,180 L88,150 L54,112 Z"
  },
  {
    code: "SA",
    name: "South America",
    nameHy: "Հարավային Ամերիկա",
    labelX: 282,
    labelY: 325,
    svgPath:
      "M232,248 L296,246 L340,282 L334,344 L298,412 L262,434 L244,380 L236,312 Z"
  },
  {
    code: "EU",
    name: "Europe",
    nameHy: "Եվրոպա",
    labelX: 528,
    labelY: 94,
    svgPath:
      "M422,74 L498,52 L564,62 L572,118 L546,154 L498,162 L444,158 L416,130 Z"
  },
  {
    code: "AF",
    name: "Africa",
    nameHy: "Աֆրիկա",
    labelX: 500,
    labelY: 274,
    svgPath:
      "M424,182 L506,178 L568,214 L584,268 L548,342 L504,394 L466,356 L450,288 L416,238 Z"
  },
  {
    code: "AS",
    name: "Asia",
    nameHy: "Ասիա",
    labelX: 695,
    labelY: 158,
    svgPath:
      "M574,64 L710,48 L848,76 L878,128 L832,188 L774,234 L692,242 L614,218 L576,168 Z"
  },
  {
    code: "OC",
    name: "Oceania",
    nameHy: "Օվկիանիա",
    labelX: 816,
    labelY: 356,
    svgPath:
      "M746,314 L842,302 L884,346 L866,404 L790,410 L748,376 Z"
  }
];

export const WORLD_REGIONS: GeoRegionDescriptor[] = [
  { code: "GLOBAL", type: "global", name: "Global Network Default", nameHy: "Գլոբալ Ցանց (Default)", continentCode: "GLOBAL", x: 480, y: 36, matchTokens: [] },
  { code: "NA", type: "continent", name: "North America", nameHy: "Հյուսիսային Ամերիկա", continentCode: "NA", x: 195, y: 148, matchTokens: ["na-", "us-", "ca-", "america"] },
  { code: "SA", type: "continent", name: "South America", nameHy: "Հարավային Ամերիկա", continentCode: "SA", x: 282, y: 325, matchTokens: ["sa-", "br-", "latam"] },
  { code: "EU", type: "continent", name: "Europe", nameHy: "Եվրոպա", continentCode: "EU", x: 492, y: 112, matchTokens: ["eu-", "europe", "frankfurt", "paris", "berlin", "london"] },
  { code: "AF", type: "continent", name: "Africa", nameHy: "Աֆրիկա", continentCode: "AF", x: 500, y: 274, matchTokens: ["af-", "africa", "lagos", "cairo"] },
  { code: "AS", type: "continent", name: "Asia", nameHy: "Ասիա", continentCode: "AS", x: 695, y: 158, matchTokens: ["as-", "ap-", "asia", "tokyo", "singapore", "seoul", "dubai", "yerevan"] },
  { code: "OC", type: "continent", name: "Oceania", nameHy: "Օվկիանիա", continentCode: "OC", x: 816, y: 356, matchTokens: ["oc-", "au-", "sydney", "oceania"] },

  // Priority Countries
  { code: "AM", type: "country", name: "Armenia", nameHy: "Հայաստան", continentCode: "AS", x: 598, y: 168, matchTokens: ["am", "yerevan", "armenia", "ararat"] },
  { code: "GE", type: "country", name: "Georgia", nameHy: "Վրաստան", continentCode: "AS", x: 572, y: 138, matchTokens: ["ge", "tbilisi", "georgia"] },
  { code: "US", type: "country", name: "United States", nameHy: "ԱՄՆ", continentCode: "NA", x: 186, y: 156, matchTokens: ["us", "usa", "ashburn", "virginia", "ny", "sf", "dallas"] },
  { code: "CA", type: "country", name: "Canada", nameHy: "Կանադա", continentCode: "NA", x: 182, y: 102, matchTokens: ["ca", "toronto", "montreal", "canada"] },
  { code: "BR", type: "country", name: "Brazil", nameHy: "Բրազիլիա", continentCode: "SA", x: 298, y: 312, matchTokens: ["br", "brazil", "sao"] },
  { code: "GB", type: "country", name: "United Kingdom", nameHy: "Մեծ Բրիտանիա", continentCode: "EU", x: 432, y: 108, matchTokens: ["gb", "uk", "london"] },
  { code: "DE", type: "country", name: "Germany", nameHy: "Գերմանիա", continentCode: "EU", x: 486, y: 118, matchTokens: ["de", "germany", "frankfurt", "berlin"] },
  { code: "FR", type: "country", name: "France", nameHy: "Ֆրանսիա", continentCode: "EU", x: 456, y: 132, matchTokens: ["fr", "france", "paris"] },
  { code: "AE", type: "country", name: "UAE / Dubai", nameHy: "ԱՄԷ / Դուբայ", continentCode: "AS", x: 604, y: 204, matchTokens: ["ae", "uae", "dubai"] },
  { code: "IN", type: "country", name: "India", nameHy: "Հնդկաստան", continentCode: "AS", x: 678, y: 204, matchTokens: ["in", "india", "mumbai", "bangalore"] },
  { code: "SG", type: "country", name: "Singapore", nameHy: "Սինգապուր", continentCode: "AS", x: 742, y: 244, matchTokens: ["sg", "singapore"] },
  { code: "JP", type: "country", name: "Japan", nameHy: "Ճապոնիա", continentCode: "AS", x: 834, y: 158, matchTokens: ["jp", "japan", "tokyo", "osaka"] },
  { code: "KR", type: "country", name: "South Korea", nameHy: "Հարավային Կորեա", continentCode: "AS", x: 804, y: 164, matchTokens: ["kr", "korea", "seoul"] },
  { code: "RU", type: "country", name: "Russia", nameHy: "Ռուսաստան", continentCode: "EU", x: 632, y: 92, matchTokens: ["ru", "russia", "moscow"] },
  { code: "CN", type: "country", name: "China", nameHy: "Չինաստան", continentCode: "AS", x: 748, y: 162, matchTokens: ["cn", "china", "beijing", "shanghai"] },
  { code: "AU", type: "country", name: "Australia", nameHy: "Ավստրալիա", continentCode: "OC", x: 816, y: 356, matchTokens: ["au", "australia", "sydney", "melbourne"] }
];

export const SEASONAL_UI_PRESETS: SeasonalUiPreset[] = [
  {
    id: "default",
    label: "Default AWENET",
    labelHy: "Ստանդարտ AWENET",
    particleEffect: "none",
    accentHex: "#DFC07A",
    tealHex: "#4EC49F",
    canvasBgHex: "#0A0F16",
    surfaceBgHex: "#111924",
    textHex: "#ECF1F7",
    greeting: "",
    customCss: ""
  },
  {
    id: "new_year",
    label: "New Year Holiday (Ամանորյա)",
    labelHy: "Ամանորյա Տոնական",
    particleEffect: "snow",
    accentHex: "#F5C563",
    tealHex: "#34D399",
    canvasBgHex: "#0B111E",
    surfaceBgHex: "#131C2E",
    textHex: "#F8FAFC",
    greeting: "Շնորհավոր Ամանոր և Սուրբ Ծնունդ · Happy New Year from AWENET!",
    customCss: `.aw-geo-ribbon { background: linear-gradient(90deg, rgba(245,197,99,0.18), rgba(225,29,72,0.16), rgba(52,211,153,0.16)); }`
  },
  {
    id: "spring",
    label: "Spring Blossom (Գարնանային)",
    labelHy: "Գարնանային Ծաղկունք",
    particleEffect: "petals",
    accentHex: "#F472B6",
    tealHex: "#34D399",
    canvasBgHex: "#0D1514",
    surfaceBgHex: "#14201E",
    textHex: "#F2FBF7",
    greeting: "Գարնանային թարմացում AWENET-ում · Spring Blossom Mode",
    customCss: `.aw-geo-ribbon { background: linear-gradient(90deg, rgba(244,114,182,0.16), rgba(52,211,153,0.16)); }`
  },
  {
    id: "summer",
    label: "Summer Sun (Ամառային)",
    labelHy: "Ամառային Արևոտ",
    particleEffect: "sunbeams",
    accentHex: "#FBBF24",
    tealHex: "#2DD4BF",
    canvasBgHex: "#12100B",
    surfaceBgHex: "#1C1810",
    textHex: "#FEFCE8",
    greeting: "Ամառային արևոտ AWENET · Summer Coast Mode",
    customCss: `.aw-geo-ribbon { background: linear-gradient(90deg, rgba(251,191,36,0.18), rgba(45,212,191,0.16)); }`
  },
  {
    id: "autumn",
    label: "Golden Autumn (Աշնանային)",
    labelHy: "Ոսկե Աշուն",
    particleEffect: "leaves",
    accentHex: "#F97316",
    tealHex: "#EAB308",
    canvasBgHex: "#160F0B",
    surfaceBgHex: "#211711",
    textHex: "#FFF7ED",
    greeting: "Ոսկե Աշնանային AWENET · Autumn Harvest Mode",
    customCss: `.aw-geo-ribbon { background: linear-gradient(90deg, rgba(249,115,22,0.18), rgba(234,179,8,0.16)); }`
  },
  {
    id: "winter",
    label: "Arctic Winter (Ձմեռային)",
    labelHy: "Ձմեռային Սառույց",
    particleEffect: "frost",
    accentHex: "#7DD3FC",
    tealHex: "#38BDF8",
    canvasBgHex: "#08101C",
    surfaceBgHex: "#0F1B2D",
    textHex: "#F0F9FF",
    greeting: "Ձմեռային բյուրեղյա AWENET · Arctic Frost Mode",
    customCss: `.aw-geo-ribbon { background: linear-gradient(90deg, rgba(125,211,252,0.18), rgba(56,189,248,0.14)); }`
  },
  {
    id: "vardavar",
    label: "Vardavar Water (Վարդավառ)",
    labelHy: "Վարդավառ",
    particleEffect: "waterdrops",
    accentHex: "#38BDF8",
    tealHex: "#F59E0B",
    canvasBgHex: "#07131D",
    surfaceBgHex: "#0D1E2C",
    textHex: "#ECFEFF",
    greeting: "Շնորհավոր Վարդավառ · Vardavar Splash Mode!",
    customCss: `.aw-geo-ribbon { background: linear-gradient(90deg, rgba(56,189,248,0.2), rgba(245,158,11,0.16)); }`
  },
  {
    id: "armenian_heritage",
    label: "Armenian Apricot & Tufa (Հայկական)",
    labelHy: "Հայկական Ծիրան և Տուֆ",
    particleEffect: "sparks",
    accentHex: "#F59E0B",
    tealHex: "#E07A5F",
    canvasBgHex: "#140D0B",
    surfaceBgHex: "#1E1411",
    textHex: "#FDF4EF",
    greeting: "Հայաստանյան Հատուկ Տեսք · Armenian Heritage Theme",
    customCss: `.aw-geo-ribbon { background: linear-gradient(90deg, rgba(220,38,38,0.16), rgba(37,99,235,0.14), rgba(245,158,11,0.18)); }`
  },
  {
    id: "cyber_aurora",
    label: "Cyber Aurora",
    labelHy: "Կիբեր Ավրորա",
    particleEffect: "aurora",
    accentHex: "#A78BFA",
    tealHex: "#22D3EE",
    canvasBgHex: "#070914",
    surfaceBgHex: "#0E1326",
    textHex: "#F5F3FF",
    greeting: "High-Throughput Cyber Aurora Network",
    customCss: `.aw-geo-ribbon { background: linear-gradient(90deg, rgba(167,139,250,0.18), rgba(34,211,238,0.16)); }`
  }
];

export const DEFAULT_GEO_RESTRICTIONS: GeoRestrictionsConfig = {
  disableApps: false,
  disablePublishing: false,
  disableStore: false,
  disableMessenger: false,
  disableCloud: false,
  transferLimitOne: 0,
  blockedNotice: "Access from your region is currently restricted by AWENET Regional Governance."
};

export const DEFAULT_GEO_PRIVILEGES: GeoPrivilegesConfig = {
  feeDiscountPct: 0,
  rewardMultiplier: 1,
  priorityRelay: false,
  badgeLabel: ""
};

export const DEFAULT_GEO_UI_THEME: GeoUiThemeConfig = {
  presetId: "default",
  customName: "",
  accentHex: "#DFC07A",
  tealHex: "#4EC49F",
  canvasBgHex: "#0A0F16",
  surfaceBgHex: "#111924",
  textHex: "#ECF1F7",
  particleEffect: "none",
  greeting: "",
  customCss: "",
  aiPrompt: ""
};

export function createDefaultGeoPolicy(descriptor: GeoRegionDescriptor): GeoPolicyRecord {
  return {
    regionCode: descriptor.code,
    regionType: descriptor.type,
    regionName: descriptor.name,
    continentCode: descriptor.continentCode,
    accessMode: "allow",
    restrictions: { ...DEFAULT_GEO_RESTRICTIONS },
    privileges: { ...DEFAULT_GEO_PRIVILEGES },
    uiTheme: { ...DEFAULT_GEO_UI_THEME },
    updatedBy: "system",
    updatedAt: 0
  };
}

export function findRegionDescriptor(code: string): GeoRegionDescriptor | null {
  const norm = code.trim().toUpperCase();
  return WORLD_REGIONS.find(r => r.code === norm) || null;
}

export function countryToContinentCode(countryCode: string): string {
  const found = findRegionDescriptor(countryCode);
  if (found) return found.continentCode;
  return "GLOBAL";
}

export function matchesRegionBucket(regionBucket: string, targetCode: string): boolean {
  const normTarget = targetCode.trim().toUpperCase();
  if (normTarget === "GLOBAL") return true;
  const bucketLower = (regionBucket || "").toLowerCase();
  const desc = findRegionDescriptor(normTarget);
  if (!desc) return bucketLower.includes(normTarget.toLowerCase());

  if (desc.type === "country") {
    return desc.matchTokens.some(tok => {
      if (tok.length <= 2) {
        return new RegExp(`(^|[^a-z])${tok}([^a-z]|$)`, "i").test(bucketLower);
      }
      return bucketLower.includes(tok);
    });
  }

  // Continent matches both continent tokens and all child country tokens
  const childCountries = WORLD_REGIONS.filter(r => r.type === "country" && r.continentCode === normTarget);
  const tokens = [...desc.matchTokens, ...childCountries.flatMap(c => c.matchTokens)];
  return tokens.some(tok => {
    if (tok.length <= 2) {
      return new RegExp(`(^|[^a-z])${tok}([^a-z]|$)`, "i").test(bucketLower);
    }
    return bucketLower.includes(tok);
  });
}

/**
 * Resolves effective regional policy using strict precedence: Country > Continent > Global.
 */
export function resolveEffectiveGeoPolicy(
  policies: GeoPolicyRecord[],
  countryCode: string,
  continentCode?: string
): {
  matchedPolicyCode: string | null;
  countryCode: string;
  continentCode: string;
  effective: GeoPolicyRecord;
} {
  const normCountry = (countryCode || "GLOBAL").trim().toUpperCase();
  const resolvedContinent = (continentCode || countryToContinentCode(normCountry) || "GLOBAL").trim().toUpperCase();

  const byCode = new Map<string, GeoPolicyRecord>();
  for (const p of policies) {
    byCode.set(p.regionCode.toUpperCase(), p);
  }

  const globalPol = byCode.get("GLOBAL");
  const contPol = resolvedContinent !== "GLOBAL" ? byCode.get(resolvedContinent) : undefined;
  const countryPol = normCountry !== "GLOBAL" ? byCode.get(normCountry) : undefined;

  const chosen = countryPol || contPol || globalPol;
  const baseDesc =
    findRegionDescriptor(normCountry) ||
    findRegionDescriptor(resolvedContinent) ||
    WORLD_REGIONS[0];

  if (!chosen) {
    return {
      matchedPolicyCode: null,
      countryCode: normCountry,
      continentCode: resolvedContinent,
      effective: createDefaultGeoPolicy(baseDesc)
    };
  }

  // Inherit UI theme from chosen, falling back up to continent/global if chosen keeps default untouched theme
  const pickTheme = (): GeoUiThemeConfig => {
    const candidates = [countryPol?.uiTheme, contPol?.uiTheme, globalPol?.uiTheme].filter(Boolean) as GeoUiThemeConfig[];
    const styled = candidates.find(t => t.presetId !== "default" || Boolean(t.greeting) || Boolean(t.customCss) || t.particleEffect !== "none");
    return styled ? { ...styled } : { ...chosen.uiTheme };
  };

  return {
    matchedPolicyCode: chosen.regionCode,
    countryCode: normCountry,
    continentCode: resolvedContinent,
    effective: {
      ...chosen,
      restrictions: { ...DEFAULT_GEO_RESTRICTIONS, ...chosen.restrictions },
      privileges: { ...DEFAULT_GEO_PRIVILEGES, ...chosen.privileges },
      uiTheme: pickTheme()
    }
  };
}

export function buildRegionalThemeCss(theme: GeoUiThemeConfig): string {
  if (!theme) return "";
  const hasThemeOverride =
    theme.presetId !== "default" ||
    Boolean(theme.customCss?.trim()) ||
    theme.particleEffect !== "none";
  if (!hasThemeOverride) return "";

  const accent = /^#[0-9a-fA-F]{3,6}$/.test(theme.accentHex) ? theme.accentHex : "#DFC07A";
  const teal = /^#[0-9a-fA-F]{3,6}$/.test(theme.tealHex) ? theme.tealHex : "#4EC49F";
  const bg = /^#[0-9a-fA-F]{3,6}$/.test(theme.canvasBgHex) ? theme.canvasBgHex : "#0A0F16";
  const surface = /^#[0-9a-fA-F]{3,6}$/.test(theme.surfaceBgHex) ? theme.surfaceBgHex : "#111924";
  const text = /^#[0-9a-fA-F]{3,6}$/.test(theme.textHex) ? theme.textHex : "#ECF1F7";
  const safeCustom = (theme.customCss || "")
    .slice(0, 12000)
    .replace(/@import\b/gi, "/* blocked */")
    .replace(/expression\s*\(/gi, "/* blocked */(")
    .replace(/javascript\s*:/gi, "/* blocked */:")
    .replace(/<\/style/gi, "/* blocked */");

  return `
:root,
:root[data-theme="dark"],
:root[data-theme="light"] {
  --aw-accent: ${accent};
  --aw-teal: ${teal};
  --aw-bg: ${bg};
  --aw-surface: ${surface};
  --aw-text: ${text};
}
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root {
  background-color: ${bg} !important;
  color: ${text} !important;
}
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .bg-\\[\\#0A0F16\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .bg-\\[\\#0A0F16\\]\\/90,
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .bg-\\[\\#0B1119\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .bg-\\[\\#090E15\\] {
  background-color: ${bg} !important;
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
  background-color: ${surface} !important;
}
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .bg-\\[\\#16202E\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .bg-\\[\\#182433\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .bg-\\[\\#192434\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .bg-\\[\\#1A2636\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .bg-\\[\\#1B2738\\] {
  background-color: color-mix(in srgb, ${surface} 82%, ${accent} 18%) !important;
}
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root section.rounded-xl,
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root form.rounded-xl,
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .aw-glass {
  background: color-mix(in srgb, ${surface} 86%, transparent) !important;
  border-color: color-mix(in srgb, ${accent} 24%, transparent) !important;
}
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root aside,
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root header {
  background-color: color-mix(in srgb, ${bg} 88%, ${surface} 12%) !important;
  border-color: color-mix(in srgb, ${text} 15%, transparent) !important;
}
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .text-\\[\\#ECF1F7\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .text-\\[\\#F3F7FC\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .text-\\[\\#F5F8FC\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .text-\\[\\#E4ECF5\\] {
  color: ${text} !important;
}
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .text-\\[\\#B2C2D4\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .text-\\[\\#A7B7C8\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .text-\\[\\#9EB0C3\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .text-\\[\\#92A5B9\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .text-\\[\\#8FA2B7\\] {
  color: color-mix(in srgb, ${text} 76%, ${surface}) !important;
}
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .text-\\[\\#7E92A8\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .text-\\[\\#6B8098\\] {
  color: color-mix(in srgb, ${text} 58%, ${surface}) !important;
}
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .text-\\[\\#DFC07A\\],
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .text-\\[\\#EBD296\\] {
  color: ${accent} !important;
}
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .text-\\[\\#4EC49F\\] {
  color: ${teal} !important;
}
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root .bg-\\[\\#DFC07A\\] {
  background-color: ${accent} !important;
  color: ${bg} !important;
}
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root input,
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root textarea,
:root[data-theme] .aw-custom-ui-root.aw-custom-ui-root select {
  color: ${text} !important;
  background-color: ${bg} !important;
  border-color: color-mix(in srgb, ${text} 22%, transparent) !important;
}
${safeCustom}
`.trim();
}
