import React, { useCallback, useEffect, useState } from "react";
import {
  Award,
  BookOpen,
  Bot,
  Check,
  Coins,
  Lock,
  Palette,
  Send,
  Server,
  Shield,
  ShieldCheck,
  Trash2,
  UserCheck,
  Vote,
  X
} from "lucide-react";
import { useAwenet, type ServerProposal } from "../../context/AwenetContext";
import { apiRequest } from "../../core/api";
import { shortId } from "../../core/crypto";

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

type DashTab = "bounties" | "economy" | "rules" | "proposals" | "onebank" | "nodes" | "appearance" | "staff" | "ai";

export function GovernanceModule() {
  const {
    adminStatus,
    adminOverview,
    claimOrUnlockFounder,
    updateProtocolConfig,
    moderateUser,
    moderateApp,
    protocolConfig,
    proposals,
    createProposal,
    voteProposal,
    nodes,
    refreshNodes,
    directory,
    appearance,
    builtinApps,
    refreshAppearance,
    authFactors,
    refreshAuthFactors,
    auditLogs,
    notify
  } = useAwenet();

  const [tab, setTab] = useState<DashTab>("bounties");
  const [passcode, setPasscode] = useState("");
  const [unlocking, setUnlocking] = useState(false);

  const [bounties, setBounties] = useState<BountyItem[]>([]);
  const [economy, setEconomy] = useState<EconomyOverview | null>(null);
  const [rateDraft, setRateDraft] = useState<Record<string, string>>({});
  const [feeDraft, setFeeDraft] = useState("1.5");
  const [rules, setRules] = useState<NetworkRule[]>([]);
  const [staffList, setStaffList] = useState<StaffEntry[]>([]);
  const [availPerms, setAvailPerms] = useState<string[]>([
    "manage_bounties",
    "manage_nodes",
    "manage_rules",
    "manage_market",
    "view_economy"
  ]);

  // Forms
  const [propTitle, setPropTitle] = useState("");
  const [propSummary, setPropSummary] = useState("");
  const [propCat, setPropCat] = useState<ServerProposal["category"]>("Protocol");

  const [bntTitle, setBntTitle] = useState("");
  const [bntDesc, setBntDesc] = useState("");
  const [bntReward, setBntReward] = useState("5");
  const [bntMaxWinners, setBntMaxWinners] = useState("1");
  const [proofDraft, setProofDraft] = useState<Record<string, string>>({});

  const [ruleTitle, setRuleTitle] = useState("");
  const [ruleBody, setRuleBody] = useState("");
  const [ruleCat, setRuleCat] = useState("General");

  const [themeDraft, setThemeDraft] = useState<"dark" | "light">(appearance.defaultTheme);
  const [taglineDraft, setTaglineDraft] = useState(appearance.tagline);
  const [announceDraft, setAnnounceDraft] = useState(appearance.announcement);
  const [biName, setBiName] = useState("");
  const [biDesc, setBiDesc] = useState("");
  const [biTarget, setBiTarget] = useState("");

  const [staffAweId, setStaffAweId] = useState("");
  const [staffTitle, setStaffTitle] = useState("Moderator");
  const [staffPerms, setStaffPerms] = useState<string[]>(["manage_bounties", "manage_rules"]);

  // Founder-only Private AI
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiMessages, setAiMessages] = useState<Array<{ role: "founder" | "ai"; text: string }>>([]);

  const isFounder = Boolean(adminStatus?.isFounder);
  const myStaffPerms = authFactors?.staffRole?.permissions || [];
  const canBounties = isFounder || myStaffPerms.includes("manage_bounties");
  const canNodes = isFounder || myStaffPerms.includes("manage_nodes");
  const canRules = isFounder || myStaffPerms.includes("manage_rules");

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

  const loadStaff = useCallback(async () => {
    if (!isFounder) return;
    try {
      const res = await apiRequest<{ availablePermissions: string[]; staff: StaffEntry[] }>("GET", "/api/admin/staff");
      setStaffList(res.staff);
      if (res.availablePermissions?.length) setAvailPerms(res.availablePermissions);
    } catch {
      // ignore
    }
  }, [isFounder]);

  useEffect(() => {
    void loadData();
    void loadStaff();
  }, [loadData, loadStaff]);

  useEffect(() => {
    setThemeDraft(appearance.defaultTheme);
    setTaglineDraft(appearance.tagline);
    setAnnounceDraft(appearance.announcement);
  }, [appearance]);

  const handleFounderAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passcode.trim().length < 6) return notify("Enter a valid Founder passcode (min 6 chars).");
    setUnlocking(true);
    try {
      await claimOrUnlockFounder(passcode.trim());
      setPasscode("");
      await Promise.all([loadData(), loadStaff(), refreshAuthFactors()]);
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
      await loadData();
      notify("Bounty published.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to publish bounty.");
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
      await loadData();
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
      await loadData();
      notify("ONEBANK reference rates & fee % saved.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to update rates.");
    }
  };

  const handleModerateNode = async (nodeId: string, patch: { tier?: string; status?: "online" | "offline" }) => {
    try {
      await apiRequest("PATCH", `/api/admin/nodes/${encodeURIComponent(nodeId)}`, patch);
      await refreshNodes();
      notify(`Updated node ${nodeId}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Node moderation failed.");
    }
  };

  const handleRemoveNode = async (nodeId: string) => {
    try {
      await apiRequest("DELETE", `/api/admin/nodes/${encodeURIComponent(nodeId)}`);
      await refreshNodes();
      notify(`Removed node ${nodeId}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not remove node.");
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

  const handleAppointStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!staffAweId || staffPerms.length === 0) return notify("Select a user and at least one permission.");
    try {
      await apiRequest("POST", "/api/admin/staff", {
        aweId: staffAweId,
        title: staffTitle.trim() || "Staff",
        permissions: staffPerms
      });
      setStaffAweId("");
      await loadStaff();
      notify("Staff helper appointed.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to appoint staff.");
    }
  };

  const handleRemoveStaff = async (aweId: string) => {
    try {
      await apiRequest("DELETE", `/api/admin/staff/${encodeURIComponent(aweId)}`);
      await loadStaff();
      notify("Staff role revoked.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to revoke staff.");
    }
  };

  const handleAskAi = async (e: React.FormEvent) => {
    e.preventDefault();
    const prompt = aiPrompt.trim();
    if (!prompt || aiBusy) return;
    setAiPrompt("");
    setAiMessages(prev => [...prev, { role: "founder", text: prompt }]);
    setAiBusy(true);
    try {
      const res = await apiRequest<{ reply: string }>("POST", "/api/admin/ai", { prompt });
      setAiMessages(prev => [...prev, { role: "ai", text: res.reply }]);
    } catch (err) {
      setAiMessages(prev => [
        ...prev,
        { role: "ai", text: err instanceof Error ? err.message : "Private AI service unavailable." }
      ]);
    } finally {
      setAiBusy(false);
    }
  };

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

  const tabs: Array<{ id: DashTab; label: string; icon: React.ComponentType<{ className?: string }>; show: boolean }> = [
    { id: "bounties", label: "Bounties", icon: Award, show: true },
    { id: "economy", label: "Economy", icon: Coins, show: true },
    { id: "rules", label: "Rules", icon: BookOpen, show: true },
    { id: "proposals", label: "Proposals", icon: Vote, show: true },
    { id: "onebank", label: "ONEBANK", icon: Coins, show: isFounder },
    { id: "nodes", label: "Nodes & Users", icon: Server, show: canNodes || isFounder },
    { id: "appearance", label: "Appearance & Apps", icon: Palette, show: isFounder },
    { id: "staff", label: "Staff", icon: UserCheck, show: isFounder },
    { id: "ai", label: "Private AI", icon: Bot, show: isFounder }
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#F3F7FC]">
          {isFounder ? "Founder ADMIN Dash" : "Community & Governance"}
        </h1>
        <p className="mt-1 text-sm text-[#8FA2B7]">
          Manage bounties, ONEBANK rates, node tiers, network rules, official built-in modules, delegated staff, and your private Founder AI.
        </p>
      </div>

      {/* Strict User Rights Boundary */}
      <div className="flex items-start gap-2.5 rounded-xl border border-[#4EC49F]/35 bg-[#111924] px-4 py-3 text-xs text-[#9EB0C3]">
        <ShieldCheck className="mt-0.5 h-4 w-4 text-[#4EC49F] shrink-0" />
        <span>
          <strong className="text-[#ECF1F7]">User Rights Guarantee:</strong> Administrators and staff can never confiscate, freeze, deduct, or modify any user&apos;s personal ONECOIN wallet balance. Every fee and bounty payout flows strictly through transparent double-entry ledger entries.
        </span>
      </div>

      {/* Founder Unlock Bar */}
      {!isFounder && (
        <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
            <Lock className="h-4 w-4 text-[#DFC07A]" />
            <span>{adminStatus?.needsFounderClaim ? "First-Run Founder Claim" : "Unlock Founder ADMIN Dash"}</span>
          </div>
          <form onSubmit={handleFounderAuth} className="flex flex-wrap gap-2 max-w-md">
            <input
              type="password"
              value={passcode}
              onChange={e => setPasscode(e.target.value)}
              placeholder={adminStatus?.needsFounderClaim ? "Create Founder passcode…" : "Founder passcode…"}
              className="flex-1 min-w-[180px] rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
            />
            <button
              type="submit"
              disabled={unlocking}
              className="rounded-lg bg-[#DFC07A] px-4 py-2 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296] disabled:opacity-60"
            >
              {unlocking ? "Verifying…" : adminStatus?.needsFounderClaim ? "Claim Founder" : "Verify"}
            </button>
          </form>
        </section>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 rounded-xl border border-[#223042] bg-[#0D141D] p-1.5">
        {tabs.filter(t => t.show).map(t => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                tab === t.id ? "bg-[#1A2636] text-[#DFC07A]" : "text-[#9EB0C3] hover:text-[#ECF1F7]"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* 1. BOUNTIES */}
      {tab === "bounties" && (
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
                          <div className="min-w-0">
                            <span className="font-medium text-[#ECF1F7]">{s.submitterAlias}:</span>{" "}
                            <span className="text-[#9EB0C3]">{s.proofText}</span>
                            <span className="ml-2 font-mono text-[10px] text-[#7E92A8]">[{s.status}]</span>
                          </div>
                          {canBounties && s.status === "pending" && (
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
      )}

      {/* 2. PUBLIC ECONOMY & RATES */}
      {tab === "economy" && economy && (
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
            <p className="mb-4 text-[11px] text-[#7E92A8]">
              Reference rates published directly by ONEBANK (0 = unset / pending valuation). Not a live external market feed.
            </p>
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

      {/* 3. RULES */}
      {tab === "rules" && (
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

      {/* 4. PROPOSALS */}
      {tab === "proposals" && (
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
                      <div className="text-[11px] text-[#7E92A8]">{p.category} · {shortId(p.authorId, 8, 4)}</div>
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

      {/* 5. FOUNDER ONEBANK CONTROLS */}
      {tab === "onebank" && isFounder && economy && (
        <div className="space-y-5">
          <div className="rounded-xl border border-[#223042] bg-[#111924] p-6 space-y-4">
            <h2 className="font-display text-base font-semibold text-[#F3F7FC]">ONEBANK Monetary Controls &amp; Reference Rates</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="text-xs text-[#8FA2B7]">
                Fee % routed to ONEBANK
                <input type="number" step="0.1" min="0" max="10" value={feeDraft} onChange={e => setFeeDraft(e.target.value)} className="mt-1 w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 font-mono text-xs text-[#ECF1F7]" />
              </label>
              {economy.rates.map(r => (
                <label key={r.symbol} className="text-xs text-[#8FA2B7]">
                  1 ONE → {r.symbol} ({r.label})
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
            <button type="button" onClick={() => void handleSaveRates()} className="rounded-lg bg-[#DFC07A] px-5 py-2.5 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296]">
              Save ONEBANK Rates &amp; Fee
            </button>
          </div>

          {protocolConfig && (
            <div className="grid gap-3 sm:grid-cols-3 text-xs">
              <label className="flex items-center justify-between rounded-xl border border-[#223042] bg-[#111924] p-4">
                <span>Open Registration</span>
                <input type="checkbox" checked={protocolConfig.openRegistration} onChange={e => void updateProtocolConfig({ openRegistration: e.target.checked })} />
              </label>
              <label className="flex items-center justify-between rounded-xl border border-[#223042] bg-[#111924] p-4">
                <span>Require Signed Messages</span>
                <input type="checkbox" checked={protocolConfig.requireSignedMessages} onChange={e => void updateProtocolConfig({ requireSignedMessages: e.target.checked })} />
              </label>
              <label className="flex items-center justify-between rounded-xl border border-[#223042] bg-[#111924] p-4">
                <span>Maintenance Mode</span>
                <input type="checkbox" checked={protocolConfig.maintenanceMode} onChange={e => void updateProtocolConfig({ maintenanceMode: e.target.checked })} />
              </label>
            </div>
          )}
        </div>
      )}

      {/* 6. NODES & USERS MODERATION */}
      {tab === "nodes" && (canNodes || isFounder) && (
        <div className="space-y-6">
          <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
            <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">Nodes Moderation &amp; Tier Promotion ({nodes.length})</h2>
            <div className="divide-y divide-[#1E2C3D] text-xs">
              {nodes.map(n => (
                <div key={n.nodeId} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div>
                    <div className="font-mono text-[#DFC07A]">{n.nodeId}</div>
                    <div className="text-[#9EB0C3]">{n.clusterName} · {n.cpuCores} CPU · {n.ramGb}G RAM · {n.status}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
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

          {isFounder && adminOverview && (
            <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
              <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">Registered Identities ({adminOverview.users.length})</h2>
              <div className="divide-y divide-[#1E2C3D] text-xs">
                {adminOverview.users.map(u => (
                  <div key={u.aweId} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div>
                      <span className="font-medium text-[#ECF1F7]">{u.alias}</span>
                      <span className="ml-2 font-mono text-[#7E92A8]">{shortId(u.aweId, 8, 5)}</span>
                      <span className="ml-2 text-[#DFC07A]">{u.role}</span>
                    </div>
                    {u.role !== "founder" && (
                      <button
                        type="button"
                        onClick={() => void moderateUser(u.aweId, u.status === "active" ? "suspended" : "active")}
                        className={`rounded border px-2.5 py-1 text-[11px] ${u.status === "active" ? "border-rose-500/40 text-rose-300" : "border-[#4EC49F]/40 text-[#4EC49F]"}`}
                      >
                        {u.status === "active" ? "Suspend" : "Restore"}
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {adminOverview.reports.length > 0 && (
                <div className="border-t border-[#1E2C3D] pt-4 space-y-2">
                  <div className="text-xs font-semibold text-[#A7B7C8]">Reported Apps Queue</div>
                  {adminOverview.reports.map(r => (
                    <div key={r.id} className="flex items-center justify-between gap-3 rounded-lg bg-[#0D141D] p-3 text-xs">
                      <div>
                        <div className="font-medium text-[#ECF1F7]">{r.appName}</div>
                        <div className="text-[#8FA2B7]">{r.reason}</div>
                      </div>
                      <div className="flex gap-2">
                        <button type="button" onClick={() => void moderateApp(r.appId, "active")} className="rounded border border-[#2B3C52] px-2.5 py-1 text-[#4EC49F]">Keep</button>
                        <button type="button" onClick={() => void moderateApp(r.appId, "suspended")} className="rounded border border-rose-500/40 px-2.5 py-1 text-rose-300">Suspend</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* 7. GLOBAL APPEARANCE & BUILT-IN APPS */}
      {tab === "appearance" && isFounder && (
        <div className="grid gap-6 lg:grid-cols-2">
          <form onSubmit={handleSaveAppearance} className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
            <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">Global Appearance &amp; Announcement</h2>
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
              Global Announcement Banner (Browser Home)
              <textarea rows={3} value={announceDraft} onChange={e => setAnnounceDraft(e.target.value)} placeholder="Leave blank to hide banner" className="mt-1 w-full rounded-lg border border-[#223042] bg-[#0A0F16] p-3 text-xs text-[#ECF1F7]" />
            </label>
            <button type="submit" className="w-full rounded-lg bg-[#DFC07A] py-2 text-xs font-semibold text-[#0B1017]">Save Global Appearance</button>
          </form>

          <div className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-4">
            <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">Official Built-in Modules</h2>
            <form onSubmit={handleAddBuiltinApp} className="space-y-2.5">
              <input required value={biName} onChange={e => setBiName(e.target.value)} placeholder="Module name" className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]" />
              <input value={biDesc} onChange={e => setBiDesc(e.target.value)} placeholder="Short description" className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]" />
              <input required value={biTarget} onChange={e => setBiTarget(e.target.value)} placeholder="Target (.awe domain or https:// URL)" className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 font-mono text-xs text-[#ECF1F7]" />
              <button type="submit" className="w-full rounded-lg border border-[#DFC07A]/60 bg-[#1A2636] py-2 text-xs font-semibold text-[#DFC07A]">Add Built-in Module</button>
            </form>
            <div className="divide-y divide-[#1E2C3D] text-xs">
              {builtinApps.map(b => (
                <div key={b.id} className="flex items-center justify-between py-2">
                  <div className="min-w-0">
                    <div className="font-medium text-[#ECF1F7]">{b.name}</div>
                    <div className="truncate font-mono text-[11px] text-[#7E92A8]">{b.launchTarget}</div>
                  </div>
                  <button type="button" onClick={() => void handleDeleteBuiltinApp(b.id)} className="text-[#7E92A8] hover:text-rose-400">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
              {builtinApps.length === 0 && <p className="py-2 text-[#7E92A8]">No built-in modules configured.</p>}
            </div>
          </div>
        </div>
      )}

      {/* 8. DELEGATED STAFF ROLES */}
      {tab === "staff" && isFounder && (
        <div className="grid gap-6 lg:grid-cols-2">
          <form onSubmit={handleAppointStaff} className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
            <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">Appoint Delegated Staff Helper</h2>
            <p className="text-[11px] text-[#8FA2B7]">Staff receive only the checked permissions below. They cannot appoint other staff or access ONEBANK rates / AI.</p>
            <select value={staffAweId} onChange={e => setStaffAweId(e.target.value)} className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]">
              <option value="">Select identity…</option>
              {directory.map(u => (
                <option key={u.aweId} value={u.aweId}>{u.alias} ({shortId(u.aweId, 6, 4)})</option>
              ))}
            </select>
            <input value={staffTitle} onChange={e => setStaffTitle(e.target.value)} placeholder="Role title (e.g. Node Steward)" className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]" />
            <div className="flex flex-wrap gap-2">
              {availPerms.map(perm => (
                <button
                  key={perm}
                  type="button"
                  onClick={() => setStaffPerms(p => (p.includes(perm) ? p.filter(x => x !== perm) : [...p, perm]))}
                  className={`rounded border px-2.5 py-1 font-mono text-[11px] ${staffPerms.includes(perm) ? "border-[#DFC07A] bg-[#1A2636] text-[#DFC07A]" : "border-[#223042] text-[#7E92A8]"}`}
                >
                  {perm}
                </button>
              ))}
            </div>
            <button type="submit" className="w-full rounded-lg bg-[#DFC07A] py-2 text-xs font-semibold text-[#0B1017]">Appoint Staff</button>
          </form>
          <div className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
            <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">Active Staff ({staffList.length})</h2>
            <div className="divide-y divide-[#1E2C3D] text-xs">
              {staffList.map(s => (
                <div key={s.aweId} className="flex items-start justify-between gap-2 py-2.5">
                  <div>
                    <div className="font-medium text-[#ECF1F7]">{s.alias} · <span className="text-[#DFC07A]">{s.title}</span></div>
                    <div className="mt-0.5 font-mono text-[11px] text-[#7E92A8]">{s.permissions.join(", ")}</div>
                  </div>
                  <button type="button" onClick={() => void handleRemoveStaff(s.aweId)} className="text-[#7E92A8] hover:text-rose-400">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
              {staffList.length === 0 && <p className="py-2 text-[#7E92A8]">No delegated staff appointed yet.</p>}
            </div>
          </div>
        </div>
      )}

      {/* 9. FOUNDER-ONLY PRIVATE AI */}
      {tab === "ai" && isFounder && (
        <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
              <Bot className="h-4 w-4 text-[#DFC07A]" />
              Founder Private AI Assistant
            </div>
            <span className="text-[11px] font-mono text-[#4EC49F]">Strictly Founder-Only (403 for others)</span>
          </div>
          <div className="h-80 overflow-y-auto rounded-xl border border-[#1E2C3D] bg-[#0D141D] p-4 space-y-3">
            {aiMessages.length === 0 ? (
              <p className="text-xs text-[#7E92A8]">
                Ask your private executive assistant about network strategy, rules, bounties, or live economy metrics (Armenian or English). Requires <span className="font-mono text-[#ECF1F7]">GEMINI_API_KEY</span> set in Settings &gt; Secrets.
              </p>
            ) : (
              aiMessages.map((m, i) => (
                <div
                  key={i}
                  className={`max-w-[85%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                    m.role === "founder"
                      ? "ml-auto bg-[#DFC07A] text-[#0B1017] font-medium"
                      : "bg-[#16202E] text-[#ECF1F7] border border-[#223042]"
                  }`}
                >
                  {m.text}
                </div>
              ))
            )}
          </div>
          <form onSubmit={handleAskAi} className="flex gap-2">
            <input
              value={aiPrompt}
              onChange={e => setAiPrompt(e.target.value)}
              placeholder="Write a command or question in Armenian or English…"
              className="flex-1 rounded-xl border border-[#223042] bg-[#0A0F16] px-3.5 py-2.5 text-xs text-[#ECF1F7]"
            />
            <button
              type="submit"
              disabled={aiBusy}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#DFC07A] px-4 py-2.5 text-xs font-semibold text-[#0B1017] disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              {aiBusy ? "Thinking…" : "Send"}
            </button>
          </form>
        </section>
      )}

      {/* Audit Log */}
      <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
          <Shield className="h-4 w-4 text-[#DFC07A]" />
          Security Audit Log ({auditLogs.length})
        </div>
        {auditLogs.length === 0 ? (
          <p className="text-xs text-[#8FA2B7]">No events recorded yet.</p>
        ) : (
          <div className="divide-y divide-[#1E2C3D] text-xs max-h-56 overflow-y-auto">
            {auditLogs.slice(0, 20).map(log => (
              <div key={log.id} className="flex items-center justify-between gap-4 py-2">
                <span className="font-mono text-[#ECF1F7]">{log.action}</span>
                <span className="truncate text-[#7E92A8]">{log.targetType}:{log.targetId}</span>
                <span className="font-mono text-[#7E92A8] shrink-0">{new Date(log.createdAt).toLocaleTimeString()}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
