export type AppIconVariant =
  | "default"
  | "winter"
  | "spring"
  | "summer"
  | "autumn"
  | "new_year"
  | "vardavar"
  | "armenian_heritage"
  | "cyber_aurora"
  | "custom";

export interface AppIconConfig {
  variant: AppIconVariant;
  colorA: string;
  colorB: string;
  bgHex: string;
  accentHex: string;
  symbol: "mesh" | "snowflake" | "blossom" | "sun" | "leaf" | "star" | "droplet" | "ararat" | "aurora" | "shield";
  badgeText?: string;
}

export const APP_ICON_PRESETS: Record<Exclude<AppIconVariant, "custom">, AppIconConfig & { label: string }> = {
  default: {
    variant: "default",
    label: "Classic AWENET",
    colorA: "#8F4F43",
    colorB: "#DFC07A",
    bgHex: "#FFFBF9",
    accentHex: "#8F4F43",
    symbol: "mesh"
  },
  winter: {
    variant: "winter",
    label: "Winter Frost",
    colorA: "#38BDF8",
    colorB: "#0284C7",
    bgHex: "#EFF8FF",
    accentHex: "#0369A1",
    symbol: "snowflake"
  },
  spring: {
    variant: "spring",
    label: "Spring Blossom",
    colorA: "#F472B6",
    colorB: "#34D399",
    bgHex: "#FFF5F9",
    accentHex: "#BE185D",
    symbol: "blossom"
  },
  summer: {
    variant: "summer",
    label: "Summer Sun",
    colorA: "#FBBF24",
    colorB: "#0EA5E9",
    bgHex: "#FFFDF0",
    accentHex: "#B45309",
    symbol: "sun"
  },
  autumn: {
    variant: "autumn",
    label: "Golden Autumn",
    colorA: "#F97316",
    colorB: "#D97706",
    bgHex: "#FFF7ED",
    accentHex: "#C2410C",
    symbol: "leaf"
  },
  new_year: {
    variant: "new_year",
    label: "New Year Holiday",
    colorA: "#D49B27",
    colorB: "#0E8F63",
    bgHex: "#FFF9EE",
    accentHex: "#C82D4D",
    symbol: "star"
  },
  vardavar: {
    variant: "vardavar",
    label: "Vardavar Splash",
    colorA: "#0EA5E9",
    colorB: "#F59E0B",
    bgHex: "#F0FBFF",
    accentHex: "#0369A1",
    symbol: "droplet"
  },
  armenian_heritage: {
    variant: "armenian_heritage",
    label: "Armenian Heritage",
    colorA: "#EA580C",
    colorB: "#2563EB",
    bgHex: "#FFF8F3",
    accentHex: "#DC2626",
    symbol: "ararat"
  },
  cyber_aurora: {
    variant: "cyber_aurora",
    label: "Opal Aurora",
    colorA: "#7C3AED",
    colorB: "#06B6D4",
    bgHex: "#F5F3FF",
    accentHex: "#6D28D9",
    symbol: "aurora"
  }
};

function safeHex(val: string | undefined, fallback: string): string {
  return val && /^#[0-9a-fA-F]{3,6}$/.test(val.trim()) ? val.trim() : fallback;
}

export function resolveAppIconConfig(input?: {
  appIconVariant?: string;
  appIconColorA?: string;
  appIconColorB?: string;
  appIconBg?: string;
  appIconSymbol?: string;
  seasonalPreset?: string;
}): AppIconConfig {
  const candidate = (input?.appIconVariant || input?.seasonalPreset || "default") as AppIconVariant;
  const base =
    candidate !== "custom" && candidate in APP_ICON_PRESETS
      ? APP_ICON_PRESETS[candidate]
      : APP_ICON_PRESETS.default;

  const validSymbols = new Set<AppIconConfig["symbol"]>([
    "mesh",
    "snowflake",
    "blossom",
    "sun",
    "leaf",
    "star",
    "droplet",
    "ararat",
    "aurora",
    "shield"
  ]);
  const symbol =
    input?.appIconSymbol && validSymbols.has(input.appIconSymbol as AppIconConfig["symbol"])
      ? (input.appIconSymbol as AppIconConfig["symbol"])
      : base.symbol;

  return {
    variant: candidate in APP_ICON_PRESETS || candidate === "custom" ? candidate : "default",
    colorA: safeHex(input?.appIconColorA, base.colorA),
    colorB: safeHex(input?.appIconColorB, base.colorB),
    bgHex: safeHex(input?.appIconBg, base.bgHex),
    accentHex: safeHex(input?.appIconColorA, base.accentHex),
    symbol
  };
}

