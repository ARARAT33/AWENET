import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Coins, Hammer, Lock, ShieldCheck, ShieldAlert, XCircle } from "lucide-react";
import { useAwenet } from "../../context/AwenetContext";
import { apiRequest } from "../../core/api";
import { sha256Hex, signText } from "../../core/crypto";

interface WorksTask {
  id: string;
  creatorId: string;
  creatorAlias: string;
  fundingSource: "user" | "network";
  title: string;
  description: string;
  category: string;
  rewardMinor: number;
  status: "open" | "submitted" | "completed" | "cancelled";
  workerId: string | null;
  workerAlias: string | null;
  submissionText: string;
  ledgerEntryId: string | null;
  createdAt: number;
  isCreator: boolean;
  isWorker: boolean;
}

interface AuthorityStatus {
  canonicalHubUrl: string;
  envKeyPinned: boolean;
  founderSealed: boolean;
  anchorIntegrityOk: boolean;
  founderAweId: string | null;
  founderFingerprint: string | null;
  signedProofsCount: number;
  blockedAttemptsCount: number;
}

interface VerifyProofResponse {
  authentic: boolean;
  verdict: string;
  reason?: string;
  canonicalHubUrl?: string;
  proof?: {
    founderFingerprint: string;
    ledgerEntryId: string | null;
  };
}

function makeNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

