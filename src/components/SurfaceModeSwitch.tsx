import React, { useEffect, useRef, useState } from "react";
import { Code2, Droplets, Film, Moon, SlidersHorizontal, Sparkles, Square, Sun } from "lucide-react";
import { useAwenet } from "../context/AwenetContext";
import type { UiMotionLevel, UiSurfaceStyle } from "../core/visualEffects";

export function SurfaceModeSwitch({
  compact = false,
  onOpenUiStudio
}: {
  compact?: boolean;
  onOpenUiStudio?: () => void;
}) {
  const { surfaceStyle, setSurfaceStyle, comfortEffects, updateComfortEffects, theme, toggleTheme, customUi } =
    useAwenet();
  const [open, setOpen] = useState(false);
  const popRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [open]);

  if (compact) {
    return (
      <div className="relative" ref={popRef}>
        <button
          type="button"
          onClick={() => setOpen(v => !v)}
          title="Atmosphere, Blur & Video Comfort Controls"
          aria-expanded={open}
          aria-label="Atmosphere and visual effects"
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            surfaceStyle === "cinema"
              ? "border-[#DFC07A]/50 bg-[#DFC07A]/14 text-[#DFC07A]"
              : surfaceStyle === "liquid"
              ? "border-[#4EC49F]/50 bg-[#4EC49F]/12 text-[#4EC49F]"
              : "border-[#223042] bg-[#111924] text-[#8FA2B7] hover:text-[#ECF1F7]"
          }`}
        >
          {surfaceStyle === "cinema" ? (
            <Film className="h-3.5 w-3.5" />
          ) : surfaceStyle === "liquid" ? (
            <Droplets className="h-3.5 w-3.5" />
          ) : (
            <Square className="h-3.5 w-3.5" />
          )}
          <span className="capitalize">{surfaceStyle}</span>
          <SlidersHorizontal className="h-3 w-3 opacity-70" />
        </button>

        {open && (
          <div className="aw-solid-popover absolute right-0 top-10 z-50 w-72 rounded-2xl border border-[#2B3C52] p-4 shadow-2xl backdrop-blur-xl space-y-3.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#F3F7FC]">
                <Sparkles className="h-3.5 w-3.5 text-[#DFC07A]" />
                <span>Effects &amp; Comfort</span>
              </div>
              <button
                type="button"
                onClick={toggleTheme}
                className="inline-flex items-center gap-1 rounded-lg border border-[#223042] px-2 py-1 text-[11px] font-medium text-[#9EB0C3] hover:text-[#DFC07A]"
              >
                {theme === "dark" ? <Sun className="h-3 w-3" /> : <Moon className="h-3 w-3" />}
                <span>{theme === "dark" ? "Light" : "Dark"}</span>
              </button>
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-[#8FA2B7]">Surface Atmosphere</div>
              <div className="grid grid-cols-3 gap-1 rounded-xl bg-[#0D141D] p-1">
                {(
                  [
                    { id: "liquid", label: "Liquid" },
                    { id: "cinema", label: "Cinema" },
                    { id: "solid", label: "Solid" }
                  ] as Array<{ id: UiSurfaceStyle; label: string }>
                ).map(item => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSurfaceStyle(item.id)}
                    className={`rounded-lg py-1.5 text-[11px] font-medium transition-colors ${
                      surfaceStyle === item.id
                        ? "bg-[#192434] text-[#DFC07A]"
                        : "text-[#8FA2B7] hover:text-[#ECF1F7]"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-[#8FA2B7]">Eye Comfort Motion</div>
              <div className="grid grid-cols-3 gap-1 rounded-xl bg-[#0D141D] p-1">
                {(
                  [
                    { id: "balanced", label: "Balanced" },
                    { id: "calm", label: "Calm" },
                    { id: "minimal", label: "Minimal" }
                  ] as Array<{ id: UiMotionLevel; label: string }>
                ).map(item => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => updateComfortEffects({ motionLevel: item.id })}
                    className={`rounded-lg py-1.5 text-[11px] font-medium transition-colors ${
                      comfortEffects.motionLevel === item.id
                        ? "bg-[#192434] text-[#4EC49F]"
                        : "text-[#8FA2B7] hover:text-[#ECF1F7]"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-[#8FA2B7]">
                <span>Glass Blur Depth</span>
                <span className="font-mono tabular-nums text-[#ECF1F7]">{comfortEffects.glassBlurPx}px</span>
              </div>
              <input
                type="range"
                min={8}
                max={32}
                step={2}
                value={comfortEffects.glassBlurPx}
                onChange={e => updateComfortEffects({ glassBlurPx: Number(e.target.value) })}
                className="w-full accent-[#DFC07A]"
              />
            </div>

            <div className="space-y-2 pt-1 border-t border-[#1E2C3D] text-xs">
              <label className="flex items-center justify-between gap-2 cursor-pointer text-[#ECF1F7]">
                <span>Ambient Light Particles</span>
                <input
                  type="checkbox"
                  checked={comfortEffects.ambientMotes}
                  onChange={e => updateComfortEffects({ ambientMotes: e.target.checked })}
                  className="accent-[#4EC49F]"
                />
              </label>
              <label className="flex items-center justify-between gap-2 cursor-pointer text-[#ECF1F7]">
                <span>Video Cinema Edge Glow</span>
                <input
                  type="checkbox"
                  checked={comfortEffects.cinemaGlow}
                  onChange={e => updateComfortEffects({ cinemaGlow: e.target.checked })}
                  className="accent-[#DFC07A]"
                />
              </label>
            </div>

            {onOpenUiStudio && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenUiStudio();
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#DFC07A]/45 bg-[#DFC07A]/12 py-2 text-xs font-semibold text-[#DFC07A] hover:bg-[#DFC07A]/20"
              >
                <Code2 className="h-3.5 w-3.5" />
                <span>{customUi.enabled ? "Edit My Custom UI / Code" : "100% Customize UI & Code"}</span>
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="inline-flex flex-wrap items-center gap-1.5">
      <div className="inline-flex items-center gap-0.5 rounded-lg border border-[#223042] bg-[#0D141D]/80 p-0.5">
        <button
          type="button"
          onClick={() => setSurfaceStyle("liquid")}
          className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            surfaceStyle === "liquid" ? "bg-[#182433] text-[#4EC49F]" : "text-[#8FA2B7] hover:text-[#ECF1F7]"
          }`}
        >
          <Droplets className="h-3.5 w-3.5" />
          Liquid
        </button>
        <button
          type="button"
          onClick={() => setSurfaceStyle("cinema")}
          className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            surfaceStyle === "cinema" ? "bg-[#182433] text-[#DFC07A]" : "text-[#8FA2B7] hover:text-[#ECF1F7]"
          }`}
        >
          <Film className="h-3.5 w-3.5" />
          Cinema
        </button>
        <button
          type="button"
          onClick={() => setSurfaceStyle("solid")}
          className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            surfaceStyle === "solid" ? "bg-[#182433] text-[#ECF1F7]" : "text-[#8FA2B7] hover:text-[#ECF1F7]"
          }`}
        >
          <Square className="h-3.5 w-3.5" />
          Solid
        </button>
      </div>
      <button
        type="button"
        onClick={toggleTheme}
        className="inline-flex items-center gap-1.5 rounded-lg border border-[#223042] bg-[#111924] px-2.5 py-1.5 text-xs font-medium text-[#9EB0C3] hover:text-[#DFC07A] transition-colors whitespace-nowrap shrink-0"
      >
        {theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
        <span>{theme === "dark" ? "Light" : "Dark"}</span>
      </button>
    </div>
  );
}
