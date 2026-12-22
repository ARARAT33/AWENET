import crypto from "node:crypto";
import type { Express, RequestHandler } from "express";
import { z } from "zod";
import {
  ComputeWorkloadSchema,
  executeComputeWorkload,
  validateComputeInput,
  verifyComputeProof
} from "./computeEngine.ts";
import type { AwenetDatabase } from "./db.ts";
import {
  ensureUserAccount,
  LedgerError,
  MINOR_PER_ONECOIN,
  postJournalEntry
} from "./ledger.ts";
import type { AwenetRealtimeHub } from "./ws.ts";

const CreateJobSchema = z.object({
  title: z.string().trim().min(2).max(140),
  workload: ComputeWorkloadSchema,
  input: z.unknown(),
  rewardOnecoin: z.number().finite().min(0).max(100_000).optional().default(0)
});

const ExecuteJobSchema = z.object({
  nodeId: z.string().trim().min(2).max(80).optional(),
  claimedResultHash: z.string().trim().min(8).max(128).optional()
});

function formatJobRow(row: Record<string, unknown>, viewerId: string) {
  let input: unknown = {};
  let result: unknown = null;
  try {
    input = JSON.parse(String(row.input_json || "{}"));
  } catch {
    input = {};
  }
  if (row.result_json) {
    try {
      result = JSON.parse(String(row.result_json));
    } catch {
      result = null;
    }
  }
  const rewardMinor = Number(row.reward_minor || 0);
  return {
    id: String(row.id),
    requesterId: String(row.requester_id),
    requesterAlias: String(row.requester_alias || "Unknown"),
    workload: String(row.workload),
    title: String(row.title),
    input,
    inputCid: String(row.input_cid),
    rewardMinor,
    rewardOnecoin: rewardMinor / MINOR_PER_ONECOIN,
    escrowEntryId: row.escrow_entry_id ? String(row.escrow_entry_id) : null,
    status: String(row.status),
    workerNodeId: row.worker_node_id ? String(row.worker_node_id) : null,
    workerOwnerId: row.worker_owner_id ? String(row.worker_owner_id) : null,
    workerOwnerAlias: row.worker_owner_alias ? String(row.worker_owner_alias) : null,
    result,
    resultHash: row.result_hash ? String(row.result_hash) : null,
    durationMs: row.duration_ms !== null && row.duration_ms !== undefined ? Number(row.duration_ms) : null,
    payoutEntryId: row.payout_entry_id ? String(row.payout_entry_id) : null,
    verifiedAt: row.verified_at ? Number(row.verified_at) : null,
    createdAt: Number(row.created_at),
    completedAt: row.completed_at ? Number(row.completed_at) : null,
    isMine: String(row.requester_id) === viewerId
  };
}

