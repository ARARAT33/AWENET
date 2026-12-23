import React, { useCallback, useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Clock, MessageSquareWarning, RefreshCw, Send, XCircle } from "lucide-react";
import { apiRequest } from "../../core/api";
import { useAwenet } from "../../context/AwenetContext";

interface UserComplaintItem {
  id: string;
  category: "network" | "payments" | "abuse" | "bug" | "access" | "other";
  targetRef: string;
  subject: string;
  body: string;
  status: "open" | "under_review" | "resolved" | "declined";
  adminNote: string;
  resolutionGuaranteed: false;
  createdAt: number;
  reviewedAt: number | null;
}

export function UserComplaintsPanel() {
  const { notify } = useAwenet();
  const [items, setItems] = useState<UserComplaintItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [category, setCategory] = useState<UserComplaintItem["category"]>("network");
  const [targetRef, setTargetRef] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const loadMine = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ complaints: UserComplaintItem[] }>("GET", "/api/complaints/mine");
      setItems(res.complaints || []);
    } catch {
      // ignore if offline
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMine();
  }, [loadMine]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (subject.trim().length < 3 || body.trim().length < 5) {
      notify("Խնդրում ենք մուտքագրել թեմա (3+ տառ) և բողոքի մանրամասներ (5+ տառ)։");
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiRequest<{ complaint: UserComplaintItem; disclaimer: string }>("POST", "/api/complaints", {
        category,
        targetRef: targetRef.trim(),
        subject: subject.trim(),
        body: body.trim()
      });
      setSubject("");
      setTargetRef("");
      setBody("");
      setItems(prev => [res.complaint, ...prev]);
      notify("Բողոքն ուղարկվեց ADMIN-ին։ Լուծումը 100% երաշխավորված չէ (ADMIN հայեցողությամբ)։");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not submit complaint.");
    } finally {
      setSubmitting(false);
    }
  };

  const statusBadge = (status: UserComplaintItem["status"]) => {
    if (status === "resolved") {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
          <CheckCircle2 className="h-3 w-3" /> Resolved
        </span>
      );
    }
    if (status === "declined") {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold text-rose-300">
          <XCircle className="h-3 w-3" /> Declined by Admin
        </span>
      );
    }
    if (status === "under_review") {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
          <Clock className="h-3 w-3" /> Under Review
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#DFC07A]/15 px-2 py-0.5 text-[10px] font-semibold text-[#DFC07A]">
        <AlertCircle className="h-3 w-3" /> Open
      </span>
    );
  };

  return (
    <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <MessageSquareWarning className="h-5 w-5 text-[#DFC07A]" />
          <div>
            <h2 className="font-display text-sm font-bold text-[#F3F7FC]">
              Submit Complaint to Founder Admin (Բողոք ADMIN-ին)
            </h2>
            <p className="text-[11px] text-[#8FA2B7]">
              Ուղարկիր ցանկացած բողոք կամ դիմում անմիջապես ADMIN-ին։ 100% լուծումը խոստացված չէ՝ ADMIN-ը կարող է լուծել կամ մերժել իր հայեցողությամբ։
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadMine()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#223042] px-2.5 py-1.5 text-[11px] text-[#9EB0C3] hover:text-[#DFC07A]"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      <form onSubmit={handleSubmit} className="grid gap-3 rounded-xl border border-[#1E2C3D] bg-[#0D141D] p-4 sm:grid-cols-2">
        <label className="space-y-1 text-xs text-[#8FA2B7]">
          <span>Category</span>
          <select
            value={category}
            onChange={e => setCategory(e.target.value as UserComplaintItem["category"])}
            className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
          >
            <option value="network">Network / Nodes</option>
            <option value="payments">Payments / ONECOIN</option>
            <option value="access">Regional Access / Restriction</option>
            <option value="abuse">Abuse / Fraud Report</option>
            <option value="bug">Software Bug</option>
            <option value="other">Other</option>
          </select>
        </label>
        <label className="space-y-1 text-xs text-[#8FA2B7]">
          <span>Target ID / Domain / Tx (Optional)</span>
          <input
            value={targetRef}
            onChange={e => setTargetRef(e.target.value)}
            placeholder="e.g. mynode.awe or tx_..."
            className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
          />
        </label>
        <label className="space-y-1 text-xs text-[#8FA2B7] sm:col-span-2">
          <span>Subject</span>
          <input
            required
            value={subject}
            onChange={e => setSubject(e.target.value)}
            placeholder="Brief title of your complaint…"
            className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
          />
        </label>
        <label className="space-y-1 text-xs text-[#8FA2B7] sm:col-span-2">
          <span>Details</span>
          <textarea
            required
            rows={3}
            value={body}
            onChange={e => setBody(e.target.value)}
            placeholder="Explain clearly what happened. Founder Admin will review at their discretion (no 100% guarantee)."
            className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] p-3 text-xs text-[#ECF1F7]"
          />
        </label>
        <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2">
          <span className="text-[11px] text-[#7E92A8]">
            Not guaranteed: Admin decides whether to resolve, review, or decline.
          </span>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#DFC07A] px-4 py-2 text-xs font-bold text-[#0B1017] hover:bg-[#EBD296] disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            {submitting ? "Sending…" : "Send to Admin"}
          </button>
        </div>
      </form>

      <div className="space-y-2.5">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-[#8FA2B7]">
          My Submitted Complaints ({items.length})
        </h3>
        {items.length === 0 ? (
          <p className="rounded-xl border border-[#1E2C3D] bg-[#0D141D] p-4 text-xs text-[#7E92A8]">
            No complaints submitted yet.
          </p>
        ) : (
          <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
            {items.map(c => (
              <div key={c.id} className="rounded-xl border border-[#223042] bg-[#0D141D] p-3.5 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-[#F3F7FC]">{c.subject}</span>
                    <span className="rounded bg-[#182433] px-1.5 py-0.5 font-mono text-[10px] text-[#9EB0C3]">
                      {c.category}
                    </span>
                  </div>
                  {statusBadge(c.status)}
                </div>
                <p className="text-xs text-[#9EB0C3]">{c.body}</p>
                {c.adminNote && (
                  <div className="rounded-lg border border-[#DFC07A]/30 bg-[#DFC07A]/10 px-3 py-2 text-[11px] text-[#DFC07A]">
                    <strong>Admin Note:</strong> {c.adminNote}
                  </div>
                )}
                <div className="text-[10px] font-mono text-[#6B8098]">
                  {c.id} · {new Date(c.createdAt).toLocaleString()}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
