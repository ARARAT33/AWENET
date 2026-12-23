import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Activity,
  Ban,
  BookOpen,
  Briefcase,
  Check,
  Cloud,
  Code2,
  Copy,
  Cpu,
  CreditCard,
  Crown,
  Download,
  Eye,
  EyeOff,
  Fingerprint,
  FolderLock,
  Globe,
  Hammer,
  KeyRound,
  Lock,
  LogOut,
  Megaphone,
  Menu,
  MessageCircle,
  MessageSquareWarning,
  Moon,
  Network,
  Palette,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Store,
  Sun,
  UserCircle2,
  Users,
  Wallet,
  WifiOff,
  X
} from "lucide-react";
import { useAwenet } from "../context/AwenetContext";
import { shortId, triggerFileDownload } from "../core/crypto";
import { renderInterpolatedShellHtml } from "../core/customUiEngine";
import { SEASONAL_UI_PRESETS } from "../core/geoControlEngine";
import { OfflineIndicator, PWAInstallButton } from "./PWAInstallButton";
import { AtmosphereCanvas } from "./AtmosphereCanvas";
import { SurfaceModeSwitch } from "./SurfaceModeSwitch";
import { AwenetAnimatedLogo } from "./AwenetAnimatedLogo";
import { UiStudioModal } from "./UiStudioModal";
import type { ModuleId } from "../types/awenet";

export interface NavItem {
  id: ModuleId;
  label: string;
  group: "main" | "tools";
  icon: React.ComponentType<{ className?: string }>;
  summary: string;
}

export const EVERYDAY_NAV: NavItem[] = [
  { id: "browser", label: "Browser", group: "main", icon: Globe, summary: "Browse the web and AWENET sites" },
  { id: "messenger", label: "Messenger", group: "main", icon: MessageCircle, summary: "Private & group chats by UID" },
  { id: "works", label: "WORKS", group: "main", icon: Hammer, summary: "Paid tasks with escrow & rewards" },
  { id: "cloud", label: "Cloud", group: "main", icon: Cloud, summary: "Compute, DB, buckets & billing" },
  { id: "meshnet", label: "Mesh / IPFS", group: "main", icon: Network, summary: "Replicas, Data Centers & Centers" },
  { id: "marketplace", label: "Store", group: "main", icon: Store, summary: "Buy & sell with ONECOIN" },
  { id: "storage", label: "Files", group: "main", icon: FolderLock, summary: "Multi-server distributed files & vault" },
  { id: "onebank", label: "Wallet", group: "main", icon: Wallet, summary: "Balance & simple transfers" },
  { id: "payments", label: "Payments", group: "main", icon: CreditCard, summary: "Checkout, 1–5% fees & Merchant API" },
  { id: "appstore", label: "Apps", group: "main", icon: ShoppingBag, summary: "Discover & install apps" },
  { id: "knowledge", label: "Knowledge", group: "main", icon: BookOpen, summary: "Universal search & encyclopedia" },
  { id: "social", label: "Social", group: "main", icon: Users, summary: "Public forums, feed & creators" },
  { id: "compute", label: "Compute", group: "main", icon: Cpu, summary: "Verifiable compute jobs & escrow" },
  { id: "awework", label: "Office & Docs", group: "main", icon: Briefcase, summary: "Documents, slides, sheets & tasks" },
  { id: "security", label: "Security", group: "main", icon: ShieldCheck, summary: "PQC, Genesis, recovery & QR" },
  { id: "aweid", label: "Profile", group: "main", icon: UserCircle2, summary: "UID, .netskl, passcode & passkeys" }
];

export const ADVANCED_NAV: NavItem[] = [
  { id: "governance", label: "Admin Dash", group: "tools", icon: Shield, summary: "Founder Lock, Backups, ONEBANK & AI" },
  { id: "overview", label: "System", group: "tools", icon: Activity, summary: "Backend health & audit trail" },
  { id: "twonode", label: "Node Dash", group: "tools", icon: Cpu, summary: "Network resources & node hosting" },
  { id: "nodesmap", label: "NODESMAP", group: "tools", icon: Network, summary: "Registered topology map" },
  { id: "developer", label: "Developer Dash", group: "tools", icon: Code2, summary: "Publish sites, apps & teams" },
  { id: "protocol", label: "Protocol v1", group: "tools", icon: Globe, summary: "Open spec, SDKs & conformance" }
];

const MOBILE_TABS: ModuleId[] = ["browser", "messenger", "works", "cloud", "aweid"];