export function registerComputeJobs(
  app: Express,
  store: AwenetDatabase,
  hub: AwenetRealtimeHub,
  requireAuth: RequestHandler
) {
  app.get("/api/compute/jobs", requireAuth, (req, res) => {
    const viewerId = req.authUser!.aweId;
    const status = typeof req.query.status === "string" ? req.query.status : "";
    const validStatus = ["queued", "completed", "cancelled"].includes(status);

    const rows = validStatus
      ? (store.db
          .prepare(
            `SELECT j.*, req.alias AS requester_alias, wrk.alias AS worker_owner_alias
             FROM compute_jobs j
             JOIN identities req ON req.awe_id = j.requester_id
             LEFT JOIN identities wrk ON wrk.awe_id = j.worker_owner_id
             WHERE j.status = ?
             ORDER BY j.created_at DESC
             LIMIT 100`
          )
          .all(status) as Array<Record<string, unknown>>)
      : (store.db
          .prepare(
            `SELECT j.*, req.alias AS requester_alias, wrk.alias AS worker_owner_alias
             FROM compute_jobs j
             JOIN identities req ON req.awe_id = j.requester_id
             LEFT JOIN identities wrk ON wrk.awe_id = j.worker_owner_id
             ORDER BY j.created_at DESC
             LIMIT 100`
          )
          .all() as Array<Record<string, unknown>>);

    const stats = store.db
      .prepare(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN status = 'queued' THEN 1 ELSE 0 END) AS queued,
           SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
           COALESCE(SUM(CASE WHEN status = 'completed' THEN reward_minor ELSE 0 END), 0) AS paid_minor
         FROM compute_jobs`
      )
      .get() as { total: number; queued: number; completed: number; paid_minor: number };

    res.json({
      jobs: rows.map(r => formatJobRow(r, viewerId)),
      summary: {
        total: Number(stats.total || 0),
        queued: Number(stats.queued || 0),
        completed: Number(stats.completed || 0),
        paidOnecoin: Number(stats.paid_minor || 0) / MINOR_PER_ONECOIN
      }
    });
  });

  app.post("/api/compute/jobs", requireAuth, (req, res) => {
    const parsed = CreateJobSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", details: parsed.error.flatten() });
      return;
    }

    const checked = validateComputeInput(parsed.data.workload, parsed.data.input);
    if (!checked.ok) {
      res.status(400).json({ error: "invalid_workload_input", message: checked.error });
      return;
    }

    const requesterId = req.authUser!.aweId;
    const rewardMinor = Math.round(parsed.data.rewardOnecoin * MINOR_PER_ONECOIN);
    const id = `job_${crypto.randomBytes(6).toString("hex")}`;
    const now = Date.now();
    let escrowEntryId: string | null = null;

    try {
      if (rewardMinor > 0) {
        const userAcct = ensureUserAccount(store, requesterId);
        const entry = postJournalEntry(store, {
          idempotencyKey: `compute-escrow-${id}`,
          entryType: "transfer",
          memo: `Compute job escrow: ${parsed.data.title}`,
          referenceId: id,
          createdBy: requesterId,
          enforceNonNegativeAccounts: [userAcct],
          lines: [
            { accountId: userAcct, direction: "debit", amountMinor: rewardMinor },
            { accountId: "acct_compute_escrow", direction: "credit", amountMinor: rewardMinor }
          ]
        });
        escrowEntryId = entry.id;
      }

      store.db
        .prepare(
          `INSERT INTO compute_jobs(id, requester_id, workload, title, input_json, input_cid, reward_minor, escrow_entry_id, status, created_at)
           VALUES(?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?)`
        )
        .run(
          id,
          requesterId,
          parsed.data.workload,
          parsed.data.title,
          JSON.stringify(checked.input),
          checked.inputCid,
          rewardMinor,
          escrowEntryId,
          now
        );
    } catch (err) {
      if (err instanceof LedgerError) {
        res.status(err.code === "insufficient_funds" ? 409 : 400).json({ error: err.code, message: err.message });
        return;
      }
      throw err;
    }

    store.audit(requesterId, "compute.job_submitted", "compute_job", id, {
      workload: parsed.data.workload,
      rewardMinor,
      inputCid: checked.inputCid
    });
    hub.broadcast("compute:job", { id, status: "queued", workload: parsed.data.workload, rewardOnecoin: rewardMinor / MINOR_PER_ONECOIN });

    res.status(201).json({
      id,
      workload: parsed.data.workload,
      title: parsed.data.title,
      inputCid: checked.inputCid,
      rewardMinor,
      rewardOnecoin: rewardMinor / MINOR_PER_ONECOIN,
      escrowEntryId,
      status: "queued",
      createdAt: now
    });
  });

  app.post("/api/compute/jobs/:id/execute", requireAuth, (req, res) => {
    const jobId = String(req.params.id);
    const parsed = ExecuteJobSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }

    const job = store.db.prepare("SELECT * FROM compute_jobs WHERE id = ?").get(jobId) as Record<string, unknown> | undefined;
    if (!job) {
      res.status(404).json({ error: "job_not_found" });
      return;
    }
    if (String(job.status) !== "queued") {
      res.status(409).json({ error: "job_not_queued", message: `Job is already ${String(job.status)}.` });
      return;
    }

    const workerOwnerId = req.authUser!.aweId;
    let workerNodeId = parsed.data.nodeId || "local-verified-worker";
    if (parsed.data.nodeId) {
      const node = store.db
        .prepare("SELECT id, owner_id FROM nodes WHERE id = ?")
        .get(parsed.data.nodeId) as { id: string; owner_id: string } | undefined;
      if (!node) {
        res.status(404).json({ error: "node_not_found", message: "Selected worker node does not exist." });
        return;
      }
      if (node.owner_id !== workerOwnerId && req.authUser!.role !== "founder") {
        res.status(403).json({ error: "not_node_owner", message: "You can only execute jobs with your own registered node." });
        return;
      }
      workerNodeId = node.id;
    }

    const workload = String(job.workload) as z.infer<typeof ComputeWorkloadSchema>;
    const rawInput = JSON.parse(String(job.input_json));
    const { result, resultHash, durationMs } = executeComputeWorkload(workload, rawInput);

    // If the caller supplied a claimed hash from an external worker, enforce exact match
    if (parsed.data.claimedResultHash && parsed.data.claimedResultHash !== resultHash) {
      res.status(400).json({
        error: "invalid_compute_proof",
        message: "Claimed result hash did not match deterministic server verification.",
        expectedHash: resultHash
      });
      return;
    }

    const now = Date.now();
    const rewardMinor = Number(job.reward_minor || 0);
    let payoutEntryId: string | null = null;

    try {
      const claim = store.db
        .prepare(
          `UPDATE compute_jobs
           SET status = 'completed',
               worker_node_id = ?,
               worker_owner_id = ?,
               result_json = ?,
               result_hash = ?,
               duration_ms = ?,
               verified_at = ?,
               completed_at = ?
           WHERE id = ? AND status = 'queued'`
        )
        .run(workerNodeId, workerOwnerId, JSON.stringify(result), resultHash, durationMs, now, now, jobId);

      if (Number(claim.changes) !== 1) {
        res.status(409).json({ error: "job_not_queued", message: "Job was already claimed or cancelled." });
        return;
      }

      if (rewardMinor > 0) {
        try {
          const workerAcct = ensureUserAccount(store, workerOwnerId);
          const payout = postJournalEntry(store, {
            idempotencyKey: `compute-payout-${jobId}`,
            entryType: "reward",
            memo: `Compute reward payout: ${String(job.title)}`,
            referenceId: jobId,
            createdBy: workerOwnerId,
            enforceNonNegativeAccounts: ["acct_compute_escrow"],
            lines: [
              { accountId: "acct_compute_escrow", direction: "debit", amountMinor: rewardMinor },
              { accountId: workerAcct, direction: "credit", amountMinor: rewardMinor }
            ]
          });
          payoutEntryId = payout.id;
          store.db.prepare("UPDATE compute_jobs SET payout_entry_id = ? WHERE id = ?").run(payoutEntryId, jobId);
        } catch (payoutErr) {
          // Revert claim cleanly if ledger payout fails
          store.db
            .prepare(
              `UPDATE compute_jobs
               SET status = 'queued', worker_node_id = NULL, worker_owner_id = NULL,
                   result_json = NULL, result_hash = NULL, duration_ms = NULL,
                   verified_at = NULL, completed_at = NULL
               WHERE id = ?`
            )
            .run(jobId);
          throw payoutErr;
        }
      }
    } catch (err) {
      if (err instanceof LedgerError) {
        res.status(409).json({ error: err.code, message: err.message });
        return;
      }
      throw err;
    }

    store.audit(workerOwnerId, "compute.job_completed", "compute_job", jobId, {
      workerNodeId,
      resultHash,
      durationMs,
      rewardMinor
    });
    hub.broadcast("compute:job", { id: jobId, status: "completed", workerNodeId, resultHash });

    res.json({
      ok: true,
      id: jobId,
      status: "completed",
      workerNodeId,
      workerOwnerId,
      result,
      resultHash,
      durationMs,
      payoutEntryId,
      rewardOnecoin: rewardMinor / MINOR_PER_ONECOIN,
      verifiedAt: now
    });
  });

  app.post("/api/compute/jobs/:id/verify", requireAuth, (req, res) => {
    const jobId = String(req.params.id);
    const job = store.db.prepare("SELECT * FROM compute_jobs WHERE id = ?").get(jobId) as Record<string, unknown> | undefined;
    if (!job) {
      res.status(404).json({ error: "job_not_found" });
      return;
    }
    if (String(job.status) !== "completed" || !job.result_hash) {
      res.status(400).json({ error: "job_not_completed" });
      return;
    }
    const proof = verifyComputeProof(
      String(job.workload) as z.infer<typeof ComputeWorkloadSchema>,
      JSON.parse(String(job.input_json)),
      String(job.result_hash)
    );
    res.json({
      id: jobId,
      valid: proof.valid,
      storedResultHash: String(job.result_hash),
      expectedHash: proof.expectedHash,
      workload: String(job.workload)
    });
  });

  app.post("/api/compute/jobs/:id/cancel", requireAuth, (req, res) => {
    const jobId = String(req.params.id);
    const job = store.db.prepare("SELECT * FROM compute_jobs WHERE id = ?").get(jobId) as Record<string, unknown> | undefined;
    if (!job) {
      res.status(404).json({ error: "job_not_found" });
      return;
    }
    if (String(job.requester_id) !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    if (String(job.status) !== "queued") {
      res.status(409).json({ error: "job_not_queued" });
      return;
    }
    const rewardMinor = Number(job.reward_minor || 0);
    let refundEntryId: string | null = null;
    const cancelRes = store.db
      .prepare("UPDATE compute_jobs SET status = 'cancelled', completed_at = ? WHERE id = ? AND status = 'queued'")
      .run(Date.now(), jobId);
    if (Number(cancelRes.changes) !== 1) {
      res.status(409).json({ error: "job_not_queued" });
      return;
    }
    if (rewardMinor > 0) {
      const requesterAcct = ensureUserAccount(store, String(job.requester_id));
      const refund = postJournalEntry(store, {
        idempotencyKey: `compute-refund-${jobId}`,
        entryType: "transfer",
        memo: `Compute escrow refund: ${String(job.title)}`,
        referenceId: jobId,
        createdBy: req.authUser!.aweId,
        enforceNonNegativeAccounts: ["acct_compute_escrow"],
        lines: [
          { accountId: "acct_compute_escrow", direction: "debit", amountMinor: rewardMinor },
          { accountId: requesterAcct, direction: "credit", amountMinor: rewardMinor }
        ]
      });
      refundEntryId = refund.id;
    }
    res.json({ ok: true, id: jobId, status: "cancelled", refundEntryId });
  });
}
