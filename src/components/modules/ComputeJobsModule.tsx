import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Cpu,
  Play,
  Plus,
  ShieldCheck,
  X,
  XCircle
} from "lucide-react";
import { useAwenet } from "../../context/AwenetContext";
import { apiRequest } from "../../core/api";
import { shortId } from "../../core/crypto";

type Workload = "merkle_tree_build" | "sha256_pow_batch" | "text_index_stats" | "matrix_multiply";

interface ComputeJob {
  id: string;
  requesterId: string;
  requesterAlias: string;
  workload: Workload;
  title: string;
  inputCid: string;
  rewardOnecoin: number;
  status: "queued" | "completed" | "cancelled";
  workerNodeId: string | null;
  workerOwnerAlias: string | null;
  result: Record<string, unknown> | null;
  resultHash: string | null;
  durationMs: number | null;
  verifiedAt: number | null;
  createdAt: number;
  isMine: boolean;
}

const DEFAULT_INPUTS: Record<Workload, string> = {
  merkle_tree_build: JSON.stringify({ items: ["block-0", "block-1", "block-2", "block-3"] }, null, 2),
  sha256_pow_batch: JSON.stringify({ prefix: "awenet-epoch-1", startNonce: 0, count: 1200, difficulty: 2 }, null, 2),
  text_index_stats: JSON.stringify({ text: "AWENET decentralized mesh storage compute verified knowledge network" }, null, 2),
  matrix_multiply: JSON.stringify({ a: [[1, 2], [3, 4]], b: [[5, 6], [7, 8]] }, null, 2)
};

