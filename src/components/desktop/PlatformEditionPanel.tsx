import React from "react";
import { Copy, Globe, Monitor, Smartphone, Terminal } from "lucide-react";
import { useAwenet } from "../../context/AwenetContext";
import { PWAInstallButton } from "../PWAInstallButton";

export function PlatformEditionPanel() {
  const { notify } = useAwenet();
  const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  const isStandalone =
    typeof window !== "undefined" &&
    (window.matchMedia?.("(display-mode: standalone)").matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true);

  const copyCmd = (cmd: string, label: string) => {
    void navigator.clipboard.writeText(cmd);
    notify(`${label} copied.`);
  };

  return (
    <section className="rounded-xl border border-[#223042] bg-[#111924] p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold text-[#F3F7FC]">AWENET Versia net — Web · Mobile · Desktop</h2>
          <p className="mt-1 text-xs text-[#8FA2B7]">
            Full feature parity on Web &amp; Mobile, plus Desktop Power Edition with local node daemon and multi-node Docker cluster pack.
          </p>
        </div>
        <span className="font-mono text-xs text-[#4EC49F]">
          Active: {isTauri ? "Desktop Tauri" : isStandalone ? "Installed PWA" : "Web Browser"}
        </span>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Web */}
        <div className="rounded-xl border border-[#223042] bg-[#0B1119]/75 p-4 space-y-3 aw-panel-lift">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#ECF1F7]">
            <Globe className="h-4 w-4 text-[#6FA8DC]" />
            Web Edition
          </div>
          <p className="text-xs text-[#8FA2B7]">
            All 22 modules ready directly in the browser with offline IndexedDB cache, real-time sync, and switchable Liquid/Solid UI.
          </p>
          <div className="font-mono text-[11px] text-[#4EC49F]">100% Modules · Live Sync · TOTP 2FA</div>
        </div>

        {/* Mobile */}
        <div className="rounded-xl border border-[#223042] bg-[#0B1119]/75 p-4 space-y-3 aw-panel-lift">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#ECF1F7]">
            <Smartphone className="h-4 w-4 text-[#4EC49F]" />
            Mobile Edition (PWA + Android)
          </div>
          <p className="text-xs text-[#8FA2B7]">
            Installable standalone PWA with iOS/Android icons, full slide-out menu covering every module, and Capacitor Android project included.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => copyCmd("npx cap sync android && npx cap open android", "Android build command")}
              className="inline-flex items-center gap-1 rounded-lg border border-[#223042] px-2.5 py-1.5 text-[11px] text-[#ECF1F7] hover:bg-[#16202E]"
            >
              <Copy className="h-3 w-3" />
              Android cmd
            </button>
          </div>
        </div>

        {/* Desktop Power Edition */}
        <div className="rounded-xl border border-[#DFC07A]/35 bg-[#DFC07A]/8 p-4 space-y-3 aw-panel-lift">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#DFC07A]">
            <Monitor className="h-4 w-4" />
            Desktop Power Edition (Tauri 2)
          </div>
          <p className="text-xs text-[#9EB0C3]">
            Most powerful mode: native desktop app, headless local node daemon, CLI automation, and one-command 3-node HTTPS Docker cluster.
          </p>
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => copyCmd("npx tsx scripts/awenet-node-daemon.ts --name my-desktop-node --share 50", "Node Daemon command")}
              className="flex w-full items-center justify-between gap-2 rounded-lg border border-[#223042] bg-[#0B1119] px-2.5 py-1.5 font-mono text-[11px] text-[#ECF1F7] hover:border-[#DFC07A]/50"
            >
              <span className="inline-flex items-center gap-1.5 truncate">
                <Terminal className="h-3 w-3 text-[#DFC07A] shrink-0" />
                awenet-node-daemon.ts
              </span>
              <Copy className="h-3 w-3 text-[#7E92A8] shrink-0" />
            </button>
            <button
              type="button"
              onClick={() => copyCmd("docker compose -f deploy/docker-compose.yml up -d --build", "3-Node Cluster command")}
              className="flex w-full items-center justify-between gap-2 rounded-lg border border-[#223042] bg-[#0B1119] px-2.5 py-1.5 font-mono text-[11px] text-[#ECF1F7] hover:border-[#DFC07A]/50"
            >
              <span className="truncate">docker compose -f deploy/docker-compose.yml up -d</span>
              <Copy className="h-3 w-3 text-[#7E92A8] shrink-0" />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
