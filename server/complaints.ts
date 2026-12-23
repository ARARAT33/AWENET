import crypto from "node:crypto";
import type { Express, RequestHandler } from "express";
import { z } from "zod";
import type { AwenetDatabase } from "./db.ts";

export interface ComplaintDto {
  id: string;
  authorId: string;
  authorAlias: string;
  authorUid: string;
  category: "network" | "payments" | "abuse" | "bug" | "access" | "other";
  targetRef: string;
  subject: string;
  body: string;
  status: "open" | "under_review" | "resolved" | "declined";
  adminNote: string;
  resolutionGuaranteed: false;
  reviewedBy: string | null;
  createdAt: number;
  updatedAt: number;
  reviewedAt: number | null;
}

function mapComplaintRow(r: Record<string, unknown>): ComplaintDto {
  return {
    id: String(r.id),
    authorId: String(r.author_id),
    authorAlias: String(r.author_alias),
    authorUid: String(r.author_uid || ""),
    category: (String(r.category) as ComplaintDto["category"]) || "other",
    targetRef: String(r.target_ref || ""),
    subject: String(r.subject),
    body: String(r.body),
    status: (String(r.status) as ComplaintDto["status"]) || "open",
    adminNote: String(r.admin_note || ""),
    resolutionGuaranteed: false,
    reviewedBy: r.reviewed_by ? String(r.reviewed_by) : null,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
    reviewedAt: r.reviewed_at ? Number(r.reviewed_at) : null
  };
}

export function registerComplaintsRoutes(
  app: Express,
  store: AwenetDatabase,
  requireAuth: RequestHandler,
  requireFounder: RequestHandler
) {
  // User submits a complaint/petition to Founder Admin.
  // Explicitly non-guaranteed: Admin retains full discretion to resolve, review, or decline.
  app.post("/api/complaints", requireAuth, (req, res) => {
    const parsed = z
      .object({
        category: z.enum(["network", "payments", "abuse", "bug", "access", "other"]).default("other"),
        targetRef: z.string().trim().max(160).optional().default(""),
        subject: z.string().trim().min(3).max(160),
        body: z.string().trim().min(5).max(4000)
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        error: "validation_error",
        message: "Subject (3–160 chars) and complaint details (5–4000 chars) are required."
      });
      return;
    }

    const author = store.db
      .prepare("SELECT awe_id, alias, uid FROM identities WHERE awe_id = ?")
      .get(req.authUser!.aweId) as { awe_id: string; alias: string; uid: string } | undefined;

    if (!author) {
      res.status(404).json({ error: "identity_not_found" });
      return;
    }

    const id = `cmp_${crypto.randomBytes(6).toString("hex")}`;
    const now = Date.now();
    store.db
      .prepare(
        `INSERT INTO user_complaints(
          id, author_id, author_alias, author_uid, category, target_ref,
          subject, body, status, admin_note, resolution_guaranteed, created_at, updated_at
        ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, 'open', '', 0, ?, ?)`
      )
      .run(
        id,
        author.awe_id,
        author.alias,
        author.uid || "",
        parsed.data.category,
        parsed.data.targetRef,
        parsed.data.subject,
        parsed.data.body,
        now,
        now
      );

    store.audit(author.awe_id, "complaint.submitted", "complaint", id, {
      category: parsed.data.category,
      resolutionGuaranteed: false
    });

    const row = store.db.prepare("SELECT * FROM user_complaints WHERE id = ?").get(id) as Record<string, unknown>;
    res.status(201).json({
      complaint: mapComplaintRow(row),
      disclaimer:
        "Your complaint has been recorded for Founder Admin review. Submission does not guarantee resolution (100% solution is not promised)."
    });
  });

  app.get("/api/complaints/mine", requireAuth, (req, res) => {
    const rows = store.db
      .prepare("SELECT * FROM user_complaints WHERE author_id = ? ORDER BY created_at DESC LIMIT 60")
      .all(req.authUser!.aweId) as Array<Record<string, unknown>>;
    res.json({
      complaints: rows.map(mapComplaintRow),
      resolutionGuaranteed: false
    });
  });

  app.get("/api/admin/complaints", requireAuth, requireFounder, (req, res) => {
    const statusFilter = typeof req.query.status === "string" ? req.query.status.trim() : "";
    const validStatus = ["open", "under_review", "resolved", "declined"].includes(statusFilter);
    const rows = validStatus
      ? (store.db
          .prepare("SELECT * FROM user_complaints WHERE status = ? ORDER BY created_at DESC LIMIT 200")
          .all(statusFilter) as Array<Record<string, unknown>>)
      : (store.db
          .prepare("SELECT * FROM user_complaints ORDER BY created_at DESC LIMIT 200")
          .all() as Array<Record<string, unknown>>);

    const countsRows = store.db
      .prepare("SELECT status, COUNT(*) AS c FROM user_complaints GROUP BY status")
      .all() as Array<{ status: string; c: number }>;
    const summary: Record<string, number> = { open: 0, under_review: 0, resolved: 0, declined: 0, total: 0 };
    for (const r of countsRows) {
      summary[r.status] = Number(r.c);
      summary.total += Number(r.c);
    }

    res.json({
      complaints: rows.map(mapComplaintRow),
      summary,
      resolutionGuaranteed: false
    });
  });

  app.patch("/api/admin/complaints/:id", requireAuth, requireFounder, (req, res) => {
    const parsed = z
      .object({
        status: z.enum(["open", "under_review", "resolved", "declined"]),
        adminNote: z.string().trim().max(1200).optional()
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", message: "Valid status required." });
      return;
    }

    const id = String(req.params.id);
    const existing = store.db.prepare("SELECT * FROM user_complaints WHERE id = ?").get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: "complaint_not_found" });
      return;
    }

    const now = Date.now();
    const nextNote = parsed.data.adminNote !== undefined ? parsed.data.adminNote : String(existing.admin_note || "");
    const reviewedAt = parsed.data.status === "open" ? null : now;
    store.db
      .prepare(
        "UPDATE user_complaints SET status = ?, admin_note = ?, reviewed_by = ?, updated_at = ?, reviewed_at = ? WHERE id = ?"
      )
      .run(parsed.data.status, nextNote, req.authUser!.aweId, now, reviewedAt, id);

    store.audit(req.authUser!.aweId, "founder.complaint_decision", "complaint", id, {
      status: parsed.data.status,
      discretionary: true
    });

    const updated = store.db.prepare("SELECT * FROM user_complaints WHERE id = ?").get(id) as Record<string, unknown>;
    res.json({ ok: true, complaint: mapComplaintRow(updated) });
  });
}
