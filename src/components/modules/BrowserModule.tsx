import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Cloud,
  ExternalLink,
  FolderLock,
  Globe,
  Hammer,
  Megaphone,
  MessageCircle,
  Network,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Store,
  UserCircle2,
  Wallet
} from "lucide-react";
import { useAwenet } from "../../context/AwenetContext";
import { apiRequest } from "../../core/api";
import { shortId } from "../../core/crypto";
import { usePWAInstall } from "../../hooks/usePWAInstall";
import { PWAInstallButton } from "../PWAInstallButton";

interface ProbeResult {
  url: string;
  status: number;
  title: string;
  description: string;
  awenetAddress: string | null;
  awenetSiteExists: boolean;
  iframeLikelyBlocked: boolean;
}

const AWENET_TLD_REGEX = /\.(awe|netx|cloudx|workx|mesh|node|pub|devx|appx|web3x|storex|orgx|edux|mailx|box|one|air|zone)(\/|$)/i;

function looksLikeExternalUrl(raw: string): boolean {
  const s = raw.trim();
  if (!s || s.includes(" ")) return false;
  if (/^awe:\/\//i.test(s) || AWENET_TLD_REGEX.test(s)) return false;
  if (/^https?:\/\//i.test(s)) return true;
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(s);
}

export function BrowserModule() {
  const {
    sites,
    refreshSites,
    pendingBrowserTarget,
    clearPendingBrowserTarget,
    setActiveModule,
    channels,
    appearance,
    builtinApps,
    identity,
    notify
  } = useAwenet();
  const [address, setAddress] = useState("");
  const [query, setQuery] = useState("");
  const [activeDomain, setActiveDomain] = useState<string | null>(null);
  const [probe, setProbe] = useState<ProbeResult | null>(null);
  const [probeError, setProbeError] = useState("");
  const [showLiveFrame, setShowLiveFrame] = useState(false);
  const [loading, setLoading] = useState(false);
  const { isStandalone } = usePWAInstall();

  const unread = channels.reduce((s, c) => s + (c.unreadCount || 0), 0);

  // Safe Sign-in with AWE-ID postMessage bridge for published sites
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (!ev.data || ev.data.source !== "awenet-site" || ev.data.type !== "awenet:request-auth") return;
      if (!activeDomain || !identity) return;
      const targetWin = ev.source as Window | null;
      if (targetWin && typeof targetWin.postMessage === "function") {
        targetWin.postMessage(
          {
            source: "awenet-host",
            type: "awenet:auth-result",
            payload: {
              ok: true,
              aweId: identity.aweId,
              uid: identity.uid || "",
              alias: identity.alias
            }
          },
          "*"
        );
        notify(`Shared AWE-ID sign-in with ${activeDomain}`);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [activeDomain, identity, notify]);

  useEffect(() => {
    if (pendingBrowserTarget) {
      const target = pendingBrowserTarget.trim();
      setAddress(target);
      const found = sites.find(s => s.domain.toLowerCase() === target.toLowerCase());
      if (found) {
        setProbe(null);
        setProbeError("");
        setActiveDomain(found.domain);
      } else if (looksLikeExternalUrl(target)) {
        void runProbe(target);
      }
      clearPendingBrowserTarget();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingBrowserTarget, sites, clearPendingBrowserTarget]);

  const activeSite = useMemo(
    () => sites.find(s => s.domain.toLowerCase() === (activeDomain || "").toLowerCase()) || null,
    [sites, activeDomain]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sites;
    return sites.filter(
      s =>
        s.domain.toLowerCase().includes(q) ||
        s.title.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q)
    );
  }, [sites, query]);

  const runProbe = async (rawTarget: string) => {
    const url = /^https?:\/\//i.test(rawTarget.trim()) ? rawTarget.trim() : `https://${rawTarget.trim()}`;
    setLoading(true);
    setProbeError("");
    setShowLiveFrame(false);
    setActiveDomain(null);
    try {
      const res = await apiRequest<ProbeResult>("GET", `/api/browser/probe?url=${encodeURIComponent(url)}`);
      if (res.awenetAddress) {
        const cleanAwe = res.awenetAddress.toLowerCase().replace(/^awe:\/\//, "").replace(/\/.*$/, "");
        const localMatch = sites.find(
          s => s.domain.toLowerCase() === cleanAwe || s.domain.toLowerCase() === `${cleanAwe}.awe`
        );
        if (localMatch) {
          setProbe(null);
          setActiveDomain(localMatch.domain);
          setAddress(localMatch.domain);
          notify(`Detected AWENET address — auto-switched to ${localMatch.domain}`);
          return;
        }
        notify(`AWENET address detected: ${res.awenetAddress}`);
      }
      setProbe(res);
      setAddress(res.url || url);
    } catch (err) {
      setProbe(null);
      setProbeError(err instanceof Error ? err.message : "Could not reach website.");
    } finally {
      setLoading(false);
    }
  };

  const handleNavigate = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = address.trim();
    if (!raw) {
      setActiveDomain(null);
      setProbe(null);
      setProbeError("");
      setQuery("");
      return;
    }

    const cleaned = raw.toLowerCase().replace(/^awe:\/\//, "").replace(/^https?:\/\//, "").replace(/\/$/, "");
    const match = sites.find(
      s => s.domain.toLowerCase() === cleaned || s.domain.toLowerCase() === `${cleaned}.awe`
    );
    if (match) {
      setProbe(null);
      setProbeError("");
      setActiveDomain(match.domain);
      setAddress(match.domain);
      return;
    }

    if (looksLikeExternalUrl(raw)) {
      void runProbe(raw);
      return;
    }

    setProbe(null);
    setProbeError("");
    setActiveDomain(null);
    setQuery(cleaned);
  };

  const handleRefresh = async () => {
    setLoading(true);
    try {
      await refreshSites(query);
    } finally {
      setLoading(false);
    }
  };

  const goHome = () => {
    setActiveDomain(null);
    setProbe(null);
    setProbeError("");
    setShowLiveFrame(false);
    setAddress("");
    setQuery("");
  };

  if (activeSite) {
    return (
      <div className="space-y-3">
        <form onSubmit={handleNavigate} className="flex items-center gap-2 rounded-full border border-[#223042] bg-[#111924] p-1.5 pl-2 shadow-sm">
          <button
            type="button"
            onClick={goHome}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[#A7B7C8] hover:bg-[#1B2838] hover:text-white shrink-0"
            aria-label="Back to home"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="flex flex-1 items-center gap-2 rounded-full bg-[#0A0F16] px-3.5 py-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-[#4EC49F] shrink-0" />
            <input
              value={address}
              onChange={e => setAddress(e.target.value)}
              placeholder="Search, .awe/.netx address, or https:// website"
              className="w-full bg-transparent text-xs text-[#ECF1F7] placeholder:text-[#6B8098] focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={loading}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[#A7B7C8] hover:bg-[#1B2838] hover:text-white shrink-0"
            aria-label="Reload"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </form>

        <div className="overflow-hidden rounded-2xl border border-[#223042] bg-white shadow-sm">
          <iframe
            title={activeSite.title}
            sandbox={activeSite.aweidAuthEnabled ? "allow-scripts" : ""}
            srcDoc={activeSite.html}
            className="h-[calc(100vh-180px)] min-h-[480px] w-full"
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 px-2 text-[11px] text-[#7E92A8]">
          <span>
            {activeSite.domain} · {activeSite.aweidAuthEnabled ? "AWE-ID Sign-in enabled" : "Sandboxed AWENET site"}
          </span>
          <span className="font-mono">{shortId(activeSite.entryCid || activeSite.cid, 10, 6)}</span>
        </div>
      </div>
    );
  }

  if (probe) {
    return (
      <div className="space-y-4">
        <form onSubmit={handleNavigate} className="flex items-center gap-2 rounded-full border border-[#223042] bg-[#111924] p-1.5 pl-2 shadow-sm">
          <button
            type="button"
            onClick={goHome}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[#A7B7C8] hover:bg-[#1B2838] hover:text-white shrink-0"
            aria-label="Back to home"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="flex flex-1 items-center gap-2 rounded-full bg-[#0A0F16] px-3.5 py-1.5">
            <Globe className="h-3.5 w-3.5 text-[#DFC07A] shrink-0" />
            <input
              value={address}
              onChange={e => setAddress(e.target.value)}
              placeholder="Search, .awe/.netx address, or https:// website"
              className="w-full bg-transparent text-xs text-[#ECF1F7] placeholder:text-[#6B8098] focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="rounded-full bg-[#DFC07A] px-4 py-1.5 text-xs font-semibold text-[#0B1017] shrink-0"
          >
            Open
          </button>
        </form>

        {probe.awenetAddress && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#4EC49F]/40 bg-[#111924] p-4">
            <div className="flex items-center gap-2.5 text-xs text-[#ECF1F7]">
              <Sparkles className="h-4 w-4 text-[#4EC49F] shrink-0" />
              <span>
                This site declares an AWENET address:{" "}
                <strong className="font-mono text-[#4EC49F]">{probe.awenetAddress}</strong>
              </span>
            </div>
            <span className="text-[11px] text-[#8FA2B7]">Not mirrored locally yet</span>
          </div>
        )}

        <div className="rounded-2xl border border-[#223042] bg-[#111924] p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <div className="font-mono text-[11px] text-[#7E92A8]">HTTP {probe.status} · {probe.url}</div>
              <h2 className="font-display text-xl font-bold text-[#F3F7FC]">{probe.title || probe.url}</h2>
              {probe.description && <p className="text-sm text-[#9EB0C3] max-w-2xl">{probe.description}</p>}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowLiveFrame(v => !v)}
                className="rounded-lg border border-[#2B3C52] bg-[#0D141D] px-3.5 py-2 text-xs font-medium text-[#ECF1F7]"
              >
                {showLiveFrame ? "Hide Preview" : "Load In-App Preview"}
              </button>
              <a
                href={probe.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#DFC07A] px-3.5 py-2 text-xs font-semibold text-[#0B1017]"
              >
                Open Tab
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          </div>

          {probe.iframeLikelyBlocked && (
            <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
              This external website blocks embedding inside an iframe. Use Open Tab to view it directly.
            </p>
          )}

          {showLiveFrame && (
            <div className="overflow-hidden rounded-xl border border-[#223042] bg-white">
              <iframe
                title={probe.title}
                src={probe.url}
                sandbox="allow-scripts allow-forms allow-same-origin"
                referrerPolicy="no-referrer"
                className="h-[520px] w-full"
              />
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col items-center pt-10 pb-10 sm:pt-20 space-y-8">
      {appearance.announcement && (
        <div className="flex w-full items-center gap-2.5 rounded-2xl border border-[#223042] bg-[#111924] px-4 py-2.5 text-xs text-[#ECF1F7]">
          <Megaphone className="h-4 w-4 text-[#DFC07A] shrink-0" />
          <span>{appearance.announcement}</span>
        </div>
      )}

      {/* Calm centered wordmark matching screenshot aesthetic */}
      <div className="w-full space-y-6 text-center">
        <h1 className="font-display text-5xl font-bold tracking-tight text-[#DFC07A] sm:text-6xl select-none">
          AWENET
        </h1>

        {/* Clean airy white rounded-full search bar with + on left and action button on right */}
        <form
          onSubmit={handleNavigate}
          className="mx-auto flex w-full max-w-[600px] items-center gap-2 rounded-full border border-[#223042] bg-[#111924] py-1.5 pl-2.5 pr-2 shadow-[0_6px_24px_-10px_rgba(0,0,0,0.22)] focus-within:border-[#DFC07A]/60 transition-colors"
        >
          {isStandalone ? (
            <button
              type="button"
              onClick={() => setActiveModule("developer")}
              title="Publish a site or app"
              aria-label="Publish site or app"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#8FA2B7] hover:bg-[#192434] hover:text-[#ECF1F7] transition-colors"
            >
              <Plus className="h-5 w-5" />
            </button>
          ) : (
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center text-[#8FA2B7]">
              <Globe className="h-4 w-4" />
            </span>
          )}
          <input
            value={address}
            onChange={e => {
              setAddress(e.target.value);
              if (!looksLikeExternalUrl(e.target.value)) setQuery(e.target.value);
            }}
            placeholder="Search AWENET, .awe/.netx site, or web URL"
            className="w-full bg-transparent py-2 text-[14.5px] text-[#ECF1F7] placeholder:text-[#7E92A8] focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#192434] px-4 text-xs font-medium text-[#ECF1F7] hover:bg-[#DFC07A] hover:text-[#0B1017] transition-colors shrink-0 disabled:opacity-50 whitespace-nowrap"
          >
            <Search className="h-3.5 w-3.5" />
            <span>{loading ? "Opening…" : "Explore"}</span>
          </button>
        </form>

        {probeError && (
          <p role="alert" className="text-xs text-rose-300">
            {probeError}
          </p>
        )}

        {/* Action pills: full ecosystem in installed PWA, single calm Install CTA on Web */}
        {isStandalone ? (
          <div className="mx-auto flex w-full max-w-[600px] flex-wrap items-center justify-center gap-3 pt-1">
            {[
              { id: "works" as const, label: "WORKS Tasks", icon: Hammer },
              { id: "cloud" as const, label: "AWENET Cloud", icon: Cloud },
              { id: "meshnet" as const, label: "Mesh & IPFS", icon: Network }
            ].map(action => {
              const Icon = action.icon;
              return (
                <button
                  key={action.id}
                  type="button"
                  onClick={() => setActiveModule(action.id)}
                  className="flex min-w-[152px] flex-1 sm:flex-none items-center justify-center gap-2.5 rounded-2xl bg-[#192434] px-5 py-3 text-[13px] font-medium text-[#ECF1F7] hover:opacity-90 transition-opacity whitespace-nowrap"
                >
                  <Icon className="h-4 w-4 text-[#DFC07A] shrink-0" />
                  <span>{action.label}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="flex flex-col items-center gap-2 pt-1">
            <PWAInstallButton
              label="Install AWENET App (PWA)"
              className="inline-flex items-center justify-center gap-2 rounded-2xl bg-[#192434] px-6 py-3 text-[13px] font-medium text-[#ECF1F7] hover:opacity-90 transition-opacity whitespace-nowrap"
            />
            <p className="text-[11.5px] text-[#7E92A8]">
              Web keeps things minimal. Install the app for the full ecosystem.
            </p>
          </div>
        )}
      </div>

      {/* Circular icon shortcuts */}
      <div className="flex flex-wrap items-start justify-center gap-6 sm:gap-8 pt-2">
        {(isStandalone
          ? [
              { id: "messenger" as const, label: "Chats", icon: MessageCircle, badge: unread > 0 ? String(unread) : "" },
              { id: "marketplace" as const, label: "Store", icon: Store, badge: "" },
              { id: "storage" as const, label: "Vault", icon: FolderLock, badge: "" },
              { id: "onebank" as const, label: "Wallet", icon: Wallet, badge: "" },
              { id: "appstore" as const, label: "Apps", icon: ShoppingBag, badge: "" },
              { id: "developer" as const, label: "Publish", icon: Plus, badge: "" }
            ]
          : [
              { id: "messenger" as const, label: "Chats", icon: MessageCircle, badge: unread > 0 ? String(unread) : "" },
              { id: "aweid" as const, label: "Profile", icon: UserCircle2, badge: "" }
            ]
        ).map(tile => {
          const Icon = tile.icon;
          return (
            <button
              key={tile.id}
              type="button"
              onClick={() => setActiveModule(tile.id)}
              className="group relative flex w-16 flex-col items-center gap-2"
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[#192434] text-[#ECF1F7] group-hover:scale-105 transition-transform">
                <Icon className="h-5 w-5" />
              </span>
              <span className="text-[11.5px] font-medium text-[#9EB0C3] group-hover:text-[#ECF1F7] truncate w-full text-center">
                {tile.label}
              </span>
              {tile.badge && (
                <span className="absolute right-1 top-0 rounded-full bg-[#4EC49F] px-1.5 py-0.5 font-mono text-[9px] font-bold text-[#081216]">
                  {tile.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Admin Official Built-in Apps */}
      {builtinApps.length > 0 && (
        <div className="w-full pt-4 space-y-2.5">
          <div className="px-1 text-xs font-medium text-[#8FA2B7]">Official Built-in Modules</div>
          <div className="grid gap-3 sm:grid-cols-3">
            {builtinApps.map(b => (
              <button
                key={b.id}
                type="button"
                onClick={() => {
                  if (/^https?:\/\//i.test(b.launchTarget)) {
                    void runProbe(b.launchTarget);
                  } else {
                    const clean = b.launchTarget.toLowerCase().replace(/^awe:\/\//, "");
                    const match = sites.find(s => s.domain.toLowerCase() === clean);
                    if (match) setActiveDomain(match.domain);
                    else {
                      setAddress(b.launchTarget);
                      setQuery(clean);
                    }
                  }
                }}
                className="flex items-start gap-3 rounded-xl border border-[#223042] bg-[#111924] p-3.5 text-left hover:border-[#4EC49F]/50 transition-colors"
              >
                <Globe className="mt-0.5 h-4 w-4 text-[#4EC49F] shrink-0" />
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold text-[#ECF1F7]">{b.name}</div>
                  <div className="truncate text-[11px] text-[#7E92A8]">{b.description || b.launchTarget}</div>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Published AWENET Sites Directory — quiet & clean */}
      {(filtered.length > 0 || query.trim()) && (
        <div className="w-full pt-4 space-y-3 border-t border-[#1B2838]">
          <div className="flex items-center justify-between px-1">
            <span className="text-xs font-medium text-[#8FA2B7]">
              {query.trim() ? `Matches for "${query.trim()}"` : "Published AWENET Sites"}
            </span>
            <button
              type="button"
              onClick={() => void handleRefresh()}
              disabled={loading}
              className="inline-flex items-center gap-1 text-xs text-[#7E92A8] hover:text-[#ECF1F7]"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>

          {filtered.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#243347] bg-[#111924] px-6 py-7 text-center text-xs text-[#7E92A8]">
              No matching AWENET sites found. Enter a web URL above or publish in Developer Dash.
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {filtered.map(site => (
                <button
                  key={site.domain}
                  type="button"
                  onClick={() => {
                    setActiveDomain(site.domain);
                    setAddress(site.domain);
                  }}
                  className="flex items-center gap-3.5 rounded-2xl border border-[#223042] bg-[#111924] p-4 text-left hover:border-[#DFC07A]/50 transition-colors"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#192434] font-display text-sm font-bold text-[#DFC07A]">
                    {site.title.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-[#ECF1F7]">{site.title}</span>
                    <span className="block truncate font-mono text-[11px] text-[#7E92A8]">
                      {site.domain}
                      {site.aweidAuthEnabled ? " · AWE-ID" : ""}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
