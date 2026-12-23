import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  Award,
  BookOpen,
  Bot,
  Check,
  Cloud,
  Coins,
  Database,
  Download,
  FileDown,
  GitBranch,
  Globe,
  HardDrive,
  Layers,
  Lock,
  Megaphone,
  MessageSquare,
  Palette,
  RefreshCw,
  Send,
  Server,
  Shield,
  ShieldCheck,
  Store,
  Trash2,
  UserCheck,
  Users,
  Vote,
  X
} from "lucide-react";
import { useAwenet, type ServerProposal } from "../../context/AwenetContext";
import { apiRequest, getSessionToken } from "../../core/api";
import { shortId } from "../../core/crypto";
import { AdminFounderChatbot } from "../admin/AdminFounderChatbot";
import { AdminNetworkFabricPanel } from "../admin/AdminNetworkFabricPanel";
import { AdminApiPulsePanel } from "../admin/AdminApiPulsePanel";
import { SurfaceModeSwitch } from "../SurfaceModeSwitch";
import { AdminImmutableAnchorCard } from "../admin/AdminImmutableAnchorCard";
import { AdminUserInspector } from "../admin/AdminUserInspector";
import { AdminComplaintsPanel } from "../admin/AdminComplaintsPanel";
import { AdminGeoControlPanel } from "../admin/AdminGeoControlPanel";
import type { CommandCenterPayload } from "../admin/AdminTypes";
import { BOOTSTRAP_ADMIN_EMAIL, signInAdminWithGoogle } from "../../core/firebaseAdminAnchor";

interface BountySubmission {
  id: string;
  submitterId: string;
  submitterAlias: string;
  proofText: string;
  status: string;
  createdAt: number;
}

interface BountyItem {
  id: string;
  title: string;
  description: string;
  category: string;
  reward: number;
  maxWinners: number;
  winnersCount: number;
  status: string;
  createdAt: number;
  submissions: BountySubmission[];
}

interface ExchangeRate {
  symbol: string;
  label: string;
  kind: string;
  ratePerOnecoin: number;
  updatedAt: number;
}

interface EconomyOverview {
  circulatingSupply: number;
  onebankFeeRevenue: number;
  feePercent: number;
  totalTransactions: number;
  totalVolume: number;
  marketplaceOrders: number;
  rates: ExchangeRate[];
}

interface NetworkRule {
  id: string;
  title: string;
  body: string;
  category: string;
  updatedAt: number;
}

interface StaffEntry {
  aweId: string;
  alias: string;
  title: string;
  permissions: string[];
  appointedAt: number;
}

interface BackupItem {
  name: string;
  sizeBytes: number;
  createdAt: number;
}

interface PersistenceInfo {
  schemaVersion: number;
  dbEngine: string;
  integrityOk: boolean;
  backupCount: number;
  latestBackupAt: number | null;
  founderLocked: boolean;
  zeroLossMigrations: boolean;
}

type FounderTab = "overview" | "users" | "treasury" | "network" | "fabric" | "pulse" | "geomap" | "complaints" | "moderation" | "broadcasts" | "security" | "ai";
type CommunityTab = "bounties" | "economy" | "rules" | "proposals" | "nodes" | "backups";