function symbolPaths(symbol: AppIconConfig["symbol"], fg: string, accent: string): string {
  switch (symbol) {
    case "snowflake":
      return `
        <g stroke="${fg}" stroke-width="4.2" stroke-linecap="round" fill="none">
          <line x1="50" y1="16" x2="50" y2="84"/>
          <line x1="20.5" y1="33" x2="79.5" y2="67"/>
          <line x1="20.5" y1="67" x2="79.5" y2="33"/>
          <path d="M41 25 L50 33 L59 25 M41 75 L50 67 L59 75"/>
          <path d="M23 44 L34 41 L32 30 M77 56 L66 59 L68 70"/>
          <path d="M32 70 L34 59 L23 56 M68 30 L66 41 L77 44"/>
        </g>
        <circle cx="50" cy="50" r="6" fill="${accent}"/>
      `;
    case "blossom":
      return `
        <g transform="translate(50 50)">
          ${[0, 72, 144, 216, 288]
            .map(
              deg =>
                `<path d="M0,-6 C-12,-14 -14,-30 -4,-34 C-1,-35 0,-30 0,-29 C0,-30 1,-35 4,-34 C14,-30 12,-14 0,-6 Z" fill="${fg}" fill-opacity="0.92" transform="rotate(${deg})"/>`
            )
            .join("")}
          <circle cx="0" cy="0" r="8" fill="${accent}"/>
          <circle cx="0" cy="0" r="3.5" fill="#FEF08A"/>
        </g>
      `;
    case "sun":
      return `
        <g stroke="${fg}" stroke-width="4.2" stroke-linecap="round">
          ${[0, 45, 90, 135, 180, 225, 270, 315]
            .map(deg => `<line x1="50" y1="15" x2="50" y2="25" transform="rotate(${deg} 50 50)"/>`)
            .join("")}
        </g>
        <circle cx="50" cy="50" r="18" fill="${fg}"/>
        <circle cx="50" cy="50" r="9" fill="#FFFDF2" fill-opacity="0.45"/>
      `;
    case "leaf":
      return `
        <path d="M50 18 L57 34 L69 30 L63 44 L78 48 L64 58 L70 67 L53 64 L53 84 L47 84 L47 64 L30 67 L36 58 L22 48 L37 44 L31 30 L43 34 Z" fill="${fg}" stroke="${accent}" stroke-width="2" stroke-linejoin="round"/>
      `;
    case "star":
      return `
        <path d="M50 15 L59 38 L83 39 L64 55 L71 79 L50 65 L29 79 L36 55 L17 39 L41 38 Z" fill="${fg}"/>
        <circle cx="50" cy="50" r="7" fill="#FFF9EE"/>
        <circle cx="24" cy="24" r="3.2" fill="${accent}"/>
        <circle cx="77" cy="25" r="2.8" fill="${accent}"/>
        <circle cx="78" cy="76" r="3" fill="#FFF9EE"/>
      `;
    case "droplet":
      return `
        <path d="M50 18 C50 18 26 45 26 62 C26 75.2 36.8 84 50 84 C63.2 84 74 75.2 74 62 C74 45 50 18 50 18 Z" fill="${fg}"/>
        <path d="M40 60 C40 68 44 72 50 72" stroke="#FFFFFF" stroke-width="3.8" stroke-linecap="round" fill="none" stroke-opacity="0.8"/>
        <circle cx="66" cy="28" r="4" fill="${accent}"/>
      `;
    case "ararat":
      return `
        <path d="M14 72 L38 30 L52 50 L62 39 L86 72 Z" fill="${fg}"/>
        <path d="M31 43 L38 30 L45 43 L41 41 L38 44 L35 41 Z" fill="#FFFFFF"/>
        <path d="M58 45 L62 39 L66 45 L62 43 Z" fill="#FFFFFF"/>
        <rect x="18" y="76" width="64" height="4" rx="2" fill="${accent}"/>
      `;
    case "aurora":
      return `
        <path d="M18 64 C30 30, 48 76, 62 34 C68 20, 78 28, 82 40" stroke="${fg}" stroke-width="7" stroke-linecap="round" fill="none"/>
        <path d="M18 76 C36 44, 52 82, 82 52" stroke="${accent}" stroke-width="5" stroke-linecap="round" fill="none" stroke-opacity="0.85"/>
        <circle cx="50" cy="24" r="5" fill="${fg}"/>
      `;
    case "shield":
      return `
        <path d="M50 16 L76 26 V49 C76 66 64.5 78 50 84 C35.5 78 24 66 24 49 V26 Z" fill="${fg}"/>
        <path d="M39 50 L47 58 L62 41" stroke="#FFFFFF" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
      `;
    default:
      return `
        <g stroke="${fg}" stroke-width="4.5" stroke-linecap="round" fill="none">
          <circle cx="50" cy="50" r="24"/>
          <ellipse cx="50" cy="50" rx="24" ry="10"/>
          <line x1="50" y1="26" x2="50" y2="74"/>
        </g>
        <circle cx="50" cy="26" r="4.5" fill="${accent}"/>
        <circle cx="29" cy="60" r="4" fill="${fg}"/>
        <circle cx="71" cy="60" r="4" fill="${fg}"/>
      `;
  }
}

