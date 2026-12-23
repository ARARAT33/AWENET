import React from "react";
import { Droplets, Moon, Square, Sun } from "lucide-react";
import { useAwenet } from "../context/AwenetContext";

export function SurfaceModeSwitch({ compact = false }: { compact?: boolean }) {
  const { surfaceStyle, setSurfaceStyle, theme, toggleTheme } = useAwenet();

  if (compact) {
    return (
      <button
        type="button"
        onClick={() => setSurfaceStyle(surfaceStyle === "liquid" ? "solid" : "liquid")}
        title={surfaceStyle === "liquid" ? "Switch to solid crisp UI" : "Switch to animated liquid glass UI"}
        aria-label="Toggle liquid glass surface"
        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
          surfaceStyle === "liquid"
            ? "border-[#4EC49F]/50 bg-[#4EC49F]/12 text-[#4EC49F]"
            : "border-[#223042] bg-[#111924] text-[#8FA2B7] hover:text-[#ECF1F7]"
        }`}
      >
        {surfaceStyle === "liquid" ? <Droplets className="h-3.5 w-3.5" /> : <Square className="h-3.5 w-3.5" />}
        <span>{surfaceStyle === "liquid" ? "Liquid" : "Solid"}</span>
      </button>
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
          Liquid Glass
        </button>
        <button
          type="button"
          onClick={() => setSurfaceStyle("solid")}
          className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            surfaceStyle === "solid" ? "bg-[#182433] text-[#DFC07A]" : "text-[#8FA2B7] hover:text-[#ECF1F7]"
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
