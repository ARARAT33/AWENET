import React, { useState } from "react";
import { Download, MonitorSmartphone, WifiOff, X } from "lucide-react";
import { useOnlineStatus, usePWAInstall } from "../hooks/usePWAInstall";

export const PWAInstallButton: React.FC<{
  compact?: boolean;
  label?: string;
  className?: string;
}> = ({ compact = false, label = "Install App", className = "" }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (!accepted) setShowGuide(true);
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        className={
          className ||
          `inline-flex items-center justify-center gap-2 rounded-full font-medium transition-colors whitespace-nowrap shrink-0 ${
            compact
              ? "border border-[#2B3C52] bg-[#16202E] px-3 py-1.5 text-xs text-[#ECF1F7] hover:border-[#DFC07A]/60"
              : "bg-[#DFC07A] px-4 py-2 text-xs font-semibold text-[#0B1017] hover:bg-[#ECD294]"
          }`
        }
      >
        <Download className="h-3.5 w-3.5 shrink-0" />
        <span>{label}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-[#2B3C52] bg-[#111924] p-6 space-y-4 shadow-xl"
            onClick={e => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MonitorSmartphone className="h-4 w-4 text-[#DFC07A]" />
                <h3 className="font-display text-base font-semibold text-[#F3F7FC]">Install AWENET App</h3>
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setShowGuide(false)}
                className="rounded-lg p-1 text-[#8FA2B7] hover:bg-[#192434] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs leading-relaxed text-[#9EB0C3]">
              The web version stays calm and minimal (Browser, Chat &amp; Profile). Install AWENET as an app (PWA) to unlock the full ecosystem — Vault, Wallet, Store, WORKS, Cloud, Mesh/IPFS, Nodes &amp; Admin tools.
            </p>

            {isIOS ? (
              <ol className="space-y-2 rounded-xl border border-[#223042] bg-[#0D141D] p-3.5 text-xs text-[#ECF1F7]">
                <li>1. Tap the <strong>Share</strong> button in Safari.</li>
                <li>2. Select <strong>Add to Home Screen</strong>.</li>
                <li>3. Open <strong>AWENET</strong> from your home screen.</li>
              </ol>
            ) : (
              <ol className="space-y-2 rounded-xl border border-[#223042] bg-[#0D141D] p-3.5 text-xs text-[#ECF1F7]">
                <li>1. Open this page in <strong>Chrome, Edge, or Brave</strong> (outside embedded preview frames if needed).</li>
                <li>2. Click the <strong>Install</strong> icon in the address bar (or menu <strong>→ Install AWENET</strong>).</li>
                <li>3. Launch AWENET from your desktop or home screen.</li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full rounded-xl bg-[#DFC07A] py-2.5 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296]"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const online = useOnlineStatus();
  if (online) return null;
  return (
    <div
      role="status"
      className="fixed bottom-4 left-4 z-50 inline-flex items-center gap-2 rounded-xl border border-amber-500/40 bg-[#1B1914] px-3 py-2 text-xs font-medium text-amber-300"
    >
      <WifiOff className="h-3.5 w-3.5" />
      <span>Offline — Cached app active</span>
    </div>
  );
};