export function ComputeJobsModule() {
  const { notify, balance, refreshAll } = useAwenet();
  const [jobs, setJobs] = useState<ComputeJob[]>([]);
  const [summary, setSummary] = useState({ total: 0, queued: 0, completed: 0, paidOnecoin: 0 });
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [selectedJob, setSelectedJob] = useState<ComputeJob | null>(null);
  const [verifyMsg, setVerifyMsg] = useState<string>("");

  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState("");
  const [workload, setWorkload] = useState<Workload>("merkle_tree_build");
  const [inputJson, setInputJson] = useState(DEFAULT_INPUTS.merkle_tree_build);
  const [rewardOnecoin, setRewardOnecoin] = useState("0");

  const loadJobs = useCallback(async () => {
    try {
      const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : "";
      const res = await apiRequest<{ jobs: ComputeJob[]; summary: typeof summary }>("GET", `/api/compute/jobs${qs}`);
      const list = res.jobs || [];
      setJobs(list);
      if (res.summary) setSummary(res.summary);
      setSelectedJob(prev => {
        if (!prev) return prev;
        return list.find(j => j.id === prev.id) ?? prev;
      });
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to load compute jobs.");
    }
  }, [statusFilter, notify]);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  const handleSubmitJob = async (e: React.FormEvent) => {
    e.preventDefault();
    let parsedInput: unknown;
    try {
      parsedInput = JSON.parse(inputJson);
    } catch {
      notify("Workload input must be valid JSON.");
      return;
    }
    try {
      const reward = Math.max(0, Number(rewardOnecoin) || 0);
      const created = await apiRequest<{ id: string }>("POST", "/api/compute/jobs", {
        title: title.trim() || `${workload} job`,
        workload,
        input: parsedInput,
        rewardOnecoin: reward
      });
      setShowCreate(false);
      setTitle("");
      setRewardOnecoin("0");
      notify(reward > 0 ? `Job queued with ${reward} ONE escrowed.` : "Compute job queued.");
      await refreshAll();
      await loadJobs();
      if (created.id) setVerifyMsg("");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to submit job.");
    }
  };

  const handleExecute = async (job: ComputeJob) => {
    try {
      const res = await apiRequest<{ resultHash: string; durationMs: number; rewardOnecoin: number }>(
        "POST",
        `/api/compute/jobs/${job.id}/execute`,
        {}
      );
      notify(`Executed in ${res.durationMs}ms · Proof verified!`);
      await refreshAll();
      await loadJobs();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Execution failed.");
    }
  };

  const handleVerify = async (job: ComputeJob) => {
    try {
      const res = await apiRequest<{ valid: boolean; expectedHash: string }>(
        "POST",
        `/api/compute/jobs/${job.id}/verify`
      );
      setVerifyMsg(
        res.valid
          ? `Proof Verified OK — recomputed hash matches stored output (${shortId(res.expectedHash, 14, 8)}).`
          : "Proof Mismatch — stored digest does not match deterministic output."
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : "Verification failed.");
    }
  };

  const handleCancel = async (job: ComputeJob) => {
    try {
      await apiRequest("POST", `/api/compute/jobs/${job.id}/cancel`);
      notify("Job cancelled & escrow refunded.");
      await refreshAll();
      await loadJobs();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Cancel failed.");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F3F7FC]">Verifiable Compute Network</h1>
          <p className="mt-1 text-sm text-[#8FA2B7]">
            Deterministic zero-eval workloads (Merkle trees, SHA-256 PoW batches, text indexing, matrix math) with atomic ONECOIN escrow.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate(true)}
          className="inline-flex items-center gap-2 rounded-xl bg-[#DFC07A] px-4 py-2 text-sm font-semibold text-[#0B1119]"
        >
          <Plus className="h-4 w-4" />
          Submit Compute Job
        </button>
      </div>

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4 text-xs">
        <div className="rounded-xl border border-[#223042] bg-[#111924] p-3.5">
          <div className="text-[11px] text-[#7E92A8]">Total Jobs</div>
          <div className="mt-1 font-mono text-xl font-bold text-[#F3F7FC]">{summary.total}</div>
        </div>
        <div className="rounded-xl border border-[#223042] bg-[#111924] p-3.5">
          <div className="text-[11px] text-[#7E92A8]">Queued</div>
          <div className="mt-1 font-mono text-xl font-bold text-[#DFC07A]">{summary.queued}</div>
        </div>
        <div className="rounded-xl border border-[#223042] bg-[#111924] p-3.5">
          <div className="text-[11px] text-[#7E92A8]">Completed &amp; Verified</div>
          <div className="mt-1 font-mono text-xl font-bold text-[#4EC49F]">{summary.completed}</div>
        </div>
        <div className="rounded-xl border border-[#223042] bg-[#111924] p-3.5">
          <div className="text-[11px] text-[#7E92A8]">Total Paid</div>
          <div className="mt-1 font-mono text-xl font-bold text-[#F3F7FC]">{summary.paidOnecoin.toFixed(2)} ONE</div>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {["", "queued", "completed", "cancelled"].map(st => (
          <button
            key={st || "all"}
            type="button"
            onClick={() => setStatusFilter(st)}
            className={`rounded-lg border px-3 py-1 text-xs ${
              statusFilter === st
                ? "border-[#DFC07A]/60 bg-[#DFC07A]/10 text-[#DFC07A]"
                : "border-[#223042] bg-[#111924] text-[#8FA2B7]"
            }`}
          >
            {st ? st.toUpperCase() : "ALL"}
          </button>
        ))}
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_1.15fr]">
        <div className="space-y-3">
          {jobs.map(j => (
            <button
              key={j.id}
              type="button"
              onClick={() => {
                setSelectedJob(j);
                setVerifyMsg("");
              }}
              className={`w-full rounded-xl border p-4 text-left transition ${
                selectedJob?.id === j.id
                  ? "border-[#DFC07A]/60 bg-[#14202F]"
                  : "border-[#223042] bg-[#111924] hover:border-[#2A3A4F]"
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-mono text-[#DFC07A]">{j.workload}</span>
                <span
                  className={
                    j.status === "completed"
                      ? "text-[#4EC49F]"
                      : j.status === "cancelled"
                        ? "text-rose-400"
                        : "text-[#DFC07A]"
                  }
                >
                  {j.status.toUpperCase()}
                </span>
              </div>
              <div className="mt-1 text-sm font-semibold text-[#F3F7FC]">{j.title}</div>
              <div className="mt-2 flex items-center justify-between text-[11px] text-[#7E92A8]">
                <span>{j.rewardOnecoin.toFixed(2)} ONE reward</span>
                <span className="font-mono">{shortId(j.inputCid, 12, 5)}</span>
              </div>
            </button>
          ))}
          {jobs.length === 0 && (
            <div className="rounded-xl border border-dashed border-[#223042] p-8 text-center text-sm text-[#7E92A8]">
              <Cpu className="mx-auto mb-2 h-6 w-6 opacity-50" />
              No compute jobs yet. Submit a deterministic Merkle, PoW, text, or matrix workload.
            </div>
          )}
        </div>

        <div className="rounded-xl border border-[#223042] bg-[#111924] p-5">
          {selectedJob ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="font-mono text-[11px] text-[#DFC07A]">{selectedJob.workload}</div>
                  <h2 className="mt-0.5 font-display text-lg font-bold text-[#F3F7FC]">{selectedJob.title}</h2>
                  <div className="text-xs text-[#7E92A8]">
                    Requested by {selectedJob.requesterAlias} · Reward: {selectedJob.rewardOnecoin.toFixed(2)} ONE
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {selectedJob.status === "queued" && (
                    <button
                      type="button"
                      onClick={() => void handleExecute(selectedJob)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#DFC07A] px-3 py-1.5 text-xs font-semibold text-[#0B1119]"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Execute &amp; Prove
                    </button>
                  )}
                  {selectedJob.status === "queued" && selectedJob.isMine && (
                    <button
                      type="button"
                      onClick={() => void handleCancel(selectedJob)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 px-3 py-1.5 text-xs text-rose-400"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Cancel
                    </button>
                  )}
                  {selectedJob.status === "completed" && (
                    <button
                      type="button"
                      onClick={() => void handleVerify(selectedJob)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#4EC49F]/50 px-3 py-1.5 text-xs text-[#4EC49F]"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Verify Proof
                    </button>
                  )}
                </div>
              </div>

              <div className="rounded-lg border border-[#223042] bg-[#0D141D] p-3 font-mono text-[11px] text-[#8FA2B7]">
                Input CID: {selectedJob.inputCid}
                {selectedJob.resultHash && (
                  <div className="mt-1 text-[#4EC49F]">Result SHA-256: {selectedJob.resultHash}</div>
                )}
              </div>

              {verifyMsg && (
                <div className="flex items-center gap-2 rounded-lg border border-[#4EC49F]/40 bg-[#4EC49F]/10 px-3 py-2 text-xs text-[#4EC49F]">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  {verifyMsg}
                </div>
              )}

              {selectedJob.result && (
                <div>
                  <div className="mb-1.5 text-xs font-semibold text-[#ECF1F7]">
                    Deterministic Output ({selectedJob.durationMs ?? 0}ms)
                  </div>
                  <pre className="max-h-72 overflow-auto rounded-lg border border-[#223042] bg-[#0D141D] p-3 font-mono text-[11px] text-[#ECF1F7]">
                    {JSON.stringify(selectedJob.result, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          ) : (
            <div className="flex h-full min-h-[240px] flex-col items-center justify-center text-center text-sm text-[#7E92A8]">
              <Cpu className="mb-2 h-6 w-6 opacity-50" />
              Select a job to run it, inspect deterministic output, or re-verify its cryptographic proof.
            </div>
          )}
        </div>
      </div>

      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleSubmitJob}
            className="w-full max-w-xl space-y-4 rounded-2xl border border-[#2A3A4F] bg-[#111924] p-6"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-[#F3F7FC]">Submit Verifiable Compute Job</h2>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setShowCreate(false)}
                className="rounded-lg p-1 text-[#7E92A8]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <input
              value={title}
              onChange={e => setTitle(e.target.value)}
              placeholder="Job title (e.g. Epoch 12 Merkle Root)"
              required
              className="w-full rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-2 text-xs text-[#F3F7FC]"
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <select
                value={workload}
                onChange={e => {
                  const next = e.target.value as Workload;
                  setWorkload(next);
                  setInputJson(DEFAULT_INPUTS[next]);
                }}
                className="rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-2 text-xs text-[#F3F7FC]"
              >
                <option value="merkle_tree_build">Merkle Tree Build (SHA-256)</option>
                <option value="sha256_pow_batch">SHA-256 PoW Batch</option>
                <option value="text_index_stats">Text Index &amp; Entropy Stats</option>
                <option value="matrix_multiply">Matrix Multiply (≤ 24×24)</option>
              </select>
              <div>
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  value={rewardOnecoin}
                  onChange={e => setRewardOnecoin(e.target.value)}
                  placeholder="Reward (ONE)"
                  className="w-full rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-2 text-xs text-[#F3F7FC]"
                />
                <div className="mt-0.5 text-[10px] text-[#7E92A8]">Your balance: {balance.toFixed(2)} ONE</div>
              </div>
            </div>
            <textarea
              value={inputJson}
              onChange={e => setInputJson(e.target.value)}
              rows={7}
              className="w-full rounded-lg border border-[#223042] bg-[#0D141D] p-3 font-mono text-[11px] text-[#C8D4E2]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="rounded-lg border border-[#223042] px-4 py-2 text-xs text-[#8FA2B7]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#DFC07A] px-4 py-2 text-xs font-semibold text-[#0B1119]"
              >
                Queue Job
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