export function GovernanceModule() {
  const {
    adminStatus,
    adminOverview,
    lockIntegrityError,
    clearDeviceFounderSeal,
    networkOffline,
    offlineSession,
    claimOrUnlockFounder,
    lockFounderForever,
    updateProtocolConfig,
    moderateUser,
    moderateApp,
    protocolConfig,
    proposals,
    createProposal,
    voteProposal,
    nodes,
    refreshNodes,
    refreshBroadcasts,
    directory,
    appearance,
    builtinApps,
    refreshAppearance,
    refreshAuthFactors,
    auditLogs,
    refreshAll,
    notify
  } = useAwenet();

  const adminLockedByEnv = networkOffline || offlineSession || lockIntegrityError;
  const isFounder = Boolean(adminStatus?.isFounder) && !adminLockedByEnv;
  const canBounties = isFounder;
  const canNodes = isFounder;
  const canRules = isFounder;

  const [founderTab, setFounderTab] = useState<FounderTab>("overview");
  const [communityTab, setCommunityTab] = useState<CommunityTab>("bounties");
  const [adminLang, setAdminLang] = useState<"en" | "hy">("en");
  const isHy = adminLang === "hy";

  const [commandCenter, setCommandCenter] = useState<CommandCenterPayload | null>(null);
  const [refreshingCC, setRefreshingCC] = useState(false);

  const [passcode, setPasscode] = useState("");
  const [unlocking, setUnlocking] = useState(false);
  const [recoveringSeal, setRecoveringSeal] = useState(false);
  const [confirmFreshReset, setConfirmFreshReset] = useState(false);

  const [bounties, setBounties] = useState<BountyItem[]>([]);
  const [economy, setEconomy] = useState<EconomyOverview | null>(null);
  const [rateDraft, setRateDraft] = useState<Record<string, string>>({});
  const [feeDraft, setFeeDraft] = useState("1.5");
  const [rules, setRules] = useState<NetworkRule[]>([]);

  // Proposals & Bounties forms
  const [propTitle, setPropTitle] = useState("");
  const [propSummary, setPropSummary] = useState("");
  const [propCat, setPropCat] = useState<ServerProposal["category"]>("Protocol");

  const [bntTitle, setBntTitle] = useState("");
  const [bntDesc, setBntDesc] = useState("");
  const [bntReward, setBntReward] = useState("5");
  const [bntMaxWinners, setBntMaxWinners] = useState("1");
  const [proofDraft, setProofDraft] = useState<Record<string, string>>({});

  // Treasury Grant form
  const [grantRecipient, setGrantRecipient] = useState("");
  const [grantAmount, setGrantAmount] = useState("5");
  const [grantMemo, setGrantMemo] = useState("");
  const [grantBusy, setGrantBusy] = useState(false);

  // Rules & Broadcasts & Appearance forms
  const [ruleTitle, setRuleTitle] = useState("");
  const [ruleBody, setRuleBody] = useState("");
  const [ruleCat, setRuleCat] = useState("General");

  const [brdTitle, setBrdTitle] = useState("");
  const [brdMessage, setBrdMessage] = useState("");
  const [brdSeverity, setBrdSeverity] = useState<"info" | "warning" | "critical">("info");
  const [brdPin, setBrdPin] = useState(true);
  const [brdBusy, setBrdBusy] = useState(false);

  const [themeDraft, setThemeDraft] = useState<"dark" | "light">(appearance.defaultTheme);
  const [taglineDraft, setTaglineDraft] = useState(appearance.tagline);
  const [announceDraft, setAnnounceDraft] = useState(appearance.announcement);
  const [biName, setBiName] = useState("");
  const [biDesc, setBiDesc] = useState("");
  const [biTarget, setBiTarget] = useState("");

  // Audit Filter & Backups
  const [auditFilter, setAuditFilter] = useState("");
  const [persistence, setPersistence] = useState<PersistenceInfo | null>(null);
  const [backups, setBackups] = useState<BackupItem[]>([]);
  const [backupBusy, setBackupBusy] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const [b, e, r] = await Promise.all([
        apiRequest<{ bounties: BountyItem[] }>("GET", "/api/bounties"),
        apiRequest<EconomyOverview>("GET", "/api/economy/overview"),
        apiRequest<{ rules: NetworkRule[] }>("GET", "/api/rules")
      ]);
      setBounties(b.bounties);
      setEconomy(e);
      setFeeDraft(String(e.feePercent));
      const nextDraft: Record<string, string> = {};
      for (const rate of e.rates) nextDraft[rate.symbol] = String(rate.ratePerOnecoin);
      setRateDraft(nextDraft);
      setRules(r.rules);
    } catch {
      // ignore
    }
  }, []);

  const loadCommandCenter = useCallback(async () => {
    if (!isFounder) return;
    setRefreshingCC(true);
    try {
      const cc = await apiRequest<CommandCenterPayload>("GET", "/api/admin/command-center");
      setCommandCenter(cc);
    } catch {
      // ignore
    } finally {
      setRefreshingCC(false);
    }
  }, [isFounder]);

  const loadBackups = useCallback(async () => {
    try {
      const p = await apiRequest<PersistenceInfo>("GET", "/api/system/persistence");
      setPersistence(p);
    } catch {
      // ignore
    }
    if (!isFounder) return;
    try {
      const b = await apiRequest<{ backups: BackupItem[] }>("GET", "/api/admin/backups");
      setBackups(b.backups || []);
    } catch {
      // ignore
    }
  }, [isFounder]);

  const refreshFounderAll = useCallback(async () => {
    await Promise.all([loadData(), loadCommandCenter(), loadBackups(), refreshAll()]);
  }, [loadBackups, loadCommandCenter, loadData, refreshAll]);

  useEffect(() => {
    void loadData();
    void loadBackups();
    void loadCommandCenter();
  }, [loadBackups, loadCommandCenter, loadData]);

  useEffect(() => {
    setThemeDraft(appearance.defaultTheme);
    setTaglineDraft(appearance.tagline);
    setAnnounceDraft(appearance.announcement);
  }, [appearance]);

  const filteredAuditLogs = useMemo(() => {
    const q = auditFilter.trim().toLowerCase();
    if (!q) return auditLogs;
    return auditLogs.filter(
      l =>
        l.action.toLowerCase().includes(q) ||
        l.targetType.toLowerCase().includes(q) ||
        l.targetId.toLowerCase().includes(q) ||
        l.actorId.toLowerCase().includes(q)
    );
  }, [auditFilter, auditLogs]);

  const handleFounderAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passcode.trim().length < 6) return notify("Enter a valid Founder passcode (min 6 chars).");
    setUnlocking(true);
    try {
      await claimOrUnlockFounder(passcode.trim());
      setPasscode("");
      await Promise.all([loadData(), loadBackups(), loadCommandCenter(), refreshAuthFactors()]);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Founder authorization rejected.");
    } finally {
      setUnlocking(false);
    }
  };

  const handleCreateBounty = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest("POST", "/api/admin/bounties", {
        title: bntTitle.trim(),
        description: bntDesc.trim(),
        category: "Ecosystem",
        reward: Math.max(0.1, Number(bntReward) || 1),
        maxWinners: Math.max(1, Math.floor(Number(bntMaxWinners) || 1))
      });
      setBntTitle("");
      setBntDesc("");
      await Promise.all([loadData(), loadCommandCenter()]);
      notify("Bounty published.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to publish bounty.");
    }
  };

  const handleToggleBountyStatus = async (bountyId: string, nextStatus: "open" | "closed") => {
    try {
      await apiRequest("PATCH", `/api/admin/bounties/${encodeURIComponent(bountyId)}`, { status: nextStatus });
      await Promise.all([loadData(), loadCommandCenter()]);
      notify(`Bounty ${nextStatus}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to update bounty.");
    }
  };

  const handleSubmitBountyProof = async (bountyId: string) => {
    const text = (proofDraft[bountyId] || "").trim();
    if (text.length < 3) return notify("Describe your completed work.");
    try {
      await apiRequest("POST", `/api/bounties/${encodeURIComponent(bountyId)}/submit`, { proofText: text });
      setProofDraft(p => ({ ...p, [bountyId]: "" }));
      await loadData();
      notify("Submission sent for review.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Submission failed.");
    }
  };

  const handleReviewSubmission = async (subId: string, decision: "approved" | "rejected") => {
    try {
      await apiRequest("POST", `/api/admin/bounties/submissions/${encodeURIComponent(subId)}/review`, { decision });
      await Promise.all([loadData(), loadCommandCenter()]);
      notify(decision === "approved" ? "Approved & ONECOIN paid from treasury." : "Submission rejected.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Review failed.");
    }
  };

  const handleSaveRates = async () => {
    try {
      const rates = Object.entries(rateDraft).map(([symbol, val]) => ({
        symbol,
        ratePerOnecoin: Math.max(0, Number(val) || 0)
      }));
      await apiRequest("PUT", "/api/admin/rates", { rates });
      await updateProtocolConfig({ marketplaceFeePercent: Math.max(0, Math.min(10, Number(feeDraft) || 0)) });
      await Promise.all([loadData(), loadCommandCenter()]);
      notify("ONEBANK reference rates & fee % saved.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to update rates.");
    }
  };

  const handleTreasuryGrant = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(grantAmount);
    if (!grantRecipient.trim() || !grantMemo.trim() || !(amt > 0)) {
      return notify("Recipient, positive ONE amount, and memo are required.");
    }
    setGrantBusy(true);
    try {
      const res = await apiRequest<{ recipientAlias: string; amount: number }>("POST", "/api/admin/treasury/grant", {
        toAweId: grantRecipient.trim(),
        amount: amt,
        memo: grantMemo.trim()
      });
      setGrantRecipient("");
      setGrantMemo("");
      await Promise.all([loadData(), loadCommandCenter(), refreshAll()]);
      notify(`Dispatched ${res.amount} ONE treasury grant to ${res.recipientAlias}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Treasury grant failed.");
    } finally {
      setGrantBusy(false);
    }
  };

  const handleModerateNode = async (nodeId: string, patch: { tier?: string; status?: "online" | "offline" }) => {
    try {
      await apiRequest("PATCH", `/api/admin/nodes/${encodeURIComponent(nodeId)}`, patch);
      await Promise.all([refreshNodes(), loadCommandCenter()]);
      notify(`Updated node ${nodeId}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Node moderation failed.");
    }
  };

  const handleRemoveNode = async (nodeId: string) => {
    try {
      await apiRequest("DELETE", `/api/admin/nodes/${encodeURIComponent(nodeId)}`);
      await Promise.all([refreshNodes(), loadCommandCenter()]);
      notify(`Removed node ${nodeId}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not remove node.");
    }
  };

  const handleSendBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!brdTitle.trim() || !brdMessage.trim()) return;
    setBrdBusy(true);
    try {
      await apiRequest("POST", "/api/admin/broadcasts", {
        title: brdTitle.trim(),
        message: brdMessage.trim(),
        severity: brdSeverity,
        pinBanner: brdPin
      });
      setBrdTitle("");
      setBrdMessage("");
      await Promise.all([loadCommandCenter(), refreshBroadcasts(), refreshAppearance()]);
      notify("Global Founder broadcast dispatched.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to send broadcast.");
    } finally {
      setBrdBusy(false);
    }
  };

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest("POST", "/api/admin/rules", { title: ruleTitle.trim(), body: ruleBody.trim(), category: ruleCat });
      setRuleTitle("");
      setRuleBody("");
      await loadData();
      notify("Network rule published.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to publish rule.");
    }
  };

  const handleDeleteRule = async (id: string) => {
    try {
      await apiRequest("DELETE", `/api/admin/rules/${encodeURIComponent(id)}`);
      await loadData();
      notify("Rule removed.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to delete rule.");
    }
  };

  const handleSaveAppearance = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest("PUT", "/api/admin/appearance", {
        defaultTheme: themeDraft,
        tagline: taglineDraft.trim(),
        announcement: announceDraft.trim()
      });
      await refreshAppearance();
      notify("Global appearance updated.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Appearance update failed.");
    }
  };

  const handleAddBuiltinApp = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest("POST", "/api/admin/builtin-apps", {
        name: biName.trim(),
        description: biDesc.trim(),
        launchTarget: biTarget.trim(),
        category: "Official"
      });
      setBiName("");
      setBiDesc("");
      setBiTarget("");
      await refreshAppearance();
      notify("Built-in official module added.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to add module.");
    }
  };

  const handleDeleteBuiltinApp = async (id: string) => {
    try {
      await apiRequest("DELETE", `/api/admin/builtin-apps/${encodeURIComponent(id)}`);
      await refreshAppearance();
      notify("Built-in module removed.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to remove module.");
    }
  };

  // Delegated staff disabled under Exclusive Single-Admin policy.

  const handleCreateProposal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!propTitle.trim() || !propSummary.trim()) return;
    try {
      await createProposal(propTitle.trim(), propSummary.trim(), propCat);
      setPropTitle("");
      setPropSummary("");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not create proposal.");
    }
  };

  const downloadAuditExport = async () => {
    try {
      const token = getSessionToken();
      const res = await fetch("/api/admin/audit/export", {
        headers: token ? { authorization: `Bearer ${token}` } : undefined
      });
      if (!res.ok) throw new Error("Export failed.");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `awenet-audit-${Date.now()}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notify("Audit JSON exported.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Export failed.");
    }
  };

  const founderTabs: Array<{ id: FounderTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: "overview", label: isHy ? "Կառավարման վահանակ" : "Command Overview", icon: Activity },
    { id: "users", label: isHy ? "Օգտատերեր և սեսիաներ" : "Users & Sessions", icon: Users },
    { id: "treasury", label: isHy ? "ONEBANK և Bounty" : "ONEBANK & Bounties", icon: Coins },
    { id: "network", label: isHy ? "Հանգույցներ, Cloud, Կայքեր" : "Nodes, Cloud & Sites", icon: Server },
    { id: "fabric", label: isHy ? "Ցանցային ֆաբրիկ և Backend" : "Network Fabric", icon: Layers },
    { id: "pulse", label: isHy ? "API իմպուլս և Գրաֆ" : "API Pulse & Graph", icon: GitBranch },
    { id: "geomap", label: isHy ? "Քարտեզ, Ազգային Քաղաքականություն և UI" : "Regional Geo Map & UI", icon: Globe },
    { id: "complaints", label: isHy ? "Բողոքներ և Դիմումներ" : "Complaints Queue", icon: MessageSquare },
    { id: "moderation", label: isHy ? "Հավելվածներ և քվեարկություն" : "Apps, Store & Votes", icon: Store },
    { id: "broadcasts", label: isHy ? "Հայտարարություններ և կանոններ" : "Broadcasts & Rules", icon: Megaphone },
    { id: "security", label: isHy ? "Անվտանգություն, աուդիտ, backup" : "Security, Audit & Backups", icon: Shield },
    { id: "ai", label: isHy ? "Հիմնադրի AI չաթբոթ" : "Founder AI Chatbot", icon: Bot }
  ];

  const communityTabs: Array<{ id: CommunityTab; label: string; icon: React.ComponentType<{ className?: string }>; show: boolean }> = [
    { id: "bounties", label: isHy ? "Bounty-ներ" : "Bounties", icon: Award, show: true },
    { id: "economy", label: isHy ? "Տնտեսություն" : "Economy", icon: Coins, show: true },
    { id: "rules", label: isHy ? "Կանոններ" : "Rules", icon: BookOpen, show: true },
    { id: "proposals", label: isHy ? "Առաջարկներ" : "Proposals", icon: Vote, show: true },
    { id: "nodes", label: isHy ? "Հանգույցների մոդերացիա" : "Nodes Moderation", icon: Server, show: canNodes },
    { id: "backups", label: isHy ? "Ամբողջականություն և Backup" : "Integrity & Backups", icon: Database, show: true }
  ];

  const m = commandCenter?.metrics || null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F3F7FC]">
            {isFounder
              ? isHy
                ? "Հիմնադրի ADMIN կառավարման կենտրոն"
                : "Founder ADMIN Command Center"
              : isHy
                ? "Համայնք և կառավարում"
                : "Community & Governance"}
          </h1>
          <p className="mt-1 text-sm text-[#8FA2B7]">
            {isFounder
              ? isHy
                ? "Լիարժեք վերահսկողություն օգտատերերի, սեսիաների, ONEBANK-ի, հանգույցների, Cloud-ի, կայքերի, մոդերացիայի, հայտարարությունների և անձնական AI-ի վրա։"
                : "Complete executive control over identities, active sessions, ONEBANK treasury, mesh nodes, Decontrol Cloud, sites, moderation, broadcasts, and private Gemini AI."
              : isHy
                ? "Ցանցային bounty-ներ, ONEBANK հանրային տնտեսություն, համայնքի կանոններ, առաջարկներ և պահեստավորման վիճակ։"
                : "Network bounties, ONEBANK public economy, community rules, governance proposals, and persistence status."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-[#223042] bg-[#111924] p-0.5 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => setAdminLang("en")}
              className={`rounded-md px-2.5 py-1 transition-colors ${!isHy ? "bg-[#DFC07A] text-[#0D141D]" : "text-[#8FA2B7] hover:text-[#ECF1F7]"}`}
            >
              EN
            </button>
            <button
              type="button"
              onClick={() => setAdminLang("hy")}
              className={`rounded-md px-2.5 py-1 transition-colors ${isHy ? "bg-[#DFC07A] text-[#0D141D]" : "text-[#8FA2B7] hover:text-[#ECF1F7]"}`}
            >
              HY
            </button>
          </div>
          {isFounder && (
            <button
              type="button"
              disabled={refreshingCC}
              onClick={() => void refreshFounderAll()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#2A3A4F] bg-[#111924] px-3.5 py-2 text-xs font-medium text-[#ECF1F7] hover:border-[#DFC07A]/60 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshingCC ? "animate-spin" : ""}`} />
              {isHy ? "Թարմացնել տվյալները" : "Refresh Telemetry"}
            </button>
          )}
        </div>
      </div>

      {/* Strict User Rights Guarantee */}
      <div className="flex items-start gap-2.5 rounded-xl border border-[#4EC49F]/35 bg-[#111924] px-4 py-3 text-xs text-[#8FA2B7]">
        <ShieldCheck className="mt-0.5 h-4 w-4 text-[#4EC49F] shrink-0" />
        <span>
          <strong className="text-[#ECF1F7]">
            {isHy ? "NETER-ների իրավունքների և անփոփոխության երաշխիք․" : "NETER Rights & Immutability Guarantee:"}
          </strong>{" "}
          {isHy ? (
            <>
              Ադմինի իրավունքը պատկանում է միայն մեկ հաստատված հիմնադրին (ուրիշ ոչ մեկ չի կարող դառնալ ադմին)։ Համակարգային ID-ները (AWE-ID, Fingerprint, Node/File/Account ID) ընդմիշտ անփոփոխ են — միայն <span className="font-mono text-[#ECF1F7]">UID</span>-ն է փոփոխելի օգտատիրոջ կողմից, և ոչ մի ադմին չի կարող առգրավել օգտատիրոջ ONECOIN մնացորդը։
            </>
          ) : (
            <>
              Admin access belongs exclusively to the single verified Founder (nobody else can become admin or staff). System IDs (AWE-ID, Fingerprint, Node/File/Account IDs) are permanently immutable — only <span className="font-mono text-[#ECF1F7]">UID</span> is user-editable — and no admin can confiscate any user&apos;s ONECOIN balance.
            </>
          )}
        </span>
      </div>

      {/* Permanent Founder Lock Status */}
      {isFounder ? (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#DFC07A]/35 bg-[#111924] px-4 py-3 text-xs">
          <div className="flex items-center gap-2.5">
            <Lock className="h-4 w-4 text-[#DFC07A] shrink-0" />
            <div>
              <div className="font-semibold text-[#F3F7FC]">
                {adminStatus?.founderLocked
                  ? isHy
                    ? "Հիմնադրի ադմին իրավունքը փակված է ընդմիշտ"
                    : "Founder Admin Permanently Locked"
                  : isHy
                    ? "Հիմնադրի կողպումը դեռ հաստատված չէ"
                    : "Founder Lock Not Sealed Yet"}
              </div>
              <div className="text-[11px] text-[#8FA2B7] font-mono">
                {adminStatus?.founderLocked
                  ? `${isHy ? "Անփոփոխ սեփականատեր" : "Immutable owner"}: ${adminStatus.lockedFounderAlias || "Founder"} (${adminStatus.lockedFounderAweId}) · SQLite trigger protected`
                  : isHy
                    ? "Սեղմեք «Փակել ընդմիշտ», որպեսզի կապեք ադմին իրավունքը միայն այս AWE-ID-ին։"
                    : "Click Lock Forever to seal Admin ownership permanently to this AWE-ID."}
              </div>
            </div>
          </div>
          {!adminStatus?.founderLocked && (
            <button
              type="button"
              onClick={() => void lockFounderForever()}
              className="rounded-lg bg-[#DFC07A] px-3.5 py-1.5 text-xs font-semibold text-[#0D141D]"
            >
              {isHy ? "Փակել ընդմիշտ" : "Lock Forever"}
            </button>
          )}
        </section>
      ) : (
        <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
            <Lock className="h-4 w-4 text-[#DFC07A]" />
            <span>
              {adminStatus?.founderLocked || adminStatus?.founderExists
                ? isHy
                  ? "Հիմնադրի ադմինը փակված է ընդմիշտ"
                  : "Founder Admin Is Permanently Locked"
                : adminStatus?.needsFounderClaim
                  ? isHy
                    ? "Առաջին մուտքի հիմնադրի հաստատում (ընդմիշտ)"
                    : "First-Run Founder Claim (Permanent)"
                  : isHy
                    ? "Բացել հիմնադրի ADMIN վահանակը"
                    : "Unlock Founder ADMIN Dash"}
            </span>
          </div>
          {adminStatus?.founderLocked || adminStatus?.founderExists || adminLockedByEnv ? (
            <div className="space-y-3">
              <p className="text-xs leading-relaxed text-[#8FA2B7]">
                {lockIntegrityError ? (
                  isHy
                    ? "Անվտանգության արգելափակում․ այս սարքը նախկինում հաստատել է փակված Հիմնադրի Ադմինը, բայց ընթացիկ սերվերը նոր է կամ չունի founder_lock։ Նոր Ադմին հաստատելն արգելված է մինչև Հիմնադրի կողմից սարքի կնիքի վերահաստատումը կամ թարմացումը։"
                    : "Security fail-closed lock: this device previously verified a sealed Founder Admin, but the current server reports no founder_lock (e.g. fresh/reset DB). Re-claiming Admin is paused until verified by the Founder."
                ) : networkOffline || offlineSession ? (
                  isHy
                    ? "Ադմինը անձեռնմխելի է և փակված է Local-First / առանց սերվերի ռեժիմում։ Ձեր սեփական տվյալները բնականոն աշխատում են, իսկ ադմինի հասանելիությունն ու հաստատումը հասանելի են միայն հիմնադրի սերվերին/հանգույցին միանալուց հետո։"
                    : "Admin is sealed and untouchable in Local-First mode (no server/node connected). Your personal workspace keeps running normally, while Admin controls and claiming are locked until reconnected to the authoritative server."
                ) : (
                  <>
                    {isHy
                      ? "Ադմինը արդեն հաստատված է և փակված ընդմիշտ․ նոր ադմին գրանցել կամ փոխել չի կարելի։ Անփոփոխ սեփականատեր՝ "
                      : "Admin ownership is permanently verified and locked; no new admin can register or replace the Founder. Permanent owner: "}
                    <span className="font-mono text-[#DFC07A]">
                      {adminStatus?.lockedFounderAlias || "Founder"} ({adminStatus?.lockedFounderAweId || "sealed"})
                    </span>
                    .{" "}
                    {isHy ? (
                      <>Միայն հիմնադրի <span className="font-mono">.netskl</span> ֆայլը կամ գաղտնաբառը կարող է մտնել վահանակ։</>
                    ) : (
                      <>Only that Founder&apos;s <span className="font-mono">.netskl</span> keyfile or passcode can access Admin Command Center.</>
                    )}
                  </>
                )}
              </p>

              {!networkOffline && lockIntegrityError && (
                <div className="rounded-lg border border-[#DFC07A]/35 bg-[#0D141D] p-3.5 space-y-2.5 text-xs">
                  <div className="font-semibold text-[#ECF1F7]">
                    {isHy
                      ? "Հիմնադրի վերականգնում (Եթե սերվերը թարմացվել կամ մաքրվել է)"
                      : "Founder Recovery (When Connecting to a Fresh or Reset Server)"}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={recoveringSeal}
                      onClick={async () => {
                        setRecoveringSeal(true);
                        try {
                          const user = await signInAdminWithGoogle();
                          if (!user.emailVerified || user.email?.toLowerCase() !== BOOTSTRAP_ADMIN_EMAIL) {
                            notify(
                              `Verified Google account must match Founder (${BOOTSTRAP_ADMIN_EMAIL}); got ${user.email || "unknown"}.`
                            );
                            return;
                          }
                          await clearDeviceFounderSeal();
                        } catch (err) {
                          notify(err instanceof Error ? err.message : "Google Founder verification failed.");
                        } finally {
                          setRecoveringSeal(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#DFC07A] px-3 py-1.5 text-xs font-semibold text-[#0D141D] disabled:opacity-60"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      {recoveringSeal
                        ? isHy
                          ? "Ստուգվում է…"
                          : "Verifying…"
                        : isHy
                          ? `Հաստատել Google-ով (${BOOTSTRAP_ADMIN_EMAIL})`
                          : `Verify Google Founder (${BOOTSTRAP_ADMIN_EMAIL})`}
                    </button>

                    {!confirmFreshReset ? (
                      <button
                        type="button"
                        onClick={() => setConfirmFreshReset(true)}
                        className="rounded-lg border border-[#2B3C52] px-3 py-1.5 text-xs text-[#9EB0C3] hover:text-[#ECF1F7]"
                      >
                        {isHy ? "Մաքրել հին սարքի կնիքը (Նոր սերվեր)" : "Clear Stale Device Seal (Fresh Server)"}
                      </button>
                    ) : (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            await clearDeviceFounderSeal();
                            setConfirmFreshReset(false);
                          }}
                          className="rounded-lg bg-[#4EC49F] px-3 py-1.5 text-xs font-semibold text-[#081216]"
                        >
                          {isHy ? "Հաստատել՝ սերվերը նոր է" : "Confirm: Reset Device Seal"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmFreshReset(false)}
                          className="rounded-lg border border-[#2B3C52] px-2.5 py-1.5 text-xs text-[#8FA2B7]"
                        >
                          {isHy ? "Չեղարկել" : "Cancel"}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <>
              <p className="text-xs text-[#8FA2B7]">
                {adminStatus?.needsFounderClaim
                  ? isHy
                    ? "Ստեղծեք ուժեղ հիմնադրի գաղտնաբառ (առնվազն 8 նիշ)։ Ձեր ընթացիկ AWE-ID-ն կդառնա մշտական և անփոփոխ հիմնադիր — ոչ ոք այլևս չի կարող գրանցվել կամ դառնալ ադմին։"
                    : "Create a strong Founder passphrase (min 8 chars). Your current AWE-ID will become the permanent, immutable Founder — no future user can ever register or claim admin."
                  : isHy
                    ? "Մուտքագրեք հիմնադրի գաղտնաբառը սեփականությունը հաստատելու համար։"
                    : "Enter the Founder passphrase to verify ownership."}
              </p>
              <form onSubmit={handleFounderAuth} className="flex flex-wrap gap-2 max-w-md">
                <input
                  type="password"
                  value={passcode}
                  onChange={e => setPasscode(e.target.value)}
                  placeholder={
                    adminStatus?.needsFounderClaim
                      ? isHy
                        ? "Ստեղծել հիմնադրի գաղտնաբառ (8+ նիշ)…"
                        : "Create Founder passcode (min 8 chars)…"
                      : isHy
                        ? "Հիմնադրի գաղտնաբառ…"
                        : "Founder passcode…"
                  }
                  className="flex-1 min-w-[180px] rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-2 text-xs text-[#ECF1F7]"
                />
                <button
                  type="submit"
                  disabled={unlocking}
                  className="rounded-lg bg-[#DFC07A] px-4 py-2 text-xs font-semibold text-[#0D141D] disabled:opacity-60"
                >
                  {unlocking
                    ? isHy
                      ? "Ստուգվում է…"
                      : "Verifying…"
                    : adminStatus?.needsFounderClaim
                      ? isHy
                        ? "Հաստատել և փակել ընդմիշտ"
                        : "Claim & Lock Forever"
                      : isHy
                        ? "Հաստատել"
                        : "Verify"}
                </button>
              </form>
            </>
          )}
        </section>
      )}

      {/* FOUNDER COMMAND CENTER */}
      {isFounder ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5 rounded-xl border border-[#223042] bg-[#0D141D] p-1.5">
            {founderTabs.map(t => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setFounderTab(t.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    founderTab === t.id ? "bg-[#1A2636] text-[#DFC07A]" : "text-[#9EB0C3] hover:text-[#ECF1F7]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {t.label}
                </button>
              );
            })}
            </div>
            <SurfaceModeSwitch />
          </div>

          {/* F1. COMMAND OVERVIEW */}
          {founderTab === "overview" && (
            <div className="space-y-6">
              {m && (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <div className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-1">
                    <div className="text-[11px] uppercase tracking-wider text-[#7E92A8]">Identities &amp; Sessions</div>
                    <div className="font-mono text-2xl font-bold tabular-nums text-[#F3F7FC]">
                      {m.totalUsers} <span className="text-xs font-normal text-[#4EC49F]">({m.activeUsers} active)</span>
                    </div>
                    <div className="text-[11px] text-[#8FA2B7] tabular-nums">
                      {m.activeSessions} sessions · {m.totalDevices} devices · {m.totalPasskeys} passkeys · {m.wsConnections} live WS
                    </div>
                  </div>

                  <div className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-1">
                    <div className="text-[11px] uppercase tracking-wider text-[#7E92A8]">Mesh Nodes &amp; Compute</div>
                    <div className="font-mono text-2xl font-bold tabular-nums text-[#DFC07A]">
                      {m.onlineNodes} / {m.totalNodes} <span className="text-xs font-normal text-[#8FA2B7]">online</span>
                    </div>
                    <div className="text-[11px] text-[#8FA2B7] tabular-nums">
                      {m.totalCpu} CPU · {m.totalRamGb} GB RAM · {m.totalStorageGb} GB Disk · {m.totalClusters} Clusters
                    </div>
                  </div>

                  <div className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-1">
                    <div className="text-[11px] uppercase tracking-wider text-[#7E92A8]">ONEBANK Supply &amp; Fees</div>
                    <div className="font-mono text-2xl font-bold tabular-nums text-[#4EC49F]">
                      {m.circulatingSupply.toFixed(2)} <span className="text-xs font-normal">ONE</span>
                    </div>
                    <div className="text-[11px] text-[#8FA2B7] tabular-nums">
                      Fees: {m.onebankFeeRevenue.toFixed(3)} ONE · {m.totalJournalEntries} tx · Vol {m.totalLedgerVolume.toFixed(1)}
                    </div>
                  </div>

                  <div className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-1">
                    <div className="text-[11px] uppercase tracking-wider text-[#7E92A8]">Decontrol Cloud &amp; Sites</div>
                    <div className="font-mono text-2xl font-bold tabular-nums text-[#F3F7FC]">
                      {m.runningCloudInstances} / {m.totalCloudInstances} <span className="text-xs font-normal text-[#8FA2B7]">instances</span>
                    </div>
                    <div className="text-[11px] text-[#8FA2B7] tabular-nums">
                      {m.totalSites} AWETLD sites · {m.cloudRevenueOnecoin.toFixed(2)} ONE cloud rev · {m.totalDistributedObjects} mesh objects
                    </div>
                  </div>

                  <div className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-1">
                    <div className="text-[11px] uppercase tracking-wider text-[#7E92A8]">Apps, Store &amp; Governance</div>
                    <div className="font-mono text-2xl font-bold tabular-nums text-[#F3F7FC]">
                      {m.totalApps} <span className="text-xs font-normal text-[#8FA2B7]">apps</span> · {m.activeListings}{" "}
                      <span className="text-xs font-normal text-[#8FA2B7]">listings</span>
                    </div>
                    <div className="text-[11px] text-[#8FA2B7] tabular-nums">
                      {m.openReports} open reports · {m.openBounties} bounties ({m.pendingSubmissions} review) · {m.openProposals} proposals
                    </div>
                  </div>

                  <div className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-1">
                    <div className="text-[11px] uppercase tracking-wider text-[#7E92A8]">Communications &amp; Storage</div>
                    <div className="font-mono text-2xl font-bold tabular-nums text-[#F3F7FC]">
                      {m.totalMessages} <span className="text-xs font-normal text-[#8FA2B7]">msgs</span> · {m.totalFiles}{" "}
                      <span className="text-xs font-normal text-[#8FA2B7]">vault files</span>
                    </div>
                    <div className="text-[11px] text-[#8FA2B7] tabular-nums">
                      DB: {(m.dbFileSizeBytes / 1024).toFixed(0)} KB · Integrity:{" "}
                      <span className={m.integrityOk ? "text-[#4EC49F]" : "text-rose-400"}>{m.integrityOk ? "OK" : "CHECK"}</span>
                    </div>
                  </div>
                </div>
              )}

              <AdminImmutableAnchorCard isFounder={true} isHy={isHy} compact={true} />

              {protocolConfig && (
                <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-4">
                  <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">Live Protocol &amp; Security Policy</h2>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 text-xs">
                    <label className="flex items-center justify-between rounded-lg border border-[#1E2C3D] bg-[#0D141D] px-3.5 py-2.5">
                      <span>Open Registration</span>
                      <input type="checkbox" checked={protocolConfig.openRegistration} onChange={e => void updateProtocolConfig({ openRegistration: e.target.checked })} />
                    </label>
                    <label className="flex items-center justify-between rounded-lg border border-[#1E2C3D] bg-[#0D141D] px-3.5 py-2.5">
                      <span>Require Signed Messages</span>
                      <input type="checkbox" checked={protocolConfig.requireSignedMessages} onChange={e => void updateProtocolConfig({ requireSignedMessages: e.target.checked })} />
                    </label>
                    <label className="flex items-center justify-between rounded-lg border border-[#1E2C3D] bg-[#0D141D] px-3.5 py-2.5">
                      <span>Require Node Verification</span>
                      <input type="checkbox" checked={protocolConfig.requireNodeVerification} onChange={e => void updateProtocolConfig({ requireNodeVerification: e.target.checked })} />
                    </label>
                    <label className="flex items-center justify-between rounded-lg border border-[#1E2C3D] bg-[#0D141D] px-3.5 py-2.5">
                      <span>Allow Unlimited Devices</span>
                      <input type="checkbox" checked={protocolConfig.allowUnlimitedDevices} onChange={e => void updateProtocolConfig({ allowUnlimitedDevices: e.target.checked })} />
                    </label>
                    <label className="flex items-center justify-between rounded-lg border border-[#1E2C3D] bg-[#0D141D] px-3.5 py-2.5">
                      <span className={protocolConfig.maintenanceMode ? "text-amber-300 font-semibold" : ""}>Maintenance Mode</span>
                      <input type="checkbox" checked={protocolConfig.maintenanceMode} onChange={e => void updateProtocolConfig({ maintenanceMode: e.target.checked })} />
                    </label>
                    <label className="flex items-center justify-between gap-2 rounded-lg border border-[#1E2C3D] bg-[#0D141D] px-3.5 py-2">
                      <span>Relay</span>
                      <select
                        value={protocolConfig.relayPolicy}
                        onChange={e => void updateProtocolConfig({ relayPolicy: e.target.value as "Open Community Relay" | "Verified Peers Only" })}
                        className="rounded border border-[#223042] bg-[#0A0F16] px-2 py-1 text-[11px] text-[#ECF1F7]"
                      >
                        <option value="Open Community Relay">Open Community Relay</option>
                        <option value="Verified Peers Only">Verified Peers Only</option>
                      </select>
                    </label>
                  </div>
                </section>
              )}

              <div className="grid gap-6 lg:grid-cols-2">
                <form onSubmit={handleSendBroadcast} className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
                    <Megaphone className="h-4 w-4 text-[#DFC07A]" />
                    Quick Global Broadcast
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      required
                      value={brdTitle}
                      onChange={e => setBrdTitle(e.target.value)}
                      placeholder="Broadcast title"
                      className="col-span-2 rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
                    />
                    <select
                      aria-label="Broadcast severity"
                      value={brdSeverity}
                      onChange={e => setBrdSeverity(e.target.value as "info" | "warning" | "critical")}
                      className="rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-2 text-xs text-[#ECF1F7]"
                    >
                      <option value="info">Info</option>
                      <option value="warning">Warning</option>
                      <option value="critical">Critical</option>
                    </select>
                  </div>
                  <textarea
                    required
                    rows={2}
                    value={brdMessage}
                    onChange={e => setBrdMessage(e.target.value)}
                    placeholder="Message delivered live to all online AWENET operators…"
                    className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] p-3 text-xs text-[#ECF1F7]"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-[#8FA2B7]">
                      <input type="checkbox" checked={brdPin} onChange={e => setBrdPin(e.target.checked)} />
                      Also pin to Browser Home banner
                    </label>
                    <button
                      type="submit"
                      disabled={brdBusy}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#DFC07A] px-4 py-2 text-xs font-semibold text-[#0B1017] disabled:opacity-50"
                    >
                      <Send className="h-3.5 w-3.5" />
                      {brdBusy ? "Sending…" : "Dispatch"}
                    </button>
                  </div>
                </form>

                <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">Recent Verified Ledger</h2>
                    <span className={`font-mono text-[11px] ${commandCenter?.ledgerIntegrity.valid ? "text-[#4EC49F]" : "text-rose-400"}`}>
                      {commandCenter?.ledgerIntegrity.valid ? `Hash-Chain OK (${commandCenter.ledgerIntegrity.checkedEntries})` : "Chain Check Needed"}
                    </span>
                  </div>
                  <div className="divide-y divide-[#1E2C3D] max-h-48 overflow-y-auto text-xs">
                    {(commandCenter?.recentLedger || []).slice(0, 10).map(le => (
                      <div key={le.id} className="flex items-center justify-between gap-2 py-2">
                        <div className="min-w-0">
                          <div className="truncate font-medium text-[#ECF1F7]">{le.memo}</div>
                          <div className="font-mono text-[10.5px] text-[#7E92A8]">#{le.entryIndex} · {le.entryType}</div>
                        </div>
                        <span className="font-mono font-semibold tabular-nums text-[#DFC07A] shrink-0">
                          {le.amount.toFixed(3)} ONE
                        </span>
                      </div>
                    ))}
                    {!commandCenter?.recentLedger?.length && <p className="py-4 text-[#7E92A8]">No ledger transactions yet.</p>}
                  </div>
                </section>
              </div>
            </div>
          )}

          {/* F2. USERS & SESSIONS */}
          {founderTab === "users" && (
            <AdminUserInspector
              users={commandCenter?.users || []}
              onModerateUser={moderateUser}
              onRefresh={refreshFounderAll}
              notify={notify}
            />
          )}

          {/* F3. TREASURY, ONEBANK & BOUNTIES */}
          {founderTab === "treasury" && (
            <div className="space-y-6">
              {economy && (
                <div className="grid gap-6 lg:grid-cols-12">
                  <div className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-4 lg:col-span-7">
                    <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">ONEBANK Monetary Policy &amp; Reference Rates</h2>
                    <div className="grid gap-3 sm:grid-cols-3">
                      <label className="text-xs text-[#8FA2B7]">
                        Fee % to ONEBANK
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          max="10"
                          value={feeDraft}
                          onChange={e => setFeeDraft(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 font-mono text-xs text-[#ECF1F7]"
                        />
                      </label>
                      {economy.rates.map(r => (
                        <label key={r.symbol} className="text-xs text-[#8FA2B7]">
                          1 ONE → {r.symbol}
                          <input
                            type="number"
                            step="any"
                            min="0"
                            value={rateDraft[r.symbol] ?? "0"}
                            onChange={e => setRateDraft(d => ({ ...d, [r.symbol]: e.target.value }))}
                            className="mt-1 w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 font-mono text-xs text-[#ECF1F7]"
                          />
                        </label>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleSaveRates()}
                      className="rounded-lg bg-[#DFC07A] px-5 py-2 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296]"
                    >
                      Save ONEBANK Rates &amp; Fee
                    </button>
                  </div>

                  <form onSubmit={handleTreasuryGrant} className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3 lg:col-span-5">
                    <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">Treasury Grant Dispatch</h2>
                    <p className="text-[11px] text-[#8FA2B7]">
                      Issue audited ONECOIN rewards directly from <span className="font-mono">acct_treasury</span> (additive only; user balances cannot be deducted).
                    </p>
                    <input
                      required
                      value={grantRecipient}
                      onChange={e => setGrantRecipient(e.target.value)}
                      placeholder="Recipient AWE-ID, UID, or unique Alias"
                      className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
                    />
                    <div className="grid grid-cols-3 gap-2">
                      <input
                        required
                        type="number"
                        step="0.01"
                        min="0.01"
                        value={grantAmount}
                        onChange={e => setGrantAmount(e.target.value)}
                        placeholder="ONE"
                        className="rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 font-mono text-xs text-[#ECF1F7]"
                      />
                      <input
                        required
                        value={grantMemo}
                        onChange={e => setGrantMemo(e.target.value)}
                        placeholder="Audit reason / memo"
                        className="col-span-2 rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={grantBusy}
                      className="w-full rounded-lg border border-[#DFC07A]/60 bg-[#1A2636] py-2 text-xs font-semibold text-[#DFC07A] hover:bg-[#192434] disabled:opacity-50"
                    >
                      {grantBusy ? "Dispatching…" : "Dispatch Audited Grant"}
                    </button>
                  </form>
                </div>
              )}

              {/* Bounties section */}
              <div className="grid gap-6 lg:grid-cols-5">
                <form onSubmit={handleCreateBounty} className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3 lg:col-span-2">
                  <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">Publish Network Bounty</h2>
                  <input required value={bntTitle} onChange={e => setBntTitle(e.target.value)} placeholder="Quest title" className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]" />
                  <textarea required rows={3} value={bntDesc} onChange={e => setBntDesc(e.target.value)} placeholder="Requirements & completion proof…" className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] p-3 text-xs text-[#ECF1F7]" />
                  <div className="grid grid-cols-2 gap-2">
                    <label className="text-[11px] text-[#8FA2B7]">
                      Reward (ONE)
                      <input type="number" step="0.1" min="0.1" value={bntReward} onChange={e => setBntReward(e.target.value)} className="mt-1 w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-1.5 font-mono text-xs text-[#ECF1F7]" />
                    </label>
                    <label className="text-[11px] text-[#8FA2B7]">
                      Max Winners
                      <input type="number" min="1" value={bntMaxWinners} onChange={e => setBntMaxWinners(e.target.value)} className="mt-1 w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-1.5 font-mono text-xs text-[#ECF1F7]" />
                    </label>
                  </div>
                  <button type="submit" className="w-full rounded-lg bg-[#DFC07A] py-2 text-xs font-semibold text-[#0B1017]">Publish Bounty</button>
                </form>

                <div className="space-y-3 lg:col-span-3">
                  {bounties.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-[#243347] bg-[#111924] p-8 text-center text-xs text-[#8FA2B7]">
                      No bounties published yet.
                    </div>
                  ) : (
                    bounties.map(b => (
                      <div key={b.id} className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="text-sm font-semibold text-[#ECF1F7]">{b.title}</div>
                            <div className="text-[11px] text-[#7E92A8]">
                              {b.status} · {b.winnersCount}/{b.maxWinners} winners
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-sm font-bold text-[#DFC07A]">{b.reward.toFixed(2)} ONE</span>
                            <button
                              type="button"
                              onClick={() => void handleToggleBountyStatus(b.id, b.status === "open" ? "closed" : "open")}
                              className="rounded border border-[#2B3C52] px-2 py-1 text-[11px] text-[#9EB0C3] hover:text-[#ECF1F7]"
                            >
                              {b.status === "open" ? "Close" : "Reopen"}
                            </button>
                          </div>
                        </div>
                        <p className="text-xs text-[#9EB0C3]">{b.description}</p>
                        {b.submissions.length > 0 && (
                          <div className="divide-y divide-[#1E2C3D] border-t border-[#1E2C3D] pt-2 text-xs">
                            {b.submissions.map(s => (
                              <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                                <div className="min-w-0">
                                  <span className="font-medium text-[#ECF1F7]">{s.submitterAlias}:</span>{" "}
                                  <span className="text-[#9EB0C3]">{s.proofText}</span>
                                  <span className="ml-2 font-mono text-[10px] text-[#7E92A8]">[{s.status}]</span>
                                </div>
                                {s.status === "pending" && (
                                  <div className="flex gap-1.5 shrink-0">
                                    <button type="button" onClick={() => void handleReviewSubmission(s.id, "approved")} className="inline-flex items-center gap-1 rounded border border-[#4EC49F]/50 px-2 py-1 text-[11px] text-[#4EC49F]">
                                      <Check className="h-3 w-3" /> Pay
                                    </button>
                                    <button type="button" onClick={() => void handleReviewSubmission(s.id, "rejected")} className="inline-flex items-center gap-1 rounded border border-rose-500/40 px-2 py-1 text-[11px] text-rose-300">
                                      <X className="h-3 w-3" /> Reject
                                    </button>
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {/* F4. NETWORK, CLOUD, SITES & MESH */}
          {founderTab === "network" && (
            <div className="space-y-6">
              <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
                <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">Nodes Moderation &amp; Tier Promotion ({nodes.length})</h2>
                <div className="divide-y divide-[#1E2C3D] text-xs">
                  {nodes.map(n => (
                    <div key={n.nodeId} className="flex flex-wrap items-center justify-between gap-3 py-3">
                      <div>
                        <div className="font-mono text-[#DFC07A]">{n.nodeId}</div>
                        <div className="text-[#9EB0C3]">{n.clusterName} · {n.cpuCores} CPU · {n.ramGb}G RAM · {n.status} · rep {n.reputationScore}</div>
                      </div>
                      <div className="flex items-center gap-2">
                        <select
                          aria-label={`Node tier for ${n.nodeId}`}
                          value={n.tier || "standard"}
                          onChange={e => void handleModerateNode(n.nodeId, { tier: e.target.value })}
                          className="rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-1.5 text-xs text-[#ECF1F7]"
                        >
                          <option value="standard">standard</option>
                          <option value="verified">verified</option>
                          <option value="backbone">backbone</option>
                          <option value="core">core</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => void handleModerateNode(n.nodeId, { status: n.status === "online" ? "offline" : "online" })}
                          className="rounded-lg border border-[#2B3C52] px-2.5 py-1.5 text-[#ECF1F7]"
                        >
                          {n.status === "online" ? "Pause" : "Resume"}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRemoveNode(n.nodeId)}
                          className="rounded-lg border border-rose-500/40 px-2.5 py-1.5 text-rose-300"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}
                  {nodes.length === 0 && <p className="py-4 text-[#7E92A8]">No active nodes registered.</p>}
                </div>
              </section>

              <div className="grid gap-6 lg:grid-cols-2">
                <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
                    <Cloud className="h-4 w-4 text-[#DFC07A]" />
                    Decontrol Cloud Instances ({commandCenter?.cloudInstances.length || 0})
                  </div>
                  <div className="divide-y divide-[#1E2C3D] max-h-72 overflow-y-auto text-xs">
                    {(commandCenter?.cloudInstances || []).map(c => (
                      <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                        <div className="min-w-0">
                          <div className="font-medium text-[#ECF1F7]">{c.name} · <span className="font-mono text-[#DFC07A]">{c.kind}/{c.plan}</span></div>
                          <div className="text-[11px] text-[#7E92A8]">
                            Owner: {c.ownerAlias} · {c.cpuCores}C/{c.ramGb}G · {c.totalPaid.toFixed(3)} ONE
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            const next = c.status === "running" ? "stopped" : "running";
                            await apiRequest("POST", `/api/admin/cloud/${encodeURIComponent(c.id)}/status`, { status: next });
                            await loadCommandCenter();
                            notify(`Instance ${c.name} set to ${next}.`);
                          }}
                          className={`rounded border px-2.5 py-1 text-[11px] ${c.status === "running" ? "border-amber-500/40 text-amber-300" : "border-[#4EC49F]/40 text-[#4EC49F]"}`}
                        >
                          {c.status === "running" ? "Emergency Stop" : "Start"}
                        </button>
                      </div>
                    ))}
                    {!commandCenter?.cloudInstances?.length && <p className="py-4 text-[#7E92A8]">No cloud instances deployed.</p>}
                  </div>
                </section>

                <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
                    <Globe className="h-4 w-4 text-[#4EC49F]" />
                    AWETLD Sites Registry ({commandCenter?.sites.length || 0})
                  </div>
                  <div className="divide-y divide-[#1E2C3D] max-h-72 overflow-y-auto text-xs">
                    {(commandCenter?.sites || []).map(s => (
                      <div key={s.domain} className="flex items-center justify-between gap-2 py-2.5">
                        <div className="min-w-0">
                          <div className="font-mono font-medium text-[#DFC07A]">{s.domain}</div>
                          <div className="truncate text-[11px] text-[#8FA2B7]">
                            {s.title} · by {s.ownerAlias} {s.aweidAuthEnabled ? "· AWE-ID Auth" : ""}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            await apiRequest("DELETE", `/api/admin/sites/${encodeURIComponent(s.domain)}`);
                            await Promise.all([loadCommandCenter(), refreshAll()]);
                            notify(`Removed site ${s.domain}.`);
                          }}
                          className="rounded border border-rose-500/40 px-2.5 py-1 text-[11px] text-rose-300 shrink-0"
                        >
                          Takedown
                        </button>
                      </div>
                    ))}
                    {!commandCenter?.sites?.length && <p className="py-4 text-[#7E92A8]">No sites published yet.</p>}
                  </div>
                </section>
              </div>

              <div className="grid gap-6 lg:grid-cols-2">
                <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
                  <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">
                    Infrastructure Clusters ({commandCenter?.clusters.length || 0})
                  </h2>
                  <div className="divide-y divide-[#1E2C3D] max-h-56 overflow-y-auto text-xs">
                    {(commandCenter?.clusters || []).map(cl => (
                      <div key={cl.id} className="flex items-center justify-between py-2">
                        <div>
                          <div className="font-medium text-[#ECF1F7]">{cl.name} <span className="font-mono text-[11px] text-[#DFC07A]">[{cl.kind}]</span></div>
                          <div className="text-[11px] text-[#7E92A8]">{cl.region} · owner {cl.ownerAlias}</div>
                        </div>
                        <span className="font-mono text-[11px] text-[#4EC49F]">{cl.memberCount} members</span>
                      </div>
                    ))}
                    {!commandCenter?.clusters?.length && <p className="py-4 text-[#7E92A8]">No Data Centers, DGroups, or Centers registered.</p>}
                  </div>
                </section>

                <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
                    <HardDrive className="h-4 w-4 text-[#4EC49F]" />
                    Distributed Mesh Objects ({commandCenter?.distributedObjects.length || 0})
                  </div>
                  <div className="divide-y divide-[#1E2C3D] max-h-56 overflow-y-auto text-xs">
                    {(commandCenter?.distributedObjects || []).map(obj => (
                      <div key={obj.cid} className="flex items-center justify-between gap-2 py-2">
                        <div className="min-w-0">
                          <div className="truncate font-medium text-[#ECF1F7]">{obj.name}</div>
                          <div className="font-mono text-[10.5px] text-[#7E92A8]">{shortId(obj.cid, 12, 6)} · {obj.totalChunks} chunks</div>
                        </div>
                        <span className="font-mono text-[11px] text-[#4EC49F] shrink-0">
                          {obj.healthyReplicas}/{obj.replicationFactor} replicas
                        </span>
                      </div>
                    ))}
                    {!commandCenter?.distributedObjects?.length && <p className="py-4 text-[#7E92A8]">No distributed objects stored yet.</p>}
                  </div>
                </section>
              </div>
            </div>
          )}

          {/* F5. MODERATION: APPS, STORE, CHANNELS & PROPOSALS */}
          {founderTab === "moderation" && (
            <div className="space-y-6">
              <div className="grid gap-6 lg:grid-cols-2">
                <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
                  <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">App Store Moderation ({commandCenter?.apps.length || 0})</h2>
                  <div className="divide-y divide-[#1E2C3D] max-h-72 overflow-y-auto text-xs">
                    {(commandCenter?.apps || []).map(app => (
                      <div key={app.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                        <div className="min-w-0">
                          <div className="font-medium text-[#ECF1F7]">{app.name} <span className="text-[#7E92A8]">v{app.version}</span></div>
                          <div className="text-[11px] text-[#7E92A8]">{app.authorAlias} · {app.installCount} installs · status: {app.status}</div>
                        </div>
                        <select
                          aria-label={`App moderation status for ${app.name}`}
                          value={app.status}
                          onChange={async e => {
                            await moderateApp(app.id, e.target.value as "active" | "flagged" | "suspended");
                            await loadCommandCenter();
                          }}
                          className="rounded-lg border border-[#223042] bg-[#0A0F16] px-2 py-1 text-[11px] text-[#ECF1F7]"
                        >
                          <option value="active">active</option>
                          <option value="flagged">flagged</option>
                          <option value="suspended">suspended</option>
                        </select>
                      </div>
                    ))}
                    {!commandCenter?.apps?.length && <p className="py-4 text-[#7E92A8]">No community apps published yet.</p>}
                  </div>
                </section>

                <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
                  <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">Marketplace Store Listings ({commandCenter?.marketListings.length || 0})</h2>
                  <div className="divide-y divide-[#1E2C3D] max-h-72 overflow-y-auto text-xs">
                    {(commandCenter?.marketListings || []).map(l => (
                      <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                        <div className="min-w-0">
                          <div className="font-medium text-[#ECF1F7]">{l.title} · <span className="font-mono text-[#DFC07A]">{l.price} ONE</span></div>
                          <div className="text-[11px] text-[#7E92A8]">{l.sellerAlias} · stock {l.stock} · {l.status}</div>
                        </div>
                        <select
                          aria-label={`Listing moderation status for ${l.title}`}
                          value={l.status}
                          onChange={async e => {
                            await apiRequest("PATCH", `/api/admin/market/${encodeURIComponent(l.id)}`, { status: e.target.value });
                            await loadCommandCenter();
                            notify(`Listing set to ${e.target.value}.`);
                          }}
                          className="rounded-lg border border-[#223042] bg-[#0A0F16] px-2 py-1 text-[11px] text-[#ECF1F7]"
                        >
                          <option value="active">active</option>
                          <option value="paused">paused</option>
                          <option value="removed">removed</option>
                        </select>
                      </div>
                    ))}
                    {!commandCenter?.marketListings?.length && <p className="py-4 text-[#7E92A8]">No active marketplace listings.</p>}
                  </div>
                </section>
              </div>

              {adminOverview && adminOverview.reports.length > 0 && (
                <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
                  <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">Reported Apps Queue ({adminOverview.reports.length})</h2>
                  <div className="space-y-2">
                    {adminOverview.reports.map(r => (
                      <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#0D141D] p-3 text-xs">
                        <div>
                          <div className="font-medium text-[#ECF1F7]">{r.appName} <span className="font-mono text-[10.5px] text-[#7E92A8]">[{r.status}]</span></div>
                          <div className="text-[#8FA2B7]">{r.reason}</div>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <button type="button" onClick={async () => { await apiRequest("PATCH", `/api/admin/reports/${encodeURIComponent(r.id)}`, { status: "reviewed" }); await refreshAll(); }} className="rounded border border-[#4EC49F]/40 px-2.5 py-1 text-[#4EC49F]">Resolve</button>
                          <button type="button" onClick={async () => { await apiRequest("PATCH", `/api/admin/reports/${encodeURIComponent(r.id)}`, { status: "dismissed" }); await refreshAll(); }} className="rounded border border-[#2B3C52] px-2.5 py-1 text-[#8FA2B7]">Dismiss</button>
                          <button type="button" onClick={() => void moderateApp(r.appId, "suspended")} className="rounded border border-rose-500/40 px-2.5 py-1 text-rose-300">Suspend App</button>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              <div className="grid gap-6 lg:grid-cols-2">
                <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
                    <MessageSquare className="h-4 w-4 text-[#DFC07A]" />
                    Messenger Channels ({commandCenter?.channels.length || 0})
                  </div>
                  <div className="divide-y divide-[#1E2C3D] max-h-60 overflow-y-auto text-xs">
                    {(commandCenter?.channels || []).map(ch => (
                      <div key={ch.id} className="flex items-center justify-between py-2">
                        <div>
                          <div className="font-medium text-[#ECF1F7]">{ch.name} <span className="font-mono text-[10.5px] text-[#7E92A8]">[{ch.kind}]</span></div>
                          <div className="text-[11px] text-[#7E92A8] truncate max-w-xs">{ch.description || "Signed channel"}</div>
                        </div>
                        <span className="font-mono text-[11px] tabular-nums text-[#9EB0C3]">
                          {ch.memberCount}m · {ch.messageCount} msg
                        </span>
                      </div>
                    ))}
                    {!commandCenter?.channels?.length && <p className="py-4 text-[#7E92A8]">No channels created yet.</p>}
                  </div>
                </section>

                <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
                  <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">Governance Proposals ({proposals.length})</h2>
                  <div className="divide-y divide-[#1E2C3D] max-h-60 overflow-y-auto text-xs">
                    {proposals.map(p => (
                      <div key={p.id} className="py-2.5 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-[#ECF1F7]">{p.title} <span className="font-mono text-[10.5px] text-[#DFC07A]">[{p.status}]</span></span>
                          <span className="font-mono text-[11px] text-[#8FA2B7]">
                            {p.votes.filter(v => v.choice === "for").length}+ / {p.votes.filter(v => v.choice === "against").length}-
                          </span>
                        </div>
                        <div className="flex gap-1.5">
                          <button type="button" onClick={async () => { await apiRequest("PATCH", `/api/admin/proposals/${encodeURIComponent(p.id)}`, { status: "adopted" }); await refreshAll(); }} className="rounded border border-[#4EC49F]/40 px-2 py-0.5 text-[11px] text-[#4EC49F]">Adopt</button>
                          <button type="button" onClick={async () => { await apiRequest("PATCH", `/api/admin/proposals/${encodeURIComponent(p.id)}`, { status: "rejected" }); await refreshAll(); }} className="rounded border border-rose-500/40 px-2 py-0.5 text-[11px] text-rose-300">Reject</button>
                          <button type="button" onClick={() => void voteProposal(p.id, "for")} className="rounded border border-[#2B3C52] px-2 py-0.5 text-[11px] text-[#ECF1F7]">Vote For</button>
                        </div>
                      </div>
                    ))}
                    {proposals.length === 0 && <p className="py-4 text-[#7E92A8]">No community proposals submitted yet.</p>}
                  </div>
                </section>
              </div>
            </div>
          )}

          {/* F6. BROADCASTS, RULES, APPEARANCE & OFFICIAL APPS */}
          {founderTab === "broadcasts" && (
            <div className="space-y-6">
              <div className="grid gap-6 lg:grid-cols-2">
                <form onSubmit={handleSendBroadcast} className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
                    <Megaphone className="h-4 w-4 text-[#DFC07A]" />
                    Publish Global Founder Broadcast
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <input required value={brdTitle} onChange={e => setBrdTitle(e.target.value)} placeholder="Title" className="col-span-2 rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]" />
                    <select value={brdSeverity} onChange={e => setBrdSeverity(e.target.value as "info" | "warning" | "critical")} className="rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-2 text-xs text-[#ECF1F7]">
                      <option value="info">Info</option>
                      <option value="warning">Warning</option>
                      <option value="critical">Critical</option>
                    </select>
                  </div>
                  <textarea required rows={3} value={brdMessage} onChange={e => setBrdMessage(e.target.value)} placeholder="Live ecosystem notice…" className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] p-3 text-xs text-[#ECF1F7]" />
                  <label className="flex items-center gap-2 text-xs text-[#8FA2B7]">
                    <input type="checkbox" checked={brdPin} onChange={e => setBrdPin(e.target.checked)} />
                    Sync Browser Home announcement banner automatically
                  </label>
                  <button type="submit" disabled={brdBusy} className="w-full rounded-lg bg-[#DFC07A] py-2 text-xs font-semibold text-[#0B1017]">Publish Live Broadcast</button>
                </form>

                <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
                  <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">Active &amp; Past Broadcasts ({commandCenter?.broadcasts.length || 0})</h2>
                  <div className="divide-y divide-[#1E2C3D] max-h-60 overflow-y-auto text-xs">
                    {(commandCenter?.broadcasts || []).map(b => (
                      <div key={b.id} className="flex items-start justify-between gap-2 py-2.5">
                        <div className="min-w-0">
                          <div className="font-medium text-[#ECF1F7]">{b.title} <span className="font-mono text-[10px] text-[#DFC07A]">[{b.severity}]</span></div>
                          <div className="text-[11px] text-[#8FA2B7]">{b.message}</div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={async () => {
                              await apiRequest("PATCH", `/api/admin/broadcasts/${encodeURIComponent(b.id)}`, { active: !b.active });
                              await Promise.all([loadCommandCenter(), refreshBroadcasts()]);
                            }}
                            className="rounded border border-[#2B3C52] px-2 py-0.5 text-[11px] text-[#ECF1F7]"
                          >
                            {b.active ? "Hide" : "Show"}
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await apiRequest("DELETE", `/api/admin/broadcasts/${encodeURIComponent(b.id)}`);
                              await Promise.all([loadCommandCenter(), refreshBroadcasts()]);
                            }}
                            className="text-[#7E92A8] hover:text-rose-400"
                            aria-label="Delete broadcast"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                    {!commandCenter?.broadcasts?.length && <p className="py-4 text-[#7E92A8]">No broadcasts sent yet.</p>}
                  </div>
                </section>
              </div>

              <div className="grid gap-6 lg:grid-cols-2">
                <form onSubmit={handleSaveAppearance} className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
                    <Palette className="h-4 w-4 text-[#DFC07A]" />
                    Global Appearance &amp; Announcement
                  </div>
                  <label className="block text-xs text-[#8FA2B7]">
                    Default Theme (for new users)
                    <select value={themeDraft} onChange={e => setThemeDraft(e.target.value as "dark" | "light")} className="mt-1 w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]">
                      <option value="dark">Dark Obsidian</option>
                      <option value="light">Light Ivory</option>
                    </select>
                  </label>
                  <label className="block text-xs text-[#8FA2B7]">
                    Tagline
                    <input value={taglineDraft} onChange={e => setTaglineDraft(e.target.value)} className="mt-1 w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]" />
                  </label>
                  <label className="block text-xs text-[#8FA2B7]">
                    Browser Home Announcement Banner
                    <textarea rows={2} value={announceDraft} onChange={e => setAnnounceDraft(e.target.value)} className="mt-1 w-full rounded-lg border border-[#223042] bg-[#0A0F16] p-3 text-xs text-[#ECF1F7]" />
                  </label>
                  <button type="submit" className="w-full rounded-lg bg-[#DFC07A] py-2 text-xs font-semibold text-[#0B1017]">Save Global Appearance</button>
                </form>

                <div className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
                  <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">Official Built-in Modules ({builtinApps.length})</h2>
                  <form onSubmit={handleAddBuiltinApp} className="space-y-2">
                    <input required value={biName} onChange={e => setBiName(e.target.value)} placeholder="Module name" className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-1.5 text-xs text-[#ECF1F7]" />
                    <input value={biDesc} onChange={e => setBiDesc(e.target.value)} placeholder="Short description" className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-1.5 text-xs text-[#ECF1F7]" />
                    <input required value={biTarget} onChange={e => setBiTarget(e.target.value)} placeholder="Target (.awe domain or https:// URL)" className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-1.5 font-mono text-xs text-[#ECF1F7]" />
                    <button type="submit" className="w-full rounded-lg border border-[#DFC07A]/60 bg-[#1A2636] py-1.5 text-xs font-semibold text-[#DFC07A]">Add Built-in Module</button>
                  </form>
                  <div className="divide-y divide-[#1E2C3D] text-xs max-h-36 overflow-y-auto">
                    {builtinApps.map(b => (
                      <div key={b.id} className="flex items-center justify-between py-1.5">
                        <div className="min-w-0">
                          <div className="font-medium text-[#ECF1F7]">{b.name}</div>
                          <div className="truncate font-mono text-[11px] text-[#7E92A8]">{b.launchTarget}</div>
                        </div>
                        <button type="button" onClick={() => void handleDeleteBuiltinApp(b.id)} className="text-[#7E92A8] hover:text-rose-400">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid gap-6 lg:grid-cols-5">
                <form onSubmit={handleAddRule} className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3 lg:col-span-2">
                  <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">Publish Network Rule</h2>
                  <input required value={ruleTitle} onChange={e => setRuleTitle(e.target.value)} placeholder="Rule title" className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]" />
                  <input value={ruleCat} onChange={e => setRuleCat(e.target.value)} placeholder="Category" className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]" />
                  <textarea required rows={3} value={ruleBody} onChange={e => setRuleBody(e.target.value)} placeholder="Rule statement…" className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] p-3 text-xs text-[#ECF1F7]" />
                  <button type="submit" className="w-full rounded-lg bg-[#DFC07A] py-2 text-xs font-semibold text-[#0B1017]">Publish Rule</button>
                </form>
                <div className="space-y-2.5 lg:col-span-3">
                  {rules.map(r => (
                    <div key={r.id} className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-[10px] uppercase tracking-wider text-[#DFC07A]">{r.category}</div>
                          <div className="text-sm font-semibold text-[#ECF1F7]">{r.title}</div>
                        </div>
                        <button type="button" onClick={() => void handleDeleteRule(r.id)} className="text-[#7E92A8] hover:text-rose-400" aria-label="Delete rule">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <p className="text-xs text-[#9EB0C3]">{r.body}</p>
                    </div>
                  ))}
                  {rules.length === 0 && <div className="rounded-xl border border-dashed border-[#243347] bg-[#111924] p-6 text-center text-xs text-[#7E92A8]">No network rules published yet.</div>}
                </div>
              </div>
            </div>
          )}

          {/* F7. EXCLUSIVE SINGLE-ADMIN LOCK, AUDIT EXPLORER & SQLITE BACKUPS */}
          {founderTab === "security" && (
            <div className="space-y-6">
              <div className="rounded-xl border border-[#DFC07A]/35 bg-[#111924] p-5 space-y-2.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
                  <UserCheck className="h-4 w-4 text-[#DFC07A]" />
                  {isHy ? "Բացառիկ միակ ադմինի կողպում (Միակ ադմինը դուք եք)" : "Exclusive Single-Admin Lock"}
                </div>
                <p className="text-xs leading-relaxed text-[#9EB0C3]">
                  Only your single Founder <span className="font-mono text-[#DFC07A]">{adminStatus?.lockedFounderAweId || "AWE-ID"}</span> holds Admin access across the entire AWENET network. Secondary admins, delegated staff roles, and role promotions are permanently disabled by server middleware and SQLite database triggers.
                </p>
              </div>

              <AdminImmutableAnchorCard isFounder={true} isHy={isHy} />

              {/* Backups */}
              <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">Zero-Loss Persistence &amp; SQLite Snapshots</h2>
                    <p className="text-[11px] text-[#8FA2B7]">Safe additive migrations &amp; live SQLite backup files.</p>
                  </div>
                  <button
                    type="button"
                    disabled={backupBusy}
                    onClick={async () => {
                      setBackupBusy(true);
                      try {
                        await apiRequest("POST", "/api/admin/backups", { label: "manual" });
                        await loadBackups();
                        notify("SQLite snapshot created cleanly.");
                      } catch (err) {
                        notify(err instanceof Error ? err.message : "Backup failed.");
                      } finally {
                        setBackupBusy(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#DFC07A] px-3.5 py-2 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296] disabled:opacity-50"
                  >
                    <Database className="h-3.5 w-3.5" />
                    {backupBusy ? "Creating…" : "Create Backup Now"}
                  </button>
                </div>

                {persistence && (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
                    <div className="rounded-xl border border-[#223042] bg-[#0D141D] p-3">
                      <div className="text-[#7E92A8]">Engine &amp; Schema</div>
                      <div className="mt-1 font-mono font-semibold text-[#ECF1F7]">{persistence.dbEngine} · v{persistence.schemaVersion}</div>
                    </div>
                    <div className="rounded-xl border border-[#223042] bg-[#0D141D] p-3">
                      <div className="text-[#7E92A8]">DB Integrity</div>
                      <div className={`mt-1 font-semibold ${persistence.integrityOk ? "text-[#4EC49F]" : "text-rose-400"}`}>{persistence.integrityOk ? "Verified OK" : "Check Needed"}</div>
                    </div>
                    <div className="rounded-xl border border-[#223042] bg-[#0D141D] p-3">
                      <div className="text-[#7E92A8]">Saved Snapshots</div>
                      <div className="mt-1 font-mono font-semibold text-[#DFC07A]">{persistence.backupCount} / 10 max</div>
                    </div>
                    <div className="rounded-xl border border-[#223042] bg-[#0D141D] p-3">
                      <div className="text-[#7E92A8]">Last Snapshot</div>
                      <div className="mt-1 font-mono text-[11px] text-[#ECF1F7]">
                        {persistence.latestBackupAt ? new Date(persistence.latestBackupAt).toLocaleString() : "Auto on boot"}
                      </div>
                    </div>
                  </div>
                )}

                <div className="divide-y divide-[#1E2C3D] rounded-xl border border-[#223042] bg-[#0D141D] max-h-52 overflow-y-auto">
                  {backups.map(b => (
                    <div key={b.name} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                      <div>
                        <div className="font-mono text-[#ECF1F7]">{b.name}</div>
                        <div className="text-[11px] text-[#7E92A8]">{(b.sizeBytes / 1024).toFixed(1)} KB · {new Date(b.createdAt).toLocaleString()}</div>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const token = getSessionToken();
                            const res = await fetch(`/api/admin/backups/${encodeURIComponent(b.name)}/download`, {
                              headers: token ? { authorization: `Bearer ${token}` } : undefined
                            });
                            if (!res.ok) throw new Error("Download failed.");
                            const blob = await res.blob();
                            const url = URL.createObjectURL(blob);
                            const a = document.createElement("a");
                            a.href = url;
                            a.download = b.name;
                            document.body.appendChild(a);
                            a.click();
                            a.remove();
                            URL.revokeObjectURL(url);
                            notify(`Downloaded ${b.name}`);
                          } catch (err) {
                            notify(err instanceof Error ? err.message : "Download failed.");
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#2B3C52] px-2.5 py-1.5 text-[11px] text-[#DFC07A]"
                      >
                        <Download className="h-3 w-3" />
                        Download
                      </button>
                    </div>
                  ))}
                  {backups.length === 0 && <p className="p-4 text-xs text-[#7E92A8]">No snapshots created yet.</p>}
                </div>
              </section>

              {/* Searchable Audit Log + JSON Export */}
              <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
                    <Shield className="h-4 w-4 text-[#DFC07A]" />
                    Security Audit Explorer ({filteredAuditLogs.length})
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      value={auditFilter}
                      onChange={e => setAuditFilter(e.target.value)}
                      placeholder="Filter action or target…"
                      className="rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-1.5 text-xs text-[#ECF1F7]"
                    />
                    <button
                      type="button"
                      onClick={() => void downloadAuditExport()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#2B3C52] bg-[#0D141D] px-3 py-1.5 text-xs text-[#DFC07A] hover:border-[#DFC07A]"
                    >
                      <FileDown className="h-3.5 w-3.5" />
                      Export JSON
                    </button>
                  </div>
                </div>
                <div className="divide-y divide-[#1E2C3D] text-xs max-h-64 overflow-y-auto">
                  {filteredAuditLogs.slice(0, 60).map(log => (
                    <div key={log.id} className="flex items-center justify-between gap-4 py-2">
                      <span className="font-mono text-[#ECF1F7]">{log.action}</span>
                      <span className="truncate text-[#7E92A8]">{log.targetType}:{log.targetId}</span>
                      <span className="font-mono text-[#7E92A8] shrink-0">{new Date(log.createdAt).toLocaleTimeString()}</span>
                    </div>
                  ))}
                  {filteredAuditLogs.length === 0 && <p className="py-4 text-[#7E92A8]">No matching audit entries.</p>}
                </div>
              </section>
            </div>
          )}

          {/* F8. NETWORK FABRIC (HIERARCHICAL GROUPS, SHARING SPLIT, BACKENDS) */}
          {founderTab === "fabric" && <AdminNetworkFabricPanel notify={notify} />}

          {/* F9. LIVE API PULSE, TOPOLOGY GRAPH, WEBHOOKS & BRIDGES */}
          {founderTab === "pulse" && <AdminApiPulsePanel notify={notify} />}

          {/* F9b. INTERACTIVE WORLD MAP, REGIONAL FIREWALL, PERKS & SEASONAL/AI UI */}
          {founderTab === "geomap" && <AdminGeoControlPanel notify={notify} lang={adminLang} />}

          {/* F9c. DISCRETIONARY USER COMPLAINTS QUEUE */}
          {founderTab === "complaints" && <AdminComplaintsPanel notify={notify} lang={adminLang} />}

          {/* F10. PERSISTENT FOUNDER AI CHATBOT */}
          {founderTab === "ai" && <AdminFounderChatbot metrics={m} notify={notify} lang={adminLang} />}
        </>
      ) : (
        /* COMMUNITY / DELEGATED STAFF VIEW */
        <>
          <div className="flex flex-wrap gap-1.5 rounded-xl border border-[#223042] bg-[#0D141D] p-1.5">
            {communityTabs
              .filter(t => t.show)
              .map(t => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setCommunityTab(t.id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      communityTab === t.id ? "bg-[#1A2636] text-[#DFC07A]" : "text-[#9EB0C3] hover:text-[#ECF1F7]"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {t.label}
                  </button>
                );
              })}
          </div>

          {communityTab === "bounties" && (
            <div className="grid gap-6 lg:grid-cols-5">
              {canBounties && (
                <form onSubmit={handleCreateBounty} className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3 lg:col-span-2">
                  <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">Publish Network Bounty</h2>
                  <input required value={bntTitle} onChange={e => setBntTitle(e.target.value)} placeholder="Quest title" className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]" />
                  <textarea required rows={3} value={bntDesc} onChange={e => setBntDesc(e.target.value)} placeholder="Requirements & completion proof…" className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] p-3 text-xs text-[#ECF1F7]" />
                  <div className="grid grid-cols-2 gap-2">
                    <label className="text-[11px] text-[#8FA2B7]">
                      Reward (ONE)
                      <input type="number" step="0.1" min="0.1" value={bntReward} onChange={e => setBntReward(e.target.value)} className="mt-1 w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-1.5 font-mono text-xs text-[#ECF1F7]" />
                    </label>
                    <label className="text-[11px] text-[#8FA2B7]">
                      Max Winners
                      <input type="number" min="1" value={bntMaxWinners} onChange={e => setBntMaxWinners(e.target.value)} className="mt-1 w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-1.5 font-mono text-xs text-[#ECF1F7]" />
                    </label>
                  </div>
                  <button type="submit" className="w-full rounded-lg bg-[#DFC07A] py-2 text-xs font-semibold text-[#0B1017]">Publish Bounty</button>
                </form>
              )}
              <div className={`space-y-3 ${canBounties ? "lg:col-span-3" : "lg:col-span-5"}`}>
                {bounties.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#223042] bg-[#111924] p-8 text-center text-xs text-[#8FA2B7]">
                    {isHy ? "Դեռևս հրապարակված bounty-ներ չկան։" : "No bounties published yet."}
                  </div>
                ) : (
                  bounties.map(b => (
                    <div key={b.id} className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="text-sm font-semibold text-[#ECF1F7]">{b.title}</div>
                          <div className="text-[11px] text-[#7E92A8]">{b.status} · {b.winnersCount}/{b.maxWinners} winners</div>
                        </div>
                        <span className="font-mono text-sm font-bold text-[#DFC07A]">{b.reward.toFixed(2)} ONE</span>
                      </div>
                      <p className="text-xs text-[#9EB0C3]">{b.description}</p>
                      {b.status === "open" && (
                        <div className="flex gap-2">
                          <input
                            value={proofDraft[b.id] || ""}
                            onChange={e => setProofDraft(p => ({ ...p, [b.id]: e.target.value }))}
                            placeholder="Link or proof of completed task…"
                            className="flex-1 rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-1.5 text-xs text-[#ECF1F7]"
                          />
                          <button type="button" onClick={() => void handleSubmitBountyProof(b.id)} className="rounded-lg border border-[#DFC07A]/60 bg-[#1A2636] px-3.5 py-1.5 text-xs font-medium text-[#DFC07A]">
                            Submit Proof
                          </button>
                        </div>
                      )}
                      {b.submissions.length > 0 && (
                        <div className="divide-y divide-[#1E2C3D] border-t border-[#1E2C3D] pt-2 text-xs">
                          {b.submissions.map(s => (
                            <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                              <div>
                                <span className="font-medium text-[#ECF1F7]">{s.submitterAlias}:</span>{" "}
                                <span className="text-[#9EB0C3]">{s.proofText}</span>
                                <span className="ml-2 font-mono text-[10px] text-[#7E92A8]">[{s.status}]</span>
                              </div>
                              {canBounties && s.status === "pending" && (
                                <div className="flex gap-1.5 shrink-0">
                                  <button type="button" onClick={() => void handleReviewSubmission(s.id, "approved")} className="inline-flex items-center gap-1 rounded border border-[#4EC49F]/50 px-2 py-1 text-[11px] text-[#4EC49F]"><Check className="h-3 w-3" /> Pay</button>
                                  <button type="button" onClick={() => void handleReviewSubmission(s.id, "rejected")} className="inline-flex items-center gap-1 rounded border border-rose-500/40 px-2 py-1 text-[11px] text-rose-300"><X className="h-3 w-3" /> Reject</button>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {communityTab === "economy" && economy && (
            <div className="space-y-5">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-xl border border-[#223042] bg-[#111924] p-4">
                  <div className="text-[11px] uppercase tracking-wider text-[#7E92A8]">Circulating Supply</div>
                  <div className="mt-1 font-mono text-lg font-bold tabular-nums text-[#ECF1F7]">{economy.circulatingSupply.toFixed(3)} ONE</div>
                </div>
                <div className="rounded-xl border border-[#223042] bg-[#111924] p-4">
                  <div className="text-[11px] uppercase tracking-wider text-[#7E92A8]">ONEBANK Fee Revenue</div>
                  <div className="mt-1 font-mono text-lg font-bold tabular-nums text-[#DFC07A]">{economy.onebankFeeRevenue.toFixed(3)} ONE</div>
                </div>
                <div className="rounded-xl border border-[#223042] bg-[#111924] p-4">
                  <div className="text-[11px] uppercase tracking-wider text-[#7E92A8]">Transaction Fee Rate</div>
                  <div className="mt-1 font-mono text-lg font-bold tabular-nums text-[#4EC49F]">{economy.feePercent}%</div>
                </div>
                <div className="rounded-xl border border-[#223042] bg-[#111924] p-4">
                  <div className="text-[11px] uppercase tracking-wider text-[#7E92A8]">Store Orders / Volume</div>
                  <div className="mt-1 font-mono text-lg font-bold tabular-nums text-[#ECF1F7]">{economy.marketplaceOrders} / {economy.totalVolume.toFixed(1)}</div>
                </div>
              </div>
              <div className="rounded-xl border border-[#223042] bg-[#111924] p-5">
                <h2 className="mb-3 font-display text-sm font-semibold text-[#F3F7FC]">ONECOIN Official Reference Rates (per 1 ONE)</h2>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {economy.rates.map(r => (
                    <div key={r.symbol} className="rounded-lg border border-[#1E2C3D] bg-[#0D141D] p-3">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-mono font-bold text-[#DFC07A]">{r.symbol}</span>
                        <span className="text-[10px] uppercase text-[#7E92A8]">{r.kind}</span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#8FA2B7]">{r.label}</div>
                      <div className="mt-2 font-mono text-base font-semibold tabular-nums text-[#ECF1F7]">
                        {r.ratePerOnecoin > 0 ? r.ratePerOnecoin : "Unset"}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {communityTab === "rules" && (
            <div className="grid gap-6 lg:grid-cols-5">
              {canRules && (
                <form onSubmit={handleAddRule} className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3 lg:col-span-2">
                  <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">Publish Network Rule</h2>
                  <input required value={ruleTitle} onChange={e => setRuleTitle(e.target.value)} placeholder="Rule title" className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]" />
                  <input value={ruleCat} onChange={e => setRuleCat(e.target.value)} placeholder="Category" className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]" />
                  <textarea required rows={4} value={ruleBody} onChange={e => setRuleBody(e.target.value)} placeholder="Rule statement…" className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] p-3 text-xs text-[#ECF1F7]" />
                  <button type="submit" className="w-full rounded-lg bg-[#DFC07A] py-2 text-xs font-semibold text-[#0B1017]">Publish Rule</button>
                </form>
              )}
              <div className={`space-y-3 ${canRules ? "lg:col-span-3" : "lg:col-span-5"}`}>
                {rules.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#243347] bg-[#111924] p-8 text-center text-xs text-[#8FA2B7]">No network rules published yet.</div>
                ) : (
                  rules.map(r => (
                    <div key={r.id} className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-[10px] uppercase tracking-wider text-[#DFC07A]">{r.category}</div>
                          <h3 className="text-sm font-semibold text-[#ECF1F7]">{r.title}</h3>
                        </div>
                        {canRules && (
                          <button type="button" onClick={() => void handleDeleteRule(r.id)} className="text-[#7E92A8] hover:text-rose-400" aria-label="Delete rule">
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                      <p className="text-xs leading-relaxed text-[#9EB0C3]">{r.body}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {communityTab === "proposals" && (
            <div className="grid gap-6 lg:grid-cols-5">
              <form onSubmit={handleCreateProposal} className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3 lg:col-span-2">
                <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">New Signed Proposal</h2>
                <input required value={propTitle} onChange={e => setPropTitle(e.target.value)} placeholder="Proposal title" className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]" />
                <select value={propCat} onChange={e => setPropCat(e.target.value as ServerProposal["category"])} className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]">
                  <option>Protocol</option>
                  <option>Economy</option>
                  <option>Security</option>
                  <option>Ecosystem</option>
                </select>
                <textarea required rows={3} value={propSummary} onChange={e => setPropSummary(e.target.value)} placeholder="Rationale and impact…" className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] p-3 text-xs text-[#ECF1F7]" />
                <button type="submit" className="w-full rounded-lg bg-[#DFC07A] py-2 text-xs font-semibold text-[#0B1017]">Submit Proposal</button>
              </form>
              <div className="space-y-3 lg:col-span-3">
                {proposals.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#243347] bg-[#111924] p-8 text-center text-xs text-[#8FA2B7]">No proposals yet.</div>
                ) : (
                  proposals.map(p => (
                    <div key={p.id} className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-sm font-semibold text-[#ECF1F7]">{p.title}</div>
                          <div className="text-[11px] text-[#7E92A8]">{p.category} · {p.status} · {shortId(p.authorId, 8, 4)}</div>
                        </div>
                        <span className="font-mono text-xs text-[#A7B7C8]">
                          {p.votes.filter(v => v.choice === "for").length} For / {p.votes.filter(v => v.choice === "against").length} Against
                        </span>
                      </div>
                      <p className="text-xs text-[#9EB0C3]">{p.summary}</p>
                      <div className="flex gap-2">
                        {(["for", "against", "abstain"] as const).map(choice => (
                          <button key={choice} type="button" onClick={() => void voteProposal(p.id, choice)} className="rounded border border-[#2B3C52] bg-[#0D141D] px-3 py-1 text-[11px] capitalize text-[#ECF1F7] hover:border-[#DFC07A]">
                            {choice}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {communityTab === "nodes" && canNodes && (
            <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
              <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">Nodes Moderation ({nodes.length})</h2>
              <div className="divide-y divide-[#1E2C3D] text-xs">
                {nodes.map(n => (
                  <div key={n.nodeId} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div>
                      <div className="font-mono text-[#DFC07A]">{n.nodeId}</div>
                      <div className="text-[#9EB0C3]">{n.clusterName} · {n.cpuCores} CPU · {n.ramGb}G RAM · {n.status}</div>
                    </div>
                    <button type="button" onClick={() => void handleModerateNode(n.nodeId, { status: n.status === "online" ? "offline" : "online" })} className="rounded-lg border border-[#2B3C52] px-2.5 py-1.5 text-[#ECF1F7]">
                      {n.status === "online" ? "Pause" : "Resume"}
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {communityTab === "backups" && persistence && (
            <div className="space-y-4">
              <AdminImmutableAnchorCard isFounder={false} isHy={isHy} />
              <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-4">
                <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">SQLite Engine &amp; Integrity</h2>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
                  <div className="rounded-xl border border-[#223042] bg-[#0D141D] p-3">
                    <div className="text-[#7E92A8]">Engine &amp; Schema</div>
                    <div className="mt-1 font-mono font-semibold text-[#ECF1F7]">{persistence.dbEngine} · v{persistence.schemaVersion}</div>
                  </div>
                  <div className="rounded-xl border border-[#223042] bg-[#0D141D] p-3">
                    <div className="text-[#7E92A8]">DB Integrity</div>
                    <div className={`mt-1 font-semibold ${persistence.integrityOk ? "text-[#4EC49F]" : "text-rose-400"}`}>{persistence.integrityOk ? "Verified OK" : "Check Needed"}</div>
                  </div>
                  <div className="rounded-xl border border-[#223042] bg-[#0D141D] p-3">
                    <div className="text-[#7E92A8]">Saved Snapshots</div>
                    <div className="mt-1 font-mono font-semibold text-[#DFC07A]">{persistence.backupCount} / 10 max</div>
                  </div>
                  <div className="rounded-xl border border-[#223042] bg-[#0D141D] p-3">
                    <div className="text-[#7E92A8]">Founder Lock</div>
                    <div className="mt-1 font-semibold text-[#4EC49F]">{persistence.founderLocked ? "Sealed Forever" : "Unclaimed"}</div>
                  </div>
                </div>
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
}
