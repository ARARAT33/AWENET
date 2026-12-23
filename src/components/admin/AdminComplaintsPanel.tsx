import React, { useCallback, useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Clock, MessageSquareWarning, RefreshCw, XCircle } from "lucide-react";
import { apiRequest } from "../../core/api";

interface AdminComplaint {
  id: string;
  authorId: string;
  authorAlias: string;
  authorUid: string;
  category: string;
  targetRef: string;
  subject: string;
  body: string;
  status: "open" | "under_review" | "resolved" | "declined";
  adminNote: string;
  createdAt: number;
}

export function AdminComplaintsPanel({
  notify,
  lang = "en"
}: {
  notify: (msg: string) => void;
  lang?: "en" | "hy";
}) {
  const isHy = lang === "hy";
  const [complaints, setComplaints] = useState<AdminComplaint[]>([]);
  const [summary, setSummary] = useState<Record<string, number>>({ open: 0, under_review: 0, resolved: 0, declined: 0, total: 0 });
  const [filter, setFilter] = useState<string>("");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const url = filter ? `/api/admin/complaints?status=${encodeURIComponent(filter)}` : "/api/admin/complaints";
      const res = await apiRequest<{ complaints: AdminComplaint[]; summary: Record<string, number> }>("GET", url);
      setComplaints(res.complaints || []);
      setSummary(res.summary || {});
      const nextNotes: Record<string, string> = {};
      for (const c of res.complaints || []) nextNotes[c.id] = c.adminNote || "";
      setNotes(nextNotes);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to load complaints.");
    } finally {
      setLoading(false);
    }
  }, [filter, notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const decide = async (id: string, status: AdminComplaint["status"]) => {
    setBusyId(id);
    try {
      await apiRequest("PATCH", `/api/admin/complaints/${encodeURIComponent(id)}`, {
        status,
        adminNote: (notes[id] || "").trim()
      });
      await load();
      notify(`Complaint marked "${status}".`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Update failed.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <MessageSquareWarning className="h-5 w-5 text-[#DFC07A]" />
            <div>
              <h2 className="font-display text-base font-bold text-[#F3F7FC]">
                {isHy ? "Օգտատերերի բողոքների հերթ (Հայեցողական)" : "Discretionary User Complaints Queue"}
              </h2>
              <p className="text-xs text-[#8FA2B7]">
                {isHy
                  ? "ADMIN-ը կարող է ուսումնասիրել, լուծել կամ մերժել ցանկացած բողոք՝ առանց 100% լուծման պարտավորության։"
                  : "Review user complaints and exercise full Founder discretion to review, resolve, or decline."}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-1.5 text-xs text-[#ECF1F7]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            {isHy ? "Թարմացնել" : "Refresh"}
          </button>
        </div>

        <div className="grid gap-3 grid-cols-2 sm:grid-cols-5">
          {[
            { k: "", label: isHy ? "Բոլորը" : "All", count: summary.total || 0 },
            { k: "open", label: isHy ? "Բաց" : "Open", count: summary.open || 0 },
            { k: "under_review", label: isHy ? "Քննվում է" : "Reviewing", count: summary.under_review || 0 },
            { k: "resolved", label: isHy ? "Լուծված" : "Resolved", count: summary.resolved || 0 },
            { k: "declined", label: isHy ? "Մերժված" : "Declined", count: summary.declined || 0 }
          ].map(item => (
            <button
              key={item.k || "all"}
              type="button"
              onClick={() => setFilter(item.k)}
              className={`rounded-xl border p-3 text-left transition-colors ${
                filter === item.k ? "border-[#DFC07A] bg-[#16202E]" : "border-[#223042] bg-[#0D141D]"
              }`}
            >
              <div className="text-[11px] text-[#8FA2B7]">{item.label}</div>
              <div className="mt-1 font-mono text-lg font-bold text-[#F3F7FC]">{item.count}</div>
            </button>
          ))}
        </div>

        <div className="space-y-3">
          {complaints.length === 0 ? (
            <div className="rounded-xl border border-[#1E2C3D] bg-[#0D141D] p-6 text-center text-xs text-[#7E92A8]">
              No complaints in this view.
            </div>
          ) : (
            complaints.map(c => (
              <div key={c.id} className="rounded-xl border border-[#223042] bg-[#0D141D] p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-[#F3F7FC]">{c.subject}</span>
                      <span className="rounded bg-[#182433] px-2 py-0.5 font-mono text-[10px] text-[#4EC49F]">
                        {c.category}
                      </span>
                      {c.targetRef && (
                        <span className="rounded bg-[#182433] px-2 py-0.5 font-mono text-[10px] text-[#DFC07A]">
                          ref: {c.targetRef}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-[11px] text-[#8FA2B7]">
                      From <strong>{c.authorAlias}</strong> (UID: <span className="font-mono">{c.authorUid || "—"}</span>) ·{" "}
                      {new Date(c.createdAt).toLocaleString()}
                    </div>
                  </div>
                  <span className="rounded-full border border-[#2B3C52] px-2.5 py-0.5 text-[11px] font-semibold text-[#ECF1F7]">
                    {c.status}
                  </span>
                </div>

                <p className="rounded-lg bg-[#0A0F16] p-3 text-xs leading-relaxed text-[#ECF1F7]">{c.body}</p>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    value={notes[c.id] || ""}
                    onChange={e => setNotes({ ...notes, [c.id]: e.target.value })}
                    placeholder="Admin discretionary response / note (optional)…"
                    className="min-w-[220px] flex-1 rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-1.5 text-xs text-[#ECF1F7]"
                  />
                  <button
                    type="button"
                    disabled={busyId === c.id}
                    onClick={() => void decide(c.id, "under_review")}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-amber-300"
                  >
                    <Clock className="h-3 w-3" /> Review
                  </button>
                  <button
                    type="button"
                    disabled={busyId === c.id}
                    onClick={() => void decide(c.id, "resolved")}
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300"
                  >
                    <CheckCircle2 className="h-3 w-3" /> Resolve
                  </button>
                  <button
                    type="button"
                    disabled={busyId === c.id}
                    onClick={() => void decide(c.id, "declined")}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-rose-300"
                  >
                    <XCircle className="h-3 w-3" /> Decline
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