export function Shell({ children }: { children: React.ReactNode }) {
  const {
    activeModule,
    setActiveModule,
    advancedMode,
    setAdvancedMode,
    identity,
    adminStatus,
    founderBroadcasts,
    dismissBroadcast,
    authFactors,
    channels,
    appLocked,
    lockApp,
    unlockApp,
    unlockAppWithBiometric,
    biometricCaps,
    logout,
    networkOffline,
    offlineSession,
    pendingSyncCount,
    syncOfflineQueue,
    lockIntegrityError,
    retryNetwork,
    toast,
    balance,
    theme,
    toggleTheme,
    lastNetsklBackup,
    clearLastNetsklBackup,
    customUi,
    activeGeoPolicy,
    geoPreviewCode,
    setGeoPreviewCode,
    refreshGeoPolicy,
    appearance,
    activeAppIcon
  } = useAwenet();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [uiStudioOpen, setUiStudioOpen] = useState(false);
  const [jumpQuery, setJumpQuery] = useState("");
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [unlockPasscode, setUnlockPasscode] = useState("");
  const [showUnlockPass, setShowUnlockPass] = useState(false);
  const [unlockCapsLock, setUnlockCapsLock] = useState(false);
  const [unlockError, setUnlockError] = useState("");
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [swUpdateFn, setSwUpdateFn] = useState<(() => void) | null>(null);

  const totalUnread = channels.reduce((sum, c) => sum + (c.unreadCount || 0), 0);
  const canSeeAdminUi = Boolean(adminStatus?.isFounder && !networkOffline && !lockIntegrityError);
  const hiddenSet = customUi.enabled ? new Set(customUi.hiddenModules) : new Set<ModuleId>();
  const labelFor = (item: NavItem) =>
    customUi.enabled && customUi.customLabels[item.id] ? customUi.customLabels[item.id]! : item.label;

  const visibleEverydayNav = EVERYDAY_NAV.filter(item => !hiddenSet.has(item.id)).map(item => ({
    ...item,
    label: labelFor(item)
  }));
  const visibleAdvancedNav = ADVANCED_NAV.filter(item => !hiddenSet.has(item.id)).map(item => {
    const base =
      item.id === "governance" && !canSeeAdminUi
        ? { ...item, label: "Governance", summary: "Network economy, rules & proposals" }
        : item;
    return { ...base, label: customUi.enabled && customUi.customLabels[item.id] ? customUi.customLabels[item.id]! : base.label };
  });
  const showTools = advancedMode;
  const allVisibleNav = [...visibleEverydayNav, ...visibleAdvancedNav];
  const mobileTabs = MOBILE_TABS;

  useEffect(() => {
    const onSwUpdate = (ev: Event) => {
      const detail = (ev as CustomEvent<{ apply?: () => void }>).detail;
      if (detail?.apply) setSwUpdateFn(() => detail.apply!);
    };
    window.addEventListener("awenet:sw-update", onSwUpdate);
    return () => window.removeEventListener("awenet:sw-update", onSwUpdate);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen(v => !v);
        setJumpQuery("");
      } else if (e.key === "Escape") {
        setPaletteOpen(false);
        setDrawerOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const currentNav = allVisibleNav.find(n => n.id === activeModule) ?? EVERYDAY_NAV[0];
  const filteredJump = allVisibleNav.filter(
    n =>
      n.label.toLowerCase().includes(jumpQuery.toLowerCase()) ||
      n.summary.toLowerCase().includes(jumpQuery.toLowerCase())
  );

  const selectNav = (id: ModuleId) => {
    setActiveModule(id);
    setDrawerOpen(false);
    setPaletteOpen(false);
  };

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col bg-[#0D141D] px-3.5 py-5">
      <div className="mb-5 flex items-center justify-between px-2">
        <button
          type="button"
          onClick={() => selectNav("browser")}
          className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0"
        >
          <AwenetAnimatedLogo
            size="sm"
            showWordmark
            iconConfig={activeAppIcon}
            brandTitle={
              customUi.enabled && customUi.customBrandTitle
                ? customUi.customBrandTitle
                : appearance.brandTitle || "AWENET"
            }
            badgeText={appearance.badgeText || "NET"}
          />
        </button>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto pr-0.5">
        <nav className="space-y-0.5" aria-label="Main navigation">
          {visibleEverydayNav.map(item => {
            const Icon = item.icon;
            const active = activeModule === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectNav(item.id)}
                className={`flex w-full items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-[13.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? "bg-[#182433] text-[#F3F7FC]"
                    : "text-[#9EB0C3] hover:bg-[#131C28] hover:text-[#ECF1F7]"
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon className={`h-[17px] w-[17px] shrink-0 ${active ? "text-[#DFC07A]" : ""}`} />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === "messenger" && totalUnread > 0 && (
                  <span className="min-w-[20px] rounded-full bg-[#4EC49F] px-1.5 py-0.5 text-center font-mono text-[10px] font-bold text-[#081216]">
                    {totalUnread > 99 ? "99+" : totalUnread}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {showTools && (
          <div className="border-t border-[#1B2838] pt-3.5">
            <div className="mb-1.5 px-3 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#6B8098]">
              Dashboards &amp; Tools
            </div>
            <nav className="space-y-0.5" aria-label="Advanced tools">
              {visibleAdvancedNav.map(item => {
                const Icon = item.icon;
                const active = activeModule === item.id;
                const isAdminItem = item.id === "governance" && canSeeAdminUi;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => selectNav(item.id)}
                    className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? "bg-[#182433] text-[#DFC07A]"
                        : isAdminItem
                          ? "border border-[#DFC07A]/25 bg-[#131C28]/70 text-[#DFC07A] hover:bg-[#182433]"
                          : "text-[#8FA2B7] hover:bg-[#131C28] hover:text-[#ECF1F7]"
                    }`}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {isAdminItem && adminStatus?.founderLocked && (
                      <Lock className="h-3 w-3 shrink-0 text-[#4EC49F]" />
                    )}
                  </button>
                );
              })}
            </nav>
          </div>
        )}
      </div>

      <div className="mt-4 border-t border-[#1B2838] pt-3.5 px-1.5 space-y-2.5">
        <div className="px-1">
          <PWAInstallButton compact />
        </div>

        <button
          type="button"
          onClick={() => selectNav("aweid")}
          className="flex w-full items-center justify-between gap-2 rounded-xl px-2 py-2 text-left text-xs text-[#A7B7C8] hover:bg-[#131C28] transition-colors"
        >
          <span className="flex items-center gap-2.5 min-w-0">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#2B435F] to-[#1A2B3D] text-xs font-bold text-[#DFC07A]">
              {(identity?.alias || "U").slice(0, 1).toUpperCase()}
            </span>
            <span className="min-w-0">
              <span className="block truncate font-medium text-[#ECF1F7]">{identity?.alias || "User"}</span>
              <span className="block truncate font-mono text-[10px] text-[#7E92A8]">
                {identity ? shortId(identity.aweId, 7, 4) : "—"}
              </span>
            </span>
          </span>
          <span className="font-mono text-[11px] tabular-nums text-[#DFC07A] whitespace-nowrap shrink-0">
            {balance.toFixed(1)}
          </span>
        </button>

        <div className="flex items-center justify-between gap-2 px-2 text-[11px] text-[#7E92A8]">
          <button
            type="button"
            onClick={() => setAdvancedMode(!advancedMode)}
            className="inline-flex items-center gap-1 hover:text-[#DFC07A] transition-colors"
            title="Toggle Dashboards section"
          >
            <SlidersHorizontal className="h-3 w-3" />
            <span>{advancedMode ? "Hide" : "Tools"}</span>
          </button>
          <button
            type="button"
            onClick={lockApp}
            className="inline-flex items-center gap-1 hover:text-[#DFC07A] transition-colors"
            title={authFactors?.hasPasscode ? "Lock screen with passcode" : "Set passcode to enable Lock Screen"}
          >
            <Lock className="h-3 w-3" />
            <span>Lock</span>
          </button>
          <button
            type="button"
            onClick={() => void logout()}
            className="inline-flex items-center gap-1 hover:text-[#ECF1F7] transition-colors"
          >
            <LogOut className="h-3 w-3" />
            <span>Exit</span>
          </button>
        </div>
      </div>
    </div>
  );

  const isMessenger = activeModule === "messenger";
  const isCustomShell = customUi.enabled && customUi.layoutMode === "custom-code";
  const isTopDock = customUi.enabled && customUi.layoutMode === "top-dock";
  const isFocusMode = customUi.enabled && customUi.layoutMode === "focus";
  const hideSidebar = isCustomShell || isTopDock || isFocusMode;
  const geoEff = activeGeoPolicy?.effective;
  const globalSeasonalPreset =
    appearance.seasonalPreset && appearance.seasonalPreset !== "default"
      ? SEASONAL_UI_PRESETS.find(p => p.id === appearance.seasonalPreset)
      : undefined;
  const geoGreeting = geoEff?.uiTheme?.greeting || globalSeasonalPreset?.greeting || "";
  const geoBadge = geoEff?.privileges?.badgeLabel || "";

  const handleCustomShellClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = (e.target as HTMLElement)?.closest?.("[data-aw-nav]");
    if (!target) return;
    const mod = target.getAttribute("data-aw-nav") as ModuleId | null;
    if (mod) selectNav(mod);
  };

  return (
    <div className="aw-custom-ui-root relative flex min-h-screen w-full bg-[#0A0F16] text-[#ECF1F7]">
      <div className="aw-liquid-backdrop" aria-hidden="true">
        <div className="aw-liquid-orb aw-liquid-orb-1" />
        <div className="aw-liquid-orb aw-liquid-orb-2" />
        <div className="aw-liquid-orb aw-liquid-orb-3" />
      </div>
      <AtmosphereCanvas />
      {!hideSidebar && (
        <aside className="relative z-10 hidden w-[240px] shrink-0 border-r border-[#182433] lg:block sticky top-0 h-screen">
          {renderSidebarContent()}
        </aside>
      )}

      <AnimatePresence>
        {drawerOpen && (
          <div className="fixed inset-0 z-50 lg:hidden">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-black/70"
              onClick={() => setDrawerOpen(false)}
            />
            <motion.aside
              initial={{ x: -260 }}
              animate={{ x: 0 }}
              exit={{ x: -260 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="relative h-full w-[256px] border-r border-[#223042]"
            >
              <button
                type="button"
                aria-label="Close menu"
                onClick={() => setDrawerOpen(false)}
                className="absolute right-3 top-4 rounded-md p-2 text-[#A7B7C8] hover:bg-[#1A2636] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
              {renderSidebarContent()}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      <div className="relative z-10 flex min-w-0 flex-1 flex-col overflow-x-hidden">
        {isCustomShell ? (
          <div className="relative z-30">
            <div
              onClick={handleCustomShellClick}
              dangerouslySetInnerHTML={{
                __html: renderInterpolatedShellHtml(customUi.customShellHtml, {
                  brand: customUi.customBrandTitle || "AWENET",
                  alias: identity?.alias || "NETER",
                  uid: identity?.uid || shortId(identity?.aweId || "", 6, 4),
                  balance: balance.toFixed(1),
                  activeModule
                })
              }}
            />
            <div className="mx-4 mt-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setUiStudioOpen(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-[#DFC07A]/45 bg-[#111924] px-2.5 py-1 text-[11px] font-semibold text-[#DFC07A]"
              >
                <Code2 className="h-3 w-3" /> Edit My Custom UI
              </button>
            </div>
          </div>
        ) : (
          !isMessenger && (
            <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-[#182433] bg-[#0A0F16]/90 px-3 sm:px-4 backdrop-blur-md lg:px-7">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  aria-label="Open menu"
                  onClick={() => setDrawerOpen(true)}
                  className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[#223042] text-[#A7B7C8] hover:text-[#ECF1F7] shrink-0 ${hideSidebar ? "" : "lg:hidden"}`}
                >
                  <Menu className="h-4 w-4" />
                </button>
                <span className="font-display text-sm font-semibold text-[#F3F7FC] truncate">{currentNav.label}</span>
                {geoBadge && (
                  <span className="hidden md:inline-flex items-center gap-1 rounded-full border border-[#DFC07A]/40 bg-[#DFC07A]/12 px-2.5 py-0.5 text-[10.5px] font-semibold text-[#DFC07A]">
                    <Crown className="h-3 w-3" /> {geoBadge}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                {geoPreviewCode && (
                  <button
                    type="button"
                    onClick={() => {
                      setGeoPreviewCode(null);
                      void refreshGeoPolicy("");
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#4EC49F]/50 bg-[#4EC49F]/15 px-2 py-1 text-[11px] font-semibold text-[#4EC49F]"
                  >
                    <Eye className="h-3 w-3" /> Geo: {geoPreviewCode} ✕
                  </button>
                )}
                <SurfaceModeSwitch compact onOpenUiStudio={() => setUiStudioOpen(true)} />
                <button
                  type="button"
                  onClick={() => setUiStudioOpen(true)}
                  title="Customize my UI & code (local only)"
                  className="hidden sm:inline-flex items-center gap-1 rounded-lg border border-[#223042] bg-[#111924] px-2.5 py-1.5 text-xs font-medium text-[#9EB0C3] hover:border-[#DFC07A]/50 hover:text-[#DFC07A] whitespace-nowrap"
                >
                  <Palette className="h-3.5 w-3.5" />
                  <span>UI Studio</span>
                </button>
                <button
                  type="button"
                  onClick={() => selectNav("aweid")}
                  title="Submit complaint to Founder Admin"
                  className="hidden md:inline-flex items-center gap-1 rounded-lg border border-[#223042] bg-[#111924] px-2.5 py-1.5 text-xs font-medium text-[#9EB0C3] hover:border-[#DFC07A]/50 hover:text-[#DFC07A] whitespace-nowrap"
                >
                  <MessageSquareWarning className="h-3.5 w-3.5" />
                  <span>Complaint</span>
                </button>
                {canSeeAdminUi && (
                  <button
                    type="button"
                    onClick={() => selectNav("governance")}
                    aria-label="Open Admin Dash"
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#DFC07A]/40 bg-[#111924] px-2.5 sm:px-3 py-1.5 text-xs font-medium text-[#DFC07A] hover:bg-[#192434] transition-colors whitespace-nowrap"
                  >
                    <Shield className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Admin</span>
                  </button>
                )}
              <button
                type="button"
                onClick={lockApp}
                title="Lock screen"
                aria-label="Lock screen"
                className="hidden sm:inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#223042] bg-[#111924] text-[#8FA2B7] hover:text-[#DFC07A] transition-colors"
              >
                <Lock className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={toggleTheme}
                aria-label="Toggle theme"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#223042] bg-[#111924] text-[#8FA2B7] hover:text-[#DFC07A] transition-colors lg:hidden"
              >
                {theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPaletteOpen(true);
                  setJumpQuery("");
                }}
                className="hidden sm:flex items-center gap-2 rounded-full border border-[#223042] bg-[#111924] px-3.5 py-1.5 text-xs text-[#8FA2B7] hover:border-[#32455D] hover:text-[#ECF1F7] transition-colors whitespace-nowrap"
              >
                <Search className="h-3.5 w-3.5" />
                <span>Quick jump</span>
                <span className="ml-1 font-mono text-[10px] text-[#6B8098]">⌘K</span>
              </button>
              <div className="hidden sm:block lg:hidden">
                <PWAInstallButton compact />
              </div>
            </div>
          </header>
          )
        )}

        {/* Top-Dock Custom Layout Bar */}
        {isTopDock && !isMessenger && (
          <div className="flex items-center gap-1.5 overflow-x-auto border-b border-[#182433] bg-[#0D141D]/85 px-4 py-2">
            {allVisibleNav.map(item => {
              const Icon = item.icon;
              const active = activeModule === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectNav(item.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                    active ? "bg-[#192434] text-[#DFC07A]" : "text-[#9EB0C3] hover:text-[#ECF1F7]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Personal Local Banner (only visible to this user) */}
        {customUi.enabled && customUi.customBannerText && !isMessenger && (
          <div className="mx-4 mt-3 flex items-center gap-2 rounded-xl border border-[#4EC49F]/40 bg-[#111924] px-4 py-2 text-xs text-[#4EC49F] lg:mx-8">
            <Sparkles className="h-3.5 w-3.5 shrink-0" />
            <span>{customUi.customBannerText}</span>
          </div>
        )}

        {/* Regional Seasonal / Holiday / VIP Ribbon set by Admin Geo-Map */}
        {(geoGreeting || (geoEff && geoEff.privileges.feeDiscountPct > 0)) && !isMessenger && (
          <div className="aw-geo-ribbon mx-4 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#DFC07A]/35 bg-[#111924] px-4 py-2 text-xs text-[#ECF1F7] lg:mx-8">
            <div className="flex items-center gap-2">
              <Sparkles className="h-3.5 w-3.5 text-[#DFC07A] shrink-0" />
              <span>{geoGreeting || `Regional Policy Active: ${activeGeoPolicy?.countryCode}`}</span>
            </div>
            {geoEff && (geoEff.privileges.feeDiscountPct > 0 || geoEff.privileges.rewardMultiplier > 1) && (
              <span className="font-mono text-[11px] font-semibold text-[#4EC49F]">
                {geoEff.privileges.feeDiscountPct > 0 ? `${geoEff.privileges.feeDiscountPct}% Fee Discount` : ""}
                {geoEff.privileges.feeDiscountPct > 0 && geoEff.privileges.rewardMultiplier > 1 ? " · " : ""}
                {geoEff.privileges.rewardMultiplier > 1 ? `${geoEff.privileges.rewardMultiplier.toFixed(1)}x Rewards` : ""}
              </span>
            )}
          </div>
        )}

        {/* Regional Firewall Block Banner */}
        {geoEff?.accessMode === "block_requests" && !isMessenger && (
          <div className="mx-4 mt-3 flex items-center gap-2 rounded-xl border border-rose-500/45 bg-rose-500/12 px-4 py-2.5 text-xs text-rose-200 lg:mx-8">
            <Ban className="h-4 w-4 shrink-0 text-rose-400" />
            <span>
              <strong>Region Blocked ({activeGeoPolicy?.matchedPolicyCode}):</strong>{" "}
              {geoEff.restrictions.blockedNotice}
              {canSeeAdminUi ? " (Founder Admin bypass active)" : ""}
            </span>
          </div>
        )}

        {/* Non-destructive Safe PWA Update Banner */}
        {swUpdateFn && (
          <div className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#4EC49F]/40 bg-[#111924] px-4 py-2.5 text-xs lg:mx-8">
            <div className="flex items-center gap-2 text-[#ECF1F7]">
              <RefreshCw className="h-4 w-4 text-[#4EC49F] shrink-0" />
              <span>A new AWENET version is ready. All database records, keys, and settings stay preserved.</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSwUpdateFn(null)}
                className="rounded-lg px-2.5 py-1 text-[#8FA2B7] hover:text-[#ECF1F7]"
              >
                Later
              </button>
              <button
                type="button"
                onClick={() => swUpdateFn()}
                className="rounded-lg bg-[#4EC49F] px-3 py-1 font-semibold text-[#081216]"
              >
                Update Safely
              </button>
            </div>
          </div>
        )}

        {/* Non-blocking Local-First Mode Banner (app continues normally without servers/nodes; Admin stays locked) */}
        {(networkOffline || offlineSession) && (
          <div className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#DFC07A]/35 bg-[#111924] px-4 py-2 text-xs lg:mx-8">
            <div className="flex items-center gap-2 text-[#ECF1F7]">
              <WifiOff className="h-3.5 w-3.5 text-[#DFC07A] shrink-0" />
              <span>
                <strong>AWENET NET · Zero-Server Mode:</strong> Your NETER profile &amp; data stay intact and immutable offline. Admin is locked.
                {pendingSyncCount > 0 ? ` · ${pendingSyncCount} pending sync` : ""}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void retryNetwork()}
              className="inline-flex items-center gap-1 rounded-lg border border-[#2A3A4F] bg-[#0D141D] px-2.5 py-1 text-[11px] font-medium text-[#DFC07A] hover:border-[#DFC07A]/60"
            >
              <RefreshCw className="h-3 w-3" />
              Reconnect
            </button>
          </div>
        )}

        {/* Non-blocking Sync Ready Banner when back online with queued edits */}
        {!networkOffline && pendingSyncCount > 0 && (
          <div className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#4EC49F]/40 bg-[#111924] px-4 py-2 text-xs lg:mx-8">
            <span className="text-[#ECF1F7]">
              {pendingSyncCount} offline change{pendingSyncCount === 1 ? "" : "s"} ready to sync with the network.
            </span>
            <button
              type="button"
              onClick={() => void syncOfflineQueue()}
              className="rounded-lg bg-[#4EC49F] px-3 py-1 text-[11px] font-semibold text-[#081216]"
            >
              Sync Now
            </button>
          </div>
        )}

        {/* Non-blocking Founder Lock Integrity Alert (users keep normal access; Admin is strictly untouchable) */}
        {!networkOffline && lockIntegrityError && (
          <div className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#DFC07A]/55 bg-[#111924] px-4 py-2.5 text-xs lg:mx-8">
            <div className="flex items-center gap-2 text-[#DFC07A]">
              <Shield className="h-4 w-4 shrink-0" />
              <span>
                <strong>Admin Sealed &amp; Frozen:</strong> This device previously verified a locked Founder Admin, but the current server has no lock. Your data works normally; Admin claiming is blocked.
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveModule("governance")}
                className="inline-flex items-center gap-1 rounded-lg border border-[#DFC07A]/55 bg-[#0D141D] px-2.5 py-1 text-[11px] font-semibold text-[#DFC07A] hover:bg-[#182231]"
              >
                Recover / Reset Seal
              </button>
              <button
                type="button"
                onClick={() => void retryNetwork()}
                className="inline-flex items-center gap-1 rounded-lg bg-[#DFC07A] px-2.5 py-1 text-[11px] font-semibold text-[#0B1017]"
              >
                <RefreshCw className="h-3 w-3" />
                Re-verify
              </button>
            </div>
          </div>
        )}

        {founderBroadcasts.length > 0 && !isMessenger && (
          <div className="mx-4 mt-3 space-y-2 lg:mx-8">
            {founderBroadcasts.slice(0, 2).map(b => (
              <div
                key={b.id}
                role="status"
                className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs ${
                  b.severity === "critical"
                    ? "border-rose-500/45 bg-rose-500/10 text-rose-200"
                    : b.severity === "warning"
                      ? "border-amber-500/45 bg-amber-500/10 text-amber-200"
                      : "border-[#DFC07A]/40 bg-[#111924] text-[#ECF1F7]"
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <Megaphone className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#DFC07A]" />
                  <div className="min-w-0">
                    <span className="font-semibold">{b.title}:</span>{" "}
                    <span className="opacity-90">{b.message}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => dismissBroadcast(b.id)}
                  aria-label="Dismiss broadcast"
                  className="shrink-0 opacity-70 hover:opacity-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        <main
          className={
            isMessenger
              ? "flex-1 w-full min-h-screen pb-16 lg:pb-0"
              : "mx-auto w-full max-w-[1200px] flex-1 px-4 py-6 pb-20 lg:px-8 lg:py-8 lg:pb-8"
          }
        >
          <AnimatePresence mode="wait">
            <motion.div
              key={activeModule}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.14 }}
              className={isMessenger ? "h-full" : ""}
            >
              {children}
            </motion.div>
          </AnimatePresence>
        </main>

        <nav
          aria-label="Mobile navigation"
          className="fixed bottom-0 left-0 right-0 z-40 flex h-[62px] items-center justify-around border-t border-[#182433] bg-[#0D141D]/95 px-2 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden"
        >
          {mobileTabs.map(id => {
            const item = EVERYDAY_NAV.find(n => n.id === id)!;
            const Icon = item.icon;
            const active = activeModule === id;
            const shortLabel = id === "messenger" ? "Chat" : item.label;
            return (
              <button
                key={id}
                type="button"
                onClick={() => selectNav(id)}
                className={`relative flex min-w-[56px] flex-col items-center gap-0.5 rounded-2xl px-2 py-1.5 text-[10.5px] font-medium transition-colors ${
                  active ? "bg-[#182433] text-[#DFC07A]" : "text-[#7E92A8]"
                }`}
              >
                <Icon className="h-[19px] w-[19px]" />
                <span className="truncate">{shortLabel}</span>
                {id === "messenger" && totalUnread > 0 && (
                  <span className="absolute right-2 top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#4EC49F] px-1 text-[9px] font-bold text-[#081216]">
                    {totalUnread > 9 ? "9+" : totalUnread}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* One-time mandatory .netskl recovery secret modal */}
      <AnimatePresence>
        {lastNetsklBackup && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="w-full max-w-md rounded-2xl border border-[#DFC07A]/40 bg-[#111924] p-6 space-y-4"
              role="dialog"
              aria-modal="true"
            >
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#DFC07A]/15 text-[#DFC07A]">
                  <KeyRound className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="font-display text-base font-bold text-[#F5F8FC]">Save Your .netskl Secret</h2>
                  <p className="mt-1 text-xs leading-relaxed text-[#9EB0C3]">
                    Your encrypted keyfile <span className="font-mono text-[#ECF1F7]">{lastNetsklBackup.filename}</span> has been downloaded. Store this secret safely — you need both the file and secret to sign in on new devices.
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 rounded-xl border border-[#2B3C52] bg-[#0A0F16] p-3">
                <code className="break-all font-mono text-xs text-[#DFC07A]">{lastNetsklBackup.secret}</code>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(lastNetsklBackup.secret);
                    setCopiedSecret(true);
                    setTimeout(() => setCopiedSecret(false), 2000);
                  }}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#2B3C52] text-[#A7B7C8] hover:text-[#DFC07A]"
                  title="Copy secret"
                >
                  {copiedSecret ? <Check className="h-3.5 w-3.5 text-[#4EC49F]" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
              </div>

              <div className="flex flex-col gap-2 sm:flex-row">
                <button
                  type="button"
                  onClick={() => triggerFileDownload(lastNetsklBackup.content, lastNetsklBackup.filename, "application/octet-stream")}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-[#2B3C52] bg-[#0D141D] py-2.5 text-xs font-semibold text-[#ECF1F7] hover:border-[#DFC07A]/60"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download .netskl Again
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCopiedSecret(false);
                    clearLastNetsklBackup();
                  }}
                  className="flex-1 rounded-xl bg-[#DFC07A] py-2.5 text-xs font-semibold text-[#111821] hover:bg-[#EBD296]"
                >
                  I Saved File &amp; Secret
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {paletteOpen && (
          <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 px-4 pt-24" onClick={() => setPaletteOpen(false)}>
            <motion.div
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.98 }}
              transition={{ duration: 0.14 }}
              className="w-full max-w-md rounded-2xl border border-[#2B3C52] bg-[#111924] p-3"
              onClick={e => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
            >
              <div className="flex items-center gap-2.5 border-b border-[#223042] px-2 pb-2.5">
                <Search className="h-4 w-4 text-[#8FA2B7]" />
                <input
                  autoFocus
                  value={jumpQuery}
                  onChange={e => setJumpQuery(e.target.value)}
                  placeholder="Jump to…"
                  className="w-full bg-transparent text-sm text-[#ECF1F7] placeholder:text-[#6B8098] focus:outline-none"
                />
              </div>
              <div className="mt-2 max-h-72 overflow-y-auto space-y-0.5">
                {filteredJump.map(item => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => selectNav(item.id)}
                      className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-[#192434] transition-colors"
                    >
                      <Icon className="h-4 w-4 text-[#DFC07A] shrink-0" />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium text-[#ECF1F7]">{item.label}</span>
                        <span className="block text-xs text-[#8FA2B7] truncate">{item.summary}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <OfflineIndicator />

      {/* Passcode Lock Screen Overlay (keeps session & unsaved data intact) */}
      <AnimatePresence>
        {appLocked && (
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-[#0A0F16]/95 backdrop-blur-md p-4">
            <motion.form
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              onSubmit={async e => {
                e.preventDefault();
                setUnlockError("");
                setUnlockBusy(true);
                try {
                  await unlockApp(unlockPasscode);
                  setUnlockPasscode("");
                } catch (err) {
                  setUnlockError(err instanceof Error ? err.message : "Incorrect passcode.");
                } finally {
                  setUnlockBusy(false);
                }
              }}
              className="w-full max-w-sm rounded-2xl border border-[#2B3C52] bg-[#111924] p-7 text-center space-y-4"
            >
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#DFC07A]/15 text-[#DFC07A]">
                <Lock className="h-6 w-6" />
              </div>
              <div>
                <h2 className="font-display text-lg font-bold text-[#F3F7FC]">Screen Locked</h2>
                <p className="mt-1 text-xs text-[#8FA2B7]">
                  {identity?.alias || "Operator"} ·{" "}
                  {networkOffline || offlineSession
                    ? "local sovereign unlock (no server needed)."
                    : "enter passcode or use Fingerprint to resume."}
                </p>
              </div>
              <div className="space-y-1.5 text-left">
                <div className="relative">
                  <input
                    type={showUnlockPass ? "text" : "password"}
                    autoFocus
                    value={unlockPasscode}
                    onChange={e => setUnlockPasscode(e.target.value)}
                    onKeyUp={e => setUnlockCapsLock(e.getModifierState?.("CapsLock") ?? false)}
                    onKeyDown={e => setUnlockCapsLock(e.getModifierState?.("CapsLock") ?? false)}
                    placeholder="Enter passcode"
                    className="w-full rounded-xl border border-[#2A3A4F] bg-[#0A0F16] px-4 py-2.5 pr-10 text-center text-sm text-[#ECF1F7] focus:border-[#DFC07A] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowUnlockPass(v => !v)}
                    aria-label={showUnlockPass ? "Hide passcode" : "Show passcode"}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#7E92A8] hover:text-[#ECF1F7]"
                  >
                    {showUnlockPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                {unlockCapsLock && (
                  <p className="text-center text-[10px] font-medium text-amber-300">Caps Lock is ON</p>
                )}
              </div>
              {unlockError && <p className="text-xs text-rose-400">{unlockError}</p>}
              <button
                type="submit"
                disabled={unlockBusy}
                className="w-full rounded-xl bg-[#DFC07A] py-2.5 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296] disabled:opacity-50"
              >
                {unlockBusy ? "Verifying…" : "Unlock with Passcode"}
              </button>
              {biometricCaps.webauthnSupported && (authFactors?.passkeys?.length || 0) > 0 && (
                <button
                  type="button"
                  disabled={unlockBusy}
                  onClick={async () => {
                    setUnlockError("");
                    setUnlockBusy(true);
                    try {
                      await unlockAppWithBiometric();
                      setUnlockPasscode("");
                    } catch (err) {
                      setUnlockError(err instanceof Error ? err.message : "Fingerprint verification failed.");
                    } finally {
                      setUnlockBusy(false);
                    }
                  }}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#4EC49F]/50 bg-[#10201C] py-2.5 text-xs font-semibold text-[#6EE7B7] hover:bg-[#143029] disabled:opacity-50"
                >
                  <Fingerprint className="h-4 w-4" />
                  Unlock with Fingerprint / Passkey
                </button>
              )}
              <button
                type="button"
                onClick={() => void logout()}
                className="text-[11px] text-[#7E92A8] hover:text-[#ECF1F7]"
              >
                Sign out completely instead
              </button>
            </motion.form>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
            transition={{ duration: 0.16 }}
            role="status"
            className="fixed bottom-20 right-4 z-50 rounded-xl border border-[#2B3C52] bg-[#14202F] px-4 py-2.5 text-xs font-medium text-[#ECF1F7] shadow-lg lg:bottom-5 lg:right-5"
          >
            {toast}
          </motion.div>
        )}
      </AnimatePresence>

      <UiStudioModal open={uiStudioOpen} onClose={() => setUiStudioOpen(false)} />
    </div>
  );
}