export function buildAppIconSvg(config: AppIconConfig): string {
  const cA = safeHex(config.colorA, "#8F4F43");
  const cB = safeHex(config.colorB, "#DFC07A");
  const bg = safeHex(config.bgHex, "#FFFBF9");
  const accent = safeHex(config.accentHex, cB);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="128" height="128">
    <defs>
      <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="${cA}"/>
        <stop offset="100%" stop-color="${cB}"/>
      </linearGradient>
      <radialGradient id="halo" cx="30%" cy="20%" r="80%">
        <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.9"/>
        <stop offset="100%" stop-color="${bg}" stop-opacity="1"/>
      </radialGradient>
    </defs>
    <rect x="3" y="3" width="94" height="94" rx="24" fill="url(#halo)" stroke="url(#g)" stroke-width="4"/>
    ${symbolPaths(config.symbol, "url(#g)", accent)}
  </svg>`;
}

export function buildAppIconDataUrl(config: AppIconConfig): string {
  const svg = buildAppIconSvg(config);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function applyDynamicBrowserIcon(config: AppIconConfig, titleOverride?: string) {
  if (typeof document === "undefined") return;
  const dataUrl = buildAppIconDataUrl(config);

  const upsertLink = (rel: string, type?: string) => {
    let link = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
    if (!link) {
      link = document.createElement("link");
      link.rel = rel;
      document.head.appendChild(link);
    }
    if (type) link.type = type;
    link.href = dataUrl;
  };

  upsertLink("icon", "image/svg+xml");
  upsertLink("shortcut icon", "image/svg+xml");
  upsertLink("apple-touch-icon");

  let metaTheme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!metaTheme) {
    metaTheme = document.createElement("meta");
    metaTheme.name = "theme-color";
    document.head.appendChild(metaTheme);
  }
  metaTheme.content = config.bgHex;

  if (titleOverride && titleOverride.trim()) {
    document.title = `${titleOverride.trim()} — Decentralized Digital Ecosystem`;
  }
}
