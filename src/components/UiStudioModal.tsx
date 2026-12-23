import React, { useState } from "react";
import { Check, Code2, Download, Eye, EyeOff, Palette, RotateCcw, ShieldAlert, Sparkles, Upload, X } from "lucide-react";
import { useAwenet } from "../context/AwenetContext";
import {
  CUSTOM_UI_PRESETS,
  MODULE_CATALOG,
  normalizeCustomUiConfig,
  type CustomLayoutMode,
  type LocalCustomUiConfig
} from "../core/customUiEngine";
import type { ModuleId } from "../types/awenet";

export function UiStudioModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { customUi, saveCustomUi, resetCustomUi, notify } = useAwenet();
  const [draft, setDraft] = useState<LocalCustomUiConfig>(() => customUi);
  const [tab, setTab] = useState<"theme" | "layout" | "code" | "modules">("theme");
  const [importJson, setImportJson] = useState("");

  React.useEffect(() => {
    if (open) setDraft(customUi);
  }, [open, customUi]);

  if (!open) return null;

  const applyAndSave = (next: LocalCustomUiConfig, message = "Local UI applied (only on your device).") => {
    const normalized = normalizeCustomUiConfig({ ...next, updatedAt: Date.now() });
    setDraft(normalized);
    saveCustomUi(normalized);
    notify(message);
  };

  const applyPreset = (presetId: string) => {
    const preset = CUSTOM_UI_PRESETS.find(p => p.id === presetId);
    if (!preset) return;
    applyAndSave(
      { ...draft, ...preset.patch, presetId, enabled: true },
      `Preset "${preset.name}" applied locally.`
    );
  };

  const toggleModuleHidden = (id: ModuleId) => {
    const exists = draft.hiddenModules.includes(id);
    const hiddenModules = exists
      ? draft.hiddenModules.filter(m => m !== id)
      : [...draft.hiddenModules, id];
    setDraft({ ...draft, hiddenModules });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md">
      <div className="aw-solid-popover flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#2B3C52] shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#223042] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Sparkles className="h-5 w-5 text-[#DFC07A]" />
            <div>
              <h2 className="font-display text-base font-bold text-[#F3F7FC]">
                100% Personal UI &amp; Code Studio (Մենակ իմ մոտ)
              </h2>
              <p className="text-[11px] text-[#8FA2B7]">
                Customize colors, layout, navigation, or replace the entire UI with your own CSS &amp; HTML. Stored strictly in your browser.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#2B3C52] bg-[#0D141D] px-3 py-1.5 text-xs font-semibold text-[#ECF1F7]">
              <input
                type="checkbox"
                checked={draft.enabled}
                onChange={e => applyAndSave({ ...draft, enabled: e.target.checked })}
                className="accent-[#4EC49F]"
              />
              <span>{draft.enabled ? "Custom UI Active" : "Enable Custom UI"}</span>
            </label>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close UI Studio"
              className="rounded-lg border border-[#223042] p-1.5 text-[#8FA2B7] hover:text-[#ECF1F7]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Subtabs */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2C3D] bg-[#0D141D] px-5 py-2.5">
          <div className="flex flex-wrap gap-1.5">
            {[
              { id: "theme", label: "Theme & Presets", icon: Palette },
              { id: "layout", label: "Layout & Branding", icon: Sparkles },
              { id: "code", label: "100% Code Editor (CSS/HTML)", icon: Code2 },
              { id: "modules", label: "Tabs & Navigation", icon: Eye }
            ].map(t => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id as typeof tab)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                    tab === t.id ? "bg-[#192434] text-[#DFC07A]" : "text-[#8FA2B7] hover:text-[#ECF1F7]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {t.label}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => {
              resetCustomUi();
              setDraft(normalizeCustomUiConfig({ enabled: false }));
              notify("Default AWENET UI restored.");
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-[11px] font-semibold text-rose-300 hover:bg-rose-500/20"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Restore Default UI
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {tab === "theme" && (
            <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {CUSTOM_UI_PRESETS.map(p => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applyPreset(p.id)}
                    className={`rounded-xl border p-3.5 text-left transition-colors ${
                      draft.presetId === p.id && draft.enabled
                        ? "border-[#DFC07A] bg-[#16202E]"
                        : "border-[#223042] bg-[#0D141D] hover:border-[#32455D]"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-[#F3F7FC]">{p.name}</span>
                      <span
                        className="h-3.5 w-3.5 rounded-full border border-white/25"
                        style={{ backgroundColor: p.patch.accentHex }}
                      />
                    </div>
                    <p className="mt-1 text-[11px] text-[#8FA2B7]">{p.description}</p>
                  </button>
                ))}
              </div>

              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5 rounded-xl border border-[#223042] bg-[#0D141D] p-4">
                {[
                  { key: "accentHex", label: "Accent Color" },
                  { key: "tealHex", label: "Secondary Color" },
                  { key: "canvasBgHex", label: "Background" },
                  { key: "surfaceBgHex", label: "Card Surface" },
                  { key: "textHex", label: "Primary Text" }
                ].map(item => (
                  <label key={item.key} className="space-y-1.5 text-xs text-[#9EB0C3]">
                    <span className="block">{item.label}</span>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={String(draft[item.key as keyof LocalCustomUiConfig])}
                        onChange={e =>
                          setDraft({ ...draft, [item.key]: e.target.value, enabled: true })
                        }
                        className="h-8 w-10 cursor-pointer rounded border border-[#2B3C52] bg-transparent"
                      />
                      <span className="font-mono text-[11px] text-[#ECF1F7]">
                        {String(draft[item.key as keyof LocalCustomUiConfig])}
                      </span>
                    </div>
                  </label>
                ))}
              </div>

              <div className="grid gap-4 sm:grid-cols-3 rounded-xl border border-[#223042] bg-[#0D141D] p-4">
                <label className="space-y-1.5 text-xs text-[#9EB0C3]">
                  <span>Typography</span>
                  <select
                    value={draft.fontFamily}
                    onChange={e =>
                      setDraft({
                        ...draft,
                        fontFamily: e.target.value as LocalCustomUiConfig["fontFamily"],
                        enabled: true
                      })
                    }
                    className="w-full rounded-lg border border-[#223042] bg-[#111924] px-3 py-2 text-xs text-[#ECF1F7]"
                  >
                    <option value="default">DM Sans (Default)</option>
                    <option value="geometric">Manrope Geometric</option>
                    <option value="mono">JetBrains Mono</option>
                    <option value="serif">Editorial Serif</option>
                  </select>
                </label>
                <label className="space-y-1.5 text-xs text-[#9EB0C3]">
                  <span className="flex justify-between">
                    <span>Corner Radius</span>
                    <span className="font-mono text-[#ECF1F7]">{draft.borderRadiusPx}px</span>
                  </span>
                  <input
                    type="range"
                    min={4}
                    max={28}
                    value={draft.borderRadiusPx}
                    onChange={e =>
                      setDraft({ ...draft, borderRadiusPx: Number(e.target.value), enabled: true })
                    }
                    className="w-full accent-[#DFC07A]"
                  />
                </label>
                <label className="space-y-1.5 text-xs text-[#9EB0C3]">
                  <span className="flex justify-between">
                    <span>Liquid Glass Blur</span>
                    <span className="font-mono text-[#ECF1F7]">{draft.glassBlurPx}px</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={36}
                    value={draft.glassBlurPx}
                    onChange={e =>
                      setDraft({ ...draft, glassBlurPx: Number(e.target.value), enabled: true })
                    }
                    className="w-full accent-[#4EC49F]"
                  />
                </label>
              </div>
            </>
          )}

          {tab === "layout" && (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {(
                  [
                    { id: "standard", title: "Standard Sidebar", desc: "Classic AWENET left rail + header" },
                    { id: "top-dock", title: "Top Navigation Dock", desc: "Compact horizontal top launcher bar" },
                    { id: "focus", title: "Clean Focus Mode", desc: "Distraction-free single canvas" },
                    { id: "custom-code", title: "100% Custom Code UI", desc: "Replaces shell chrome with your HTML/CSS" }
                  ] as Array<{ id: CustomLayoutMode; title: string; desc: string }>
                ).map(mode => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setDraft({ ...draft, layoutMode: mode.id, enabled: true })}
                    className={`rounded-xl border p-3.5 text-left transition-colors ${
                      draft.layoutMode === mode.id
                        ? "border-[#DFC07A] bg-[#16202E]"
                        : "border-[#223042] bg-[#0D141D]"
                    }`}
                  >
                    <div className="text-xs font-bold text-[#F3F7FC]">{mode.title}</div>
                    <p className="mt-1 text-[11px] text-[#8FA2B7]">{mode.desc}</p>
                  </button>
                ))}
              </div>

              <div className="grid gap-4 sm:grid-cols-2 rounded-xl border border-[#223042] bg-[#0D141D] p-4">
                <label className="space-y-1.5 text-xs text-[#9EB0C3]">
                  <span>Personal Brand Title (local only)</span>
                  <input
                    value={draft.customBrandTitle}
                    onChange={e => setDraft({ ...draft, customBrandTitle: e.target.value, enabled: true })}
                    placeholder="AWENET"
                    className="w-full rounded-lg border border-[#223042] bg-[#111924] px-3 py-2 text-xs text-[#ECF1F7]"
                  />
                </label>
                <label className="space-y-1.5 text-xs text-[#9EB0C3]">
                  <span>Personal Top Banner Text</span>
                  <input
                    value={draft.customBannerText}
                    onChange={e => setDraft({ ...draft, customBannerText: e.target.value, enabled: true })}
                    placeholder="Optional personal workspace status line…"
                    className="w-full rounded-lg border border-[#223042] bg-[#111924] px-3 py-2 text-xs text-[#ECF1F7]"
                  />
                </label>
              </div>
            </div>
          )}

          {tab === "code" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#DFC07A]/35 bg-[#DFC07A]/10 px-4 py-2.5 text-[11px] text-[#DFC07A]">
                <span className="flex items-center gap-2">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  <span>
                    Emergency Escape: Press <kbd className="rounded bg-black/40 px-1.5 py-0.5 font-mono">Shift + Esc</kbd> or add <code className="font-mono">?safe_ui=1</code> to reset custom CSS/HTML immediately.
                  </span>
                </span>
                <label className="inline-flex items-center gap-1.5 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.layoutMode === "custom-code"}
                    onChange={e =>
                      setDraft({
                        ...draft,
                        layoutMode: e.target.checked ? "custom-code" : "standard",
                        enabled: true
                      })
                    }
                    className="accent-[#DFC07A]"
                  />
                  Activate 100% Custom Shell HTML
                </label>
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <label className="space-y-1.5 text-xs text-[#9EB0C3]">
                  <span className="font-semibold text-[#F3F7FC]">Custom CSS (Local Only)</span>
                  <textarea
                    rows={11}
                    value={draft.customCss}
                    onChange={e => setDraft({ ...draft, customCss: e.target.value, enabled: true })}
                    placeholder={`.aw-custom-shell { border: 1px solid #DFC07A; padding: 12px; border-radius: 14px; }\n.aw-custom-nav button { margin-right: 6px; padding: 6px 12px; border-radius: 8px; background: #182433; color: #fff; }`}
                    className="w-full rounded-xl border border-[#223042] bg-[#0A0F16] p-3 font-mono text-[11.5px] text-[#4EC49F]"
                  />
                </label>
                <label className="space-y-1.5 text-xs text-[#9EB0C3]">
                  <span className="font-semibold text-[#F3F7FC]">
                    100% Custom Shell HTML ({"{{brand}}, {{alias}}, {{uid}}, {{balance}}, data-aw-nav"})
                  </span>
                  <textarea
                    rows={11}
                    value={draft.customShellHtml}
                    onChange={e => setDraft({ ...draft, customShellHtml: e.target.value, enabled: true })}
                    className="w-full rounded-xl border border-[#223042] bg-[#0A0F16] p-3 font-mono text-[11.5px] text-[#DFC07A]"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#223042] bg-[#0D141D] p-3 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    const blob = new Blob([JSON.stringify(draft, null, 2)], { type: "application/json" });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = `awenet-custom-ui-${Date.now()}.json`;
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#2B3C52] px-3 py-1.5 text-[#ECF1F7] hover:border-[#DFC07A]"
                >
                  <Download className="h-3.5 w-3.5 text-[#DFC07A]" />
                  Export My UI Pack JSON
                </button>
                <input
                  value={importJson}
                  onChange={e => setImportJson(e.target.value)}
                  placeholder="Paste UI Pack JSON to import locally…"
                  className="min-w-[220px] flex-1 rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-1.5 font-mono text-[11px] text-[#ECF1F7]"
                />
                <button
                  type="button"
                  onClick={() => {
                    try {
                      const parsed = JSON.parse(importJson);
                      applyAndSave({ ...normalizeCustomUiConfig(parsed), enabled: true }, "Imported custom UI pack locally.");
                      setImportJson("");
                    } catch {
                      notify("Invalid UI pack JSON.");
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#4EC49F] px-3 py-1.5 font-semibold text-[#081216]"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Import Pack
                </button>
              </div>
            </div>
          )}

          {tab === "modules" && (
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {MODULE_CATALOG.map(mod => {
                const hidden = draft.hiddenModules.includes(mod.id);
                return (
                  <div
                    key={mod.id}
                    className={`rounded-xl border p-3 space-y-2 ${
                      hidden ? "border-rose-500/30 bg-rose-500/5 opacity-70" : "border-[#223042] bg-[#0D141D]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#F3F7FC]">{mod.label}</span>
                      <button
                        type="button"
                        onClick={() => toggleModuleHidden(mod.id)}
                        className="inline-flex items-center gap-1 rounded border border-[#2B3C52] px-2 py-0.5 text-[10px] text-[#9EB0C3]"
                      >
                        {hidden ? <EyeOff className="h-3 w-3 text-rose-300" /> : <Eye className="h-3 w-3 text-[#4EC49F]" />}
                        {hidden ? "Hidden" : "Visible"}
                      </button>
                    </div>
                    <input
                      value={draft.customLabels[mod.id] || ""}
                      onChange={e =>
                        setDraft({
                          ...draft,
                          enabled: true,
                          customLabels: { ...draft.customLabels, [mod.id]: e.target.value }
                        })
                      }
                      placeholder={`Rename "${mod.label}"…`}
                      className="w-full rounded-lg border border-[#223042] bg-[#111924] px-2.5 py-1 text-[11px] text-[#ECF1F7]"
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#223042] bg-[#0D141D] px-5 py-3.5">
          <span className="text-[11px] text-[#7E92A8]">
            Changes stay 100% local on your browser/device and never alter other users&apos; screens.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[#223042] px-4 py-2 text-xs font-medium text-[#9EB0C3]"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => applyAndSave({ ...draft, enabled: true })}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#DFC07A] px-4 py-2 text-xs font-bold text-[#0B1017] hover:bg-[#EBD296]"
            >
              <Check className="h-3.5 w-3.5" />
              Save &amp; Apply My UI
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