export function WorksModule() {
  const { identity, localKeypair, balance, refreshWallet, notify } = useAwenet();
  const [tasks, setTasks] = useState<WorksTask[]>([]);
  const [escrowMinor, setEscrowMinor] = useState(0);
  const [authority, setAuthority] = useState<AuthorityStatus | null>(null);
  const [proofVerdicts, setProofVerdicts] = useState<Record<string, VerifyProofResponse>>({});
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "user" | "network" | "mine">("all");
  const [loading, setLoading] = useState(true);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("Design");
  const [reward, setReward] = useState("5");
  const [fundingSource, setFundingSource] = useState<"user" | "network">("user");
  const [creating, setCreating] = useState(false);

  const [activeSubmitId, setActiveSubmitId] = useState<string | null>(null);
  const [submissionText, setSubmissionText] = useState("");

  const isFounder = identity?.role === "founder";

  const signFounderAction = useCallback(
    async (transcript: string, timestamp: number, nonce: string) => {
      if (!localKeypair || !identity || localKeypair.aweId !== identity.aweId) {
        throw new Error("Load your real Founder private key in this browser to sign network treasury actions.");
      }
      const founderSignature = await signText(transcript, localKeypair);
      return { founderSignature, founderTimestamp: timestamp, founderNonce: nonce };
    },
    [identity, localKeypair]
  );

  const loadWorks = useCallback(async () => {
    setLoading(true);
    try {
      const [worksRes, authRes] = await Promise.all([
        apiRequest<{ escrowBalanceMinor: number; tasks: WorksTask[] }>("GET", "/api/works"),
        apiRequest<AuthorityStatus>("GET", "/api/works/authority-status").catch(() => null)
      ]);
      setEscrowMinor(worksRes.escrowBalanceMinor);
      setTasks(worksRes.tasks);
      if (authRes) setAuthority(authRes);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not load WORKS tasks.");
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadWorks();
  }, [loadWorks]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const rewardNum = Number(reward);
    if (!Number.isFinite(rewardNum) || rewardNum <= 0) {
      notify("Enter a valid positive ONECOIN reward.");
      return;
    }
    const effectiveFunding = isFounder ? fundingSource : "user";
    setCreating(true);
    try {
      const cleanTitle = title.trim();
      let sigFields: { founderSignature?: string; founderTimestamp?: number; founderNonce?: string } = {};
      if (effectiveFunding === "network") {
        if (!identity) throw new Error("Sign in as Founder first.");
        const rewardMinor = Math.round(rewardNum * 1000);
        const ts = Date.now();
        const nonce = makeNonce();
        const titleHash = await sha256Hex(cleanTitle);
        const transcript = `WORKS_NET_CREATE|v1|${identity.aweId}|${rewardMinor}|${titleHash}|${ts}|${nonce}`;
        sigFields = await signFounderAction(transcript, ts, nonce);
      }

      await apiRequest("POST", "/api/works", {
        title: cleanTitle,
        description: description.trim(),
        category,
        reward: rewardNum,
        fundingSource: effectiveFunding,
        ...sigFields
      });
      setTitle("");
      setDescription("");
      setReward("5");
      await Promise.all([loadWorks(), refreshWallet()]);
      notify(
        effectiveFunding === "network"
          ? "Signed & sealed! Network-funded task anchored to AWENET."
          : `Task published — ${rewardNum.toFixed(3)} ONECOIN locked in escrow from your wallet.`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not create task.");
    } finally {
      setCreating(false);
    }
  };

  const handleSubmit = async (id: string) => {
    if (submissionText.trim().length < 3) {
      notify("Include a short description or link proving your work.");
      return;
    }
    try {
      await apiRequest("POST", `/api/works/${encodeURIComponent(id)}/submit`, {
        submissionText: submissionText.trim()
      });
      setActiveSubmitId(null);
      setSubmissionText("");
      await loadWorks();
      notify("Submission sent for approval.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not submit work.");
    }
  };

  const handleApprove = async (task: WorksTask) => {
    try {
      let sigFields: { founderSignature?: string; founderTimestamp?: number; founderNonce?: string } = {};
      if (task.fundingSource === "network") {
        if (!identity || !task.workerId) throw new Error("Missing Founder identity or worker ID.");
        const ts = Date.now();
        const nonce = makeNonce();
        const transcript = `WORKS_NET_APPROVE|v1|${identity.aweId}|${task.id}|${task.workerId}|${task.rewardMinor}|${ts}|${nonce}`;
        sigFields = await signFounderAction(transcript, ts, nonce);
      }
      await apiRequest("POST", `/api/works/${encodeURIComponent(task.id)}/approve`, sigFields);
      await Promise.all([loadWorks(), refreshWallet()]);
      notify(
        task.fundingSource === "network"
          ? "Cryptographically signed! AWENET treasury payout anchored to ledger."
          : "Approved! ONECOIN payout sent via atomic double-entry ledger."
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : "Approval failed.");
    }
  };

  const handleCancel = async (task: WorksTask) => {
    try {
      let sigFields: { founderSignature?: string; founderTimestamp?: number; founderNonce?: string } = {};
      if (task.fundingSource === "network") {
        if (!identity) throw new Error("Sign in as Founder first.");
        const ts = Date.now();
        const nonce = makeNonce();
        const transcript = `WORKS_NET_CANCEL|v1|${identity.aweId}|${task.id}|${ts}|${nonce}`;
        sigFields = await signFounderAction(transcript, ts, nonce);
      }
      await apiRequest("POST", `/api/works/${encodeURIComponent(task.id)}/cancel`, sigFields);
      await Promise.all([loadWorks(), refreshWallet()]);
      notify(
        task.fundingSource === "network"
          ? "Network task cancelled with Founder signature."
          : "Task cancelled and escrowed funds refunded."
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : "Cancel failed.");
    }
  };

  const handleVerifyProof = async (taskId: string) => {
    setVerifyingId(taskId);
    try {
      const res = await apiRequest<VerifyProofResponse>(
        "POST",
        `/api/works/${encodeURIComponent(taskId)}/verify-proof`,
        { checkCanonical: true }
      );
      setProofVerdicts(prev => ({ ...prev, [taskId]: res }));
      notify(res.authentic ? `Verified: ${res.verdict}` : `Rejected: ${res.verdict}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Verification failed.";
      setProofVerdicts(prev => ({
        ...prev,
        [taskId]: { authentic: false, verdict: "REJECTED_FORGED_OR_FORK", reason: message }
      }));
      notify(`Proof rejected: ${message}`);
    } finally {
      setVerifyingId(null);
    }
  };

  const filtered = tasks.filter(t => {
    if (filter === "user") return t.fundingSource === "user";
    if (filter === "network") return t.fundingSource === "network";
    if (filter === "mine") return t.isCreator || t.isWorker;
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F3F7FC]">WORKS Program</h1>
          <p className="mt-1 text-sm text-[#8FA2B7]">
            Earn ONECOIN by completing work for members (creator-paid escrow) or official network tasks (Founder-signed treasury).
          </p>
        </div>
        <div className="flex items-center gap-5 text-xs text-[#9EB0C3] tabular-nums">
          <div>
            <span className="text-[#7E92A8]">Wallet </span>
            <strong className="font-mono text-[#DFC07A]">{balance.toFixed(3)} ONE</strong>
          </div>
          <div>
            <span className="text-[#7E92A8]">Locked Escrow </span>
            <strong className="font-mono text-[#4EC49F]">{(escrowMinor / 1000).toFixed(3)} ONE</strong>
          </div>
        </div>
      </div>

      {authority && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#1E3B35] bg-[#0B1716]/90 px-4 py-3 text-xs">
          <div className="flex items-center gap-2.5 text-[#4EC49F]">
            <Lock className="h-4 w-4 shrink-0" />
            <span className="font-semibold text-[#ECF1F7]">AWENET Treasury Seal</span>
            <span className="text-[#7E92A8]">·</span>
            <span className="font-mono text-[11px] text-[#9EB0C3]">
              {authority.founderFingerprint
                ? `Key ${authority.founderFingerprint.slice(0, 12)}…`
                : authority.founderSealed
                ? "Founder Locked"
                : "Awaiting Founder Key Seal"}
            </span>
            {authority.envKeyPinned && (
              <>
                <span className="text-[#7E92A8]">·</span>
                <span className="text-[#4EC49F]">Root Key Pinned</span>
              </>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-4 text-[11px] tabular-nums text-[#9EB0C3]">
            <span>
              Signed Proofs <strong className="font-mono text-[#4EC49F]">{authority.signedProofsCount}</strong>
            </span>
            <span>
              Forged Blocked{" "}
              <strong className={`font-mono ${authority.blockedAttemptsCount > 0 ? "text-rose-400" : "text-[#9EB0C3]"}`}>
                {authority.blockedAttemptsCount}
              </strong>
            </span>
          </div>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-5">
        <form onSubmit={handleCreate} className="rounded-2xl border border-[#223042] bg-[#111924] p-5 space-y-3.5 lg:col-span-2 h-fit">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
            <Hammer className="h-4 w-4 text-[#DFC07A]" />
            Post a Task
          </div>
          <input
            required
            value={title}
            onChange={e => setTitle(e.target.value)}
            placeholder="Task title (e.g. Translate homepage)"
            className="w-full rounded-xl border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
          />
          <textarea
            required
            rows={3}
            value={description}
            onChange={e => setDescription(e.target.value)}
            placeholder="Describe requirements and expected deliverable…"
            className="w-full rounded-xl border border-[#223042] bg-[#0A0F16] p-3 text-xs text-[#ECF1F7]"
          />
          <div className="grid grid-cols-2 gap-2.5">
            <select
              value={category}
              onChange={e => setCategory(e.target.value)}
              className="rounded-xl border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
            >
              <option>Design</option>
              <option>Development</option>
              <option>Content</option>
              <option>Testing</option>
              <option>Community</option>
            </select>
            <input
              required
              type="number"
              min="0.001"
              step="0.001"
              value={reward}
              onChange={e => setReward(e.target.value)}
              placeholder="Reward (ONE)"
              className="rounded-xl border border-[#223042] bg-[#0A0F16] px-3 py-2 font-mono text-xs text-[#ECF1F7] tabular-nums"
            />
          </div>

          {isFounder ? (
            <div className="flex items-center gap-2 rounded-xl bg-[#0D141D] p-1 text-xs">
              <button
                type="button"
                onClick={() => setFundingSource("user")}
                className={`flex-1 rounded-lg py-1.5 font-medium ${
                  fundingSource === "user" ? "bg-[#192434] text-[#DFC07A]" : "text-[#8FA2B7]"
                }`}
              >
                My Wallet (Escrow)
              </button>
              <button
                type="button"
                onClick={() => setFundingSource("network")}
                className={`flex-1 rounded-lg py-1.5 font-medium ${
                  fundingSource === "network" ? "bg-[#192434] text-[#4EC49F]" : "text-[#8FA2B7]"
                }`}
              >
                Network Treasury
              </button>
            </div>
          ) : (
            <p className="text-[11px] text-[#7E92A8]">
              Reward is immediately escrowed from your own wallet. Only you approve payout or cancel for a refund.
            </p>
          )}

          <button
            type="submit"
            disabled={creating}
            className="w-full rounded-xl bg-[#DFC07A] py-2.5 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296] disabled:opacity-50"
          >
            {creating ? "Publishing…" : "Publish Task"}
          </button>
        </form>

        <div className="lg:col-span-3 space-y-4">
          <div className="flex items-center gap-1.5 rounded-xl bg-[#111924] p-1 border border-[#223042] w-fit">
            {(
              [
                { id: "all", label: "All Tasks" },
                { id: "user", label: "Member Funded" },
                { id: "network", label: "Network Official" },
                { id: "mine", label: "Mine" }
              ] as const
            ).map(t => (
              <button
                key={t.id}
                type="button"
                onClick={() => setFilter(t.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                  filter === t.id ? "bg-[#192434] text-[#DFC07A]" : "text-[#8FA2B7] hover:text-[#ECF1F7]"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {loading ? (
            <div className="rounded-2xl border border-[#223042] bg-[#111924] p-8 text-center text-xs text-[#7E92A8]">
              Loading WORKS board…
            </div>
          ) : filtered.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#243347] bg-[#111924] p-10 text-center space-y-1">
              <p className="text-sm font-medium text-[#ECF1F7]">No tasks in this view</p>
              <p className="text-xs text-[#7E92A8]">Post the first member-funded task on the left to get started.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {filtered.map(task => {
                const canApprove =
                  task.status === "submitted" &&
                  ((task.fundingSource === "user" && task.isCreator) ||
                    (task.fundingSource === "network" && isFounder));
                const canCancel =
                  (task.status === "open" || task.status === "submitted") &&
                  ((task.fundingSource === "user" && (task.isCreator || isFounder)) ||
                    (task.fundingSource === "network" && isFounder));

                return (
                  <div key={task.id} className="rounded-2xl border border-[#223042] bg-[#111924] p-5 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#7E92A8]">
                          <span>{task.category}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {task.fundingSource === "network" ? "Network Treasury" : `Funded by ${task.creatorAlias}`}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="capitalize">{task.status}</span>
                        </div>
                        <h3 className="font-display text-base font-semibold text-[#F3F7FC]">{task.title}</h3>
                      </div>
                      <div className="inline-flex items-center gap-1.5 font-mono text-sm font-semibold text-[#DFC07A] tabular-nums shrink-0">
                        <Coins className="h-3.5 w-3.5" />
                        {(task.rewardMinor / 1000).toFixed(3)} ONE
                      </div>
                    </div>

                    <p className="text-xs leading-relaxed text-[#9EB0C3]">{task.description}</p>

                    {task.submissionText && (
                      <div className="rounded-xl bg-[#0D141D] p-3 text-xs space-y-1">
                        <div className="text-[11px] font-medium text-[#4EC49F]">
                          Submitted by {task.workerAlias || "Worker"}
                        </div>
                        <p className="text-[#ECF1F7] whitespace-pre-wrap">{task.submissionText}</p>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {task.status === "open" && !task.isCreator && activeSubmitId !== task.id && (
                        <button
                          type="button"
                          onClick={() => setActiveSubmitId(task.id)}
                          className="rounded-lg bg-[#DFC07A] px-3.5 py-1.5 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296]"
                        >
                          Submit Work
                        </button>
                      )}
                      {canApprove && (
                        <button
                          type="button"
                          onClick={() => void handleApprove(task)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#4EC49F] px-3.5 py-1.5 text-xs font-semibold text-[#081216]"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {task.fundingSource === "network" ? "Sign & Pay" : "Approve & Pay"}
                        </button>
                      )}
                      {canCancel && (
                        <button
                          type="button"
                          onClick={() => void handleCancel(task)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#2B3C52] px-3 py-1.5 text-xs text-[#9EB0C3] hover:text-rose-400"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          Cancel{task.fundingSource === "user" ? " & Refund" : ""}
                        </button>
                      )}
                      {task.fundingSource === "network" && task.status === "completed" && (
                        <button
                          type="button"
                          disabled={verifyingId === task.id}
                          onClick={() => void handleVerifyProof(task.id)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#234A42] bg-[#0D1E1C] px-3 py-1.5 text-xs font-medium text-[#4EC49F] hover:bg-[#132A27] disabled:opacity-50"
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />
                          {verifyingId === task.id ? "Verifying…" : "Verify Proof"}
                        </button>
                      )}
                      {task.fundingSource === "network" && (
                        <span className="inline-flex items-center gap-1 text-[11px] text-[#4EC49F]">
                          <Lock className="h-3 w-3" />
                          Founder-signed treasury
                        </span>
                      )}
                    </div>

                    {proofVerdicts[task.id] && (
                      <div
                        className={`flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2 text-[11px] ${
                          proofVerdicts[task.id].authentic
                            ? "border-[#1E3B35] bg-[#0B1917] text-[#4EC49F]"
                            : "border-rose-500/30 bg-rose-950/30 text-rose-300"
                        }`}
                      >
                        {proofVerdicts[task.id].authentic ? (
                          <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                        ) : (
                          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <strong className="font-mono">{proofVerdicts[task.id].verdict}</strong>
                        {proofVerdicts[task.id].proof?.founderFingerprint && (
                          <span className="text-[#8FA2B7]">
                            Key {proofVerdicts[task.id].proof!.founderFingerprint.slice(0, 12)}…
                          </span>
                        )}
                        {proofVerdicts[task.id].reason && (
                          <span className="text-rose-200/80">{proofVerdicts[task.id].reason}</span>
                        )}
                      </div>
                    )}

                    {activeSubmitId === task.id && (
                      <div className="space-y-2 pt-2 border-t border-[#1B2838]">
                        <textarea
                          rows={2}
                          value={submissionText}
                          onChange={e => setSubmissionText(e.target.value)}
                          placeholder="Paste deliverable link, CID, or summary…"
                          className="w-full rounded-xl border border-[#223042] bg-[#0A0F16] p-2.5 text-xs text-[#ECF1F7]"
                        />
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => void handleSubmit(task.id)}
                            className="rounded-lg bg-[#DFC07A] px-3.5 py-1.5 text-xs font-semibold text-[#0B1017]"
                          >
                            Send Proof
                          </button>
                          <button
                            type="button"
                            onClick={() => setActiveSubmitId(null)}
                            className="rounded-lg border border-[#2B3C52] px-3 py-1.5 text-xs text-[#8FA2B7]"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
