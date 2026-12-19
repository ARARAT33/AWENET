import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Coins, Hammer, ShieldCheck, XCircle } from "lucide-react";
import { useAwenet } from "../../context/AwenetContext";
import { apiRequest } from "../../core/api";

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
  createdAt: number;
  isCreator: boolean;
  isWorker: boolean;
}

export function WorksModule() {
  const { identity, balance, refreshWallet, notify } = useAwenet();
  const [tasks, setTasks] = useState<WorksTask[]>([]);
  const [escrowMinor, setEscrowMinor] = useState(0);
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

  const loadWorks = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ escrowBalanceMinor: number; tasks: WorksTask[] }>("GET", "/api/works");
      setEscrowMinor(res.escrowBalanceMinor);
      setTasks(res.tasks);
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
    setCreating(true);
    try {
      await apiRequest("POST", "/api/works", {
        title: title.trim(),
        description: description.trim(),
        category,
        reward: rewardNum,
        fundingSource: isFounder ? fundingSource : "user"
      });
      setTitle("");
      setDescription("");
      setReward("5");
      await Promise.all([loadWorks(), refreshWallet()]);
      notify(
        fundingSource === "network" && isFounder
          ? "Network-funded task published (paid from treasury upon approval)."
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

  const handleApprove = async (id: string) => {
    try {
      await apiRequest("POST", `/api/works/${encodeURIComponent(id)}/approve`, {});
      await Promise.all([loadWorks(), refreshWallet()]);
      notify("Approved! ONECOIN payout sent via atomic double-entry ledger.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Approval failed.");
    }
  };

  const handleCancel = async (id: string) => {
    try {
      await apiRequest("POST", `/api/works/${encodeURIComponent(id)}/cancel`, {});
      await Promise.all([loadWorks(), refreshWallet()]);
      notify("Task cancelled and escrowed funds refunded.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Cancel failed.");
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
            Earn ONECOIN by completing work for members (creator-paid escrow) or official network tasks (Founder-approved treasury).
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
                          onClick={() => void handleApprove(task.id)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#4EC49F] px-3.5 py-1.5 text-xs font-semibold text-[#081216]"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Approve &amp; Pay
                        </button>
                      )}
                      {canCancel && (
                        <button
                          type="button"
                          onClick={() => void handleCancel(task.id)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#2B3C52] px-3 py-1.5 text-xs text-[#9EB0C3] hover:text-rose-400"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          Cancel{task.fundingSource === "user" ? " & Refund" : ""}
                        </button>
                      )}
                      {task.fundingSource === "network" && (
                        <span className="inline-flex items-center gap-1 text-[11px] text-[#4EC49F]">
                          <ShieldCheck className="h-3.5 w-3.5" />
                          Founder-approved payout
                        </span>
                      )}
                    </div>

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
