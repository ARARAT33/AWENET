export type VideoFxPresetId =
  | "original"
  | "cinema_gold"
  | "silver_noir"
  | "nordic_frost"
  | "studio_portrait"
  | "warm_sunset";

export interface VideoFxPreset {
  id: VideoFxPresetId;
  label: string;
  cssFilter: string;
  vignetteAlpha: number;
  tintHex: string;
  accentSwatch: string;
}

export interface VideoFxAdjustments {
  brightness: number; // -40 .. 40 (%)
  contrast: number; // -40 .. 40 (%)
  saturate: number; // -50 .. 50 (%)
  blurPx: number; // 0 .. 16 (px)
  vignette: boolean;
  mirror: boolean;
}

export type UiSurfaceStyle = "liquid" | "cinema" | "solid";
export type UiMotionLevel = "balanced" | "calm" | "minimal";

export interface ComfortEffectSettings {
  surfaceStyle: UiSurfaceStyle;
  motionLevel: UiMotionLevel;
  glassBlurPx: number; // 8 .. 32
  ambientMotes: boolean;
  cinemaGlow: boolean;
}

export const DEFAULT_VIDEO_ADJUSTMENTS: VideoFxAdjustments = {
  brightness: 0,
  contrast: 0,
  saturate: 0,
  blurPx: 0,
  vignette: true,
  mirror: false
};

export const DEFAULT_COMFORT_SETTINGS: ComfortEffectSettings = {
  surfaceStyle: "liquid",
  motionLevel: "balanced",
  glassBlurPx: 22,
  ambientMotes: true,
  cinemaGlow: true
};

export const VIDEO_FX_PRESETS: VideoFxPreset[] = [
  {
    id: "original",
    label: "Original",
    cssFilter: "none",
    vignetteAlpha: 0,
    tintHex: "transparent",
    accentSwatch: "#9EB0C3"
  },
  {
    id: "cinema_gold",
    label: "Cinema Gold",
    cssFilter: "contrast(1.08) saturate(1.14) sepia(0.16) brightness(0.98)",
    vignetteAlpha: 0.42,
    tintHex: "rgba(223, 192, 122, 0.08)",
    accentSwatch: "#DFC07A"
  },
  {
    id: "studio_portrait",
    label: "Studio Glow",
    cssFilter: "brightness(1.06) contrast(1.04) saturate(1.08)",
    vignetteAlpha: 0.24,
    tintHex: "rgba(255, 240, 224, 0.06)",
    accentSwatch: "#E6B89C"
  },
  {
    id: "nordic_frost",
    label: "Nordic Frost",
    cssFilter: "contrast(1.06) saturate(0.92) hue-rotate(12deg) brightness(1.02)",
    vignetteAlpha: 0.28,
    tintHex: "rgba(78, 196, 159, 0.08)",
    accentSwatch: "#4EC49F"
  },
  {
    id: "warm_sunset",
    label: "Warm Sunset",
    cssFilter: "sepia(0.24) saturate(1.32) contrast(1.06) brightness(1.02)",
    vignetteAlpha: 0.34,
    tintHex: "rgba(232, 132, 92, 0.09)",
    accentSwatch: "#E8845C"
  },
  {
    id: "silver_noir",
    label: "Silver Noir",
    cssFilter: "grayscale(1) contrast(1.22) brightness(0.96)",
    vignetteAlpha: 0.52,
    tintHex: "rgba(15, 23, 42, 0.08)",
    accentSwatch: "#CBD5E1"
  }
];

export const CALL_REACTIONS = ["🔥", "❤️", "👍", "👏", "✨"] as const;

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function getVideoFxPreset(presetId: string | undefined): VideoFxPreset {
  return VIDEO_FX_PRESETS.find(p => p.id === presetId) ?? VIDEO_FX_PRESETS[0];
}

export function buildVideoFilterCss(
  presetId: VideoFxPresetId,
  partial?: Partial<VideoFxAdjustments>
): string {
  const preset = getVideoFxPreset(presetId);
  const b = clampNumber(partial?.brightness ?? 0, -40, 40);
  const c = clampNumber(partial?.contrast ?? 0, -40, 40);
  const s = clampNumber(partial?.saturate ?? 0, -50, 50);
  const blur = clampNumber(partial?.blurPx ?? 0, 0, 16);

  const parts: string[] = [];
  if (preset.cssFilter !== "none") parts.push(preset.cssFilter);
  if (b !== 0) parts.push(`brightness(${(1 + b / 100).toFixed(2)})`);
  if (c !== 0) parts.push(`contrast(${(1 + c / 100).toFixed(2)})`);
  if (s !== 0) parts.push(`saturate(${(1 + s / 100).toFixed(2)})`);
  if (blur > 0) parts.push(`blur(${blur}px)`);

  return parts.length > 0 ? parts.join(" ") : "none";
}

export function clampComfortSettings(
  input?: Partial<ComfortEffectSettings> | null
): ComfortEffectSettings {
  const surfaceStyle: UiSurfaceStyle =
    input?.surfaceStyle === "cinema" || input?.surfaceStyle === "solid" ? input.surfaceStyle : "liquid";
  const motionLevel: UiMotionLevel =
    input?.motionLevel === "calm" || input?.motionLevel === "minimal" ? input.motionLevel : "balanced";
  return {
    surfaceStyle,
    motionLevel,
    glassBlurPx: clampNumber(input?.glassBlurPx ?? DEFAULT_COMFORT_SETTINGS.glassBlurPx, 8, 32),
    ambientMotes: input?.ambientMotes ?? DEFAULT_COMFORT_SETTINGS.ambientMotes,
    cinemaGlow: input?.cinemaGlow ?? DEFAULT_COMFORT_SETTINGS.cinemaGlow
  };
}

export function classifyMediaFile(
  name: string,
  mimeType: string
): "video" | "image" | "audio" | "other" {
  const mime = (mimeType || "").toLowerCase();
  const lower = (name || "").toLowerCase();

  if (mime.startsWith("video/") || /\.(mp4|webm|mov|mkv|m4v|ogv)$/i.test(lower)) {
    return "video";
  }
  if (mime.startsWith("audio/") || /\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(lower)) {
    return "audio";
  }
  if (mime.startsWith("image/") || /\.(png|jpe?g|webp|gif|svg|avif)$/i.test(lower)) {
    return "image";
  }
  return "other";
}

export function sanitizeCallReaction(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return (CALL_REACTIONS as readonly string[]).includes(trimmed) ? trimmed : null;
}

export function computeAudioEnergyNormalized(bins: Uint8Array): number {
  if (!bins.length) return 0;
  let sum = 0;
  const limit = Math.min(bins.length, 32);
  for (let i = 0; i < limit; i++) {
    sum += bins[i];
  }
  return Math.min(1, sum / (limit * 160));
}
