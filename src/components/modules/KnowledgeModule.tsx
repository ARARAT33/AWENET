import React, { useCallback, useEffect, useState } from "react";
import {
  BookOpen,
  CheckCircle2,
  Edit3,
  History,
  Plus,
  Search,
  ShieldCheck,
  X
} from "lucide-react";
import { useAwenet } from "../../context/AwenetContext";
import { apiRequest } from "../../core/api";
import { shortId } from "../../core/crypto";

interface SearchResult {
  kind: "site" | "knowledge" | "app" | "file" | "node" | "task" | "social" | "compute";
  id: string;
  title: string;
  subtitle: string;
  snippet: string;
  ownerId: string;
  cid?: string;
  url?: string;
  category: string;
  verified: boolean;
  updatedAt: number;
}

interface KnowledgeEntry {
  id: string;
  slug: string;
  title: string;
  summary: string;
  body: string;
  category: "Encyclopedia" | "Science" | "Education" | "Dataset" | "Archive" | "Media" | "Protocol";
  license: string;
  tags: string[];
  authorId: string;
  authorAlias: string;
  cid: string;
  version: number;
  createdAt: number;
  updatedAt: number;
}

interface KnowledgeRevision {
  id: string;
  version: number;
  title: string;
  cid: string;
  editorId: string;
  createdAt: number;
}

const CATEGORIES = ["All", "Encyclopedia", "Science", "Education", "Dataset", "Archive", "Media", "Protocol"] as const;
const SCOPES = ["all", "knowledge", "social", "compute", "sites", "apps", "files", "nodes", "tasks"] as const;

export function KnowledgeModule() {
  const { notify, setActiveModule, identity } = useAwenet();
  const [tab, setTab] = useState<"search" | "knowledge">("search");

  // Real cross-ecosystem search state
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<(typeof SCOPES)[number]>("all");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);

  // Decentralized Knowledge Network state
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>("All");
  const [entries, setEntries] = useState<KnowledgeEntry[]>([]);
  const [selected, setSelected] = useState<{ entry: KnowledgeEntry; revisions: KnowledgeRevision[] } | null>(null);
  const [verifyResult, setVerifyResult] = useState<{ valid: boolean; storedCid: string; recomputedCid: string } | null>(null);

  // Create / Revise modal
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [body, setBody] = useState("");
  const [entryCat, setEntryCat] = useState<KnowledgeEntry["category"]>("Encyclopedia");
  const [license, setLicense] = useState("CC-BY-4.0");
  const [tagsInput, setTagsInput] = useState("");
  const [saving, setSaving] = useState(false);

  const runSearch = useCallback(async (q: string, sc: string) => {
    setSearching(true);
    try {
      const res = await apiRequest<{ results: SearchResult[] }>(
        "GET",
        `/api/search?q=${encodeURIComponent(q)}&scope=${encodeURIComponent(sc)}&limit=30`
      );
      setResults(res.results || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Search failed.");
    } finally {
      setSearching(false);
    }
  }, [notify]);

  const loadKnowledge = useCallback(async () => {
    try {
      const qs = category !== "All" ? `?category=${encodeURIComponent(category)}` : "";
      const res = await apiRequest<{ entries: KnowledgeEntry[] }>("GET", `/api/knowledge${qs}`);
      setEntries(res.entries || []);
    } catch {
      // ignore
    }
  }, [category]);

  useEffect(() => {
    void runSearch("", "all");
  }, [runSearch]);

  useEffect(() => {
    void loadKnowledge();
  }, [loadKnowledge]);

  const openEntry = async (id: string) => {
    setVerifyResult(null);
    try {
      const res = await apiRequest<{ entry: KnowledgeEntry; revisions: KnowledgeRevision[] }>(
        "GET",
        `/api/knowledge/${encodeURIComponent(id)}`
      );
      setSelected(res);
      setTab("knowledge");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not load entry.");
    }
  };

  const handleVerifyEntry = async (id: string) => {
    try {
      const res = await apiRequest<{ valid: boolean; storedCid: string; recomputedCid: string }>(
        "GET",
        `/api/knowledge/${encodeURIComponent(id)}/verify`
      );
      setVerifyResult(res);
      notify(res.valid ? "SHA-256 CID verified intact." : "Integrity mismatch detected!");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Verification failed.");
    }
  };

  const openNewEditor = () => {
    setEditingId(null);
    setTitle("");
    setSummary("");
    setBody("");
    setEntryCat("Encyclopedia");
    setLicense("CC-BY-4.0");
    setTagsInput("");
    setEditorOpen(true);
  };

  const openReviseEditor = (entry: KnowledgeEntry) => {
    setEditingId(entry.id);
    setTitle(entry.title);
    setSummary(entry.summary);
    setBody(entry.body);
    setEntryCat(entry.category);
    setLicense(entry.license);
    setTagsInput(entry.tags.join(", "));
    setEditorOpen(true);
  };

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (title.trim().length < 3 || body.trim().length < 10) {
      return notify("Title (min 3 chars) and body (min 10 chars) are required.");
    }
    setSaving(true);
    try {
      const tags = tagsInput.split(",").map(t => t.trim()).filter(Boolean).slice(0, 12);
      if (editingId) {
        await apiRequest("PUT", `/api/knowledge/${encodeURIComponent(editingId)}`, {
          title: title.trim(),
          summary: summary.trim(),
          body: body.trim(),
          category: entryCat,
          license: license.trim() || "CC-BY-4.0",
          tags
        });
        notify("Published new immutable revision.");
        await openEntry(editingId);
      } else {
        const res = await apiRequest<{ id: string }>("POST", "/api/knowledge", {
          title: title.trim(),
          summary: summary.trim(),
          body: body.trim(),
          category: entryCat,
          license: license.trim() || "CC-BY-4.0",
          tags
        });
        notify("Published CID-verified knowledge entry.");
        await openEntry(res.id);
      }
      setEditorOpen(false);
      await Promise.all([loadKnowledge(), runSearch(query, scope)]);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to publish knowledge entry.");
    } finally {
      setSaving(false);
    }
  };

  const jumpResult = (r: SearchResult) => {
    if (r.kind === "knowledge") return void openEntry(r.id);
    if (r.kind === "site") return setActiveModule("browser");
    if (r.kind === "app") return setActiveModule("appstore");
    if (r.kind === "file") return setActiveModule("storage");
    if (r.kind === "node") return setActiveModule("meshnet");
    if (r.kind === "task") return setActiveModule("works");
    if (r.kind === "social") return setActiveModule("social");
    if (r.kind === "compute") return setActiveModule("compute");
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F3F7FC]">Search &amp; Knowledge Network</h1>
          <p className="mt-1 text-sm text-[#8FA2B7]">
            Real SQLite-backed search across AWENET sites, apps, files, nodes, tasks &amp; versioned CID-verified encyclopedia entries.
          </p>
        </div>
        <button
          type="button"
          onClick={openNewEditor}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#DFC07A] px-4 py-2 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296]"
        >
          <Plus className="h-3.5 w-3.5" />
          Publish Knowledge
        </button>
      </div>

      <div className="inline-flex rounded-xl border border-[#223042] bg-[#0D141D] p-1 gap-1">
        <button
          type="button"
          onClick={() => setTab("search")}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium ${
            tab === "search" ? "bg-[#1A2636] text-[#DFC07A]" : "text-[#9EB0C3]"
          }`}
        >
          <Search className="h-3.5 w-3.5" />
          Universal Search
        </button>
        <button
          type="button"
          onClick={() => setTab("knowledge")}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium ${
            tab === "knowledge" ? "bg-[#1A2636] text-[#DFC07A]" : "text-[#9EB0C3]"
          }`}
        >
          <BookOpen className="h-3.5 w-3.5" />
          Knowledge Base ({entries.length})
        </button>
      </div>

      {tab === "search" && (
        <div className="space-y-4">
          <form
            onSubmit={e => {
              e.preventDefault();
              void runSearch(query, scope);
            }}
            className="flex flex-wrap gap-2 rounded-xl border border-[#223042] bg-[#111924] p-3"
          >
            <input
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Search real sites, encyclopedia, apps, files, nodes, or WORKS tasks…"
              className="min-w-[200px] flex-1 rounded-lg border border-[#223042] bg-[#0A0F16] px-3.5 py-2 text-xs text-[#ECF1F7]"
            />
            <select
              value={scope}
              onChange={e => {
                const next = e.target.value as (typeof SCOPES)[number];
                setScope(next);
                void runSearch(query, next);
              }}
              className="rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
            >
              {SCOPES.map(s => (
                <option key={s} value={s}>{s.toUpperCase()}</option>
              ))}
            </select>
            <button
              type="submit"
              disabled={searching}
              className="rounded-lg bg-[#DFC07A] px-4 py-2 text-xs font-semibold text-[#0B1017] disabled:opacity-50"
            >
              {searching ? "Searching…" : "Search"}
            </button>
          </form>

          <div className="space-y-2.5">
            {results.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#243347] bg-[#111924] p-8 text-center text-xs text-[#8FA2B7]">
                No real network records matched{query ? ` "${query}"` : ""}. Zero fake results are shown — publish a site, app, file, or knowledge entry to index it live.
              </div>
            ) : (
              results.map(r => (
                <button
                  key={`${r.kind}:${r.id}`}
                  type="button"
                  onClick={() => jumpResult(r)}
                  className="flex w-full items-start justify-between gap-4 rounded-xl border border-[#223042] bg-[#111924] p-4 text-left hover:border-[#DFC07A]/45 transition-colors"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[10px] uppercase tracking-wider text-[#DFC07A]">{r.kind}</span>
                      <span className="text-sm font-semibold text-[#F3F7FC] truncate">{r.title}</span>
                      {r.verified && <CheckCircle2 className="h-3.5 w-3.5 text-[#4EC49F] shrink-0" />}
                    </div>
                    <div className="font-mono text-[11px] text-[#7E92A8] truncate">{r.subtitle}</div>
                    <p className="text-xs text-[#9EB0C3] line-clamp-2">{r.snippet}</p>
                  </div>
                  <div className="text-right shrink-0 text-[10px] font-mono text-[#7E92A8]">
                    <div>{shortId(r.ownerId, 6, 4)}</div>
                    {r.cid && <div className="mt-0.5 text-[#4EC49F]">{shortId(r.cid, 6, 4)}</div>}
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {tab === "knowledge" && (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-5">
            <div className="flex flex-wrap gap-1.5">
              {CATEGORIES.map(c => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCategory(c)}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] ${
                    category === c
                      ? "border-[#DFC07A] bg-[#1A2636] text-[#DFC07A]"
                      : "border-[#223042] bg-[#111924] text-[#8FA2B7]"
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>

            <div className="space-y-2">
              {entries.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#243347] bg-[#111924] p-6 text-center text-xs text-[#8FA2B7]">
                  No knowledge entries published in {category}. Click &ldquo;Publish Knowledge&rdquo; to create the first CID-verified article or dataset.
                </div>
              ) : (
                entries.map(item => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void openEntry(item.id)}
                    className={`w-full rounded-xl border p-3.5 text-left transition-colors ${
                      selected?.entry.id === item.id
                        ? "border-[#DFC07A]/60 bg-[#182433]"
                        : "border-[#223042] bg-[#111924] hover:border-[#32455D]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
                      <span className="text-[#DFC07A]">{item.category} · v{item.version}</span>
                      <span className="text-[#4EC49F]">{item.license}</span>
                    </div>
                    <div className="mt-1 text-sm font-semibold text-[#F3F7FC]">{item.title}</div>
                    <div className="mt-0.5 text-[11px] text-[#8FA2B7] line-clamp-2">{item.summary || item.body.slice(0, 110)}</div>
                  </button>
                ))
              )}
            </div>
          </div>

          <div className="lg:col-span-7">
            {selected ? (
              <article className="rounded-xl border border-[#223042] bg-[#111924] p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="font-mono text-[11px] text-[#DFC07A]">
                      {selected.entry.category} · Version {selected.entry.version} · {selected.entry.license}
                    </div>
                    <h2 className="mt-1 font-display text-xl font-bold text-[#F3F7FC]">{selected.entry.title}</h2>
                    <div className="mt-1 text-xs text-[#7E92A8]">
                      Author: {selected.entry.authorAlias} (<span className="font-mono">{shortId(selected.entry.authorId, 8, 4)}</span>)
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void handleVerifyEntry(selected.entry.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#4EC49F]/50 bg-[#0D141D] px-3 py-1.5 text-xs text-[#4EC49F]"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Verify CID
                    </button>
                    {(selected.entry.authorId === identity?.aweId || identity?.role === "founder") && (
                      <button
                        type="button"
                        onClick={() => openReviseEditor(selected.entry)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#DFC07A]/50 bg-[#0D141D] px-3 py-1.5 text-xs text-[#DFC07A]"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        New Revision
                      </button>
                    )}
                  </div>
                </div>

                <div className="rounded-lg border border-[#1E2C3D] bg-[#0D141D] p-2.5 font-mono text-[11px] text-[#8FA2B7] break-all">
                  CID: <span className="text-[#4EC49F]">{selected.entry.cid}</span>
                </div>

                {verifyResult && (
                  <div className={`rounded-lg border p-2.5 text-xs ${verifyResult.valid ? "border-[#4EC49F]/40 text-[#4EC49F]" : "border-rose-500/40 text-rose-400"}`}>
                    {verifyResult.valid ? "Verified OK — SHA-256 content hash matches stored CID exactly." : "CID mismatch detected!"}
                  </div>
                )}

                <div className="whitespace-pre-wrap text-sm leading-relaxed text-[#ECF1F7]">
                  {selected.entry.body}
                </div>

                <div className="border-t border-[#1E2C3D] pt-4 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#F3F7FC]">
                    <History className="h-3.5 w-3.5 text-[#DFC07A]" />
                    Append-Only Revision History ({selected.revisions.length})
                  </div>
                  <div className="space-y-1.5">
                    {selected.revisions.map(rev => (
                      <div key={rev.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#0D141D] px-3 py-2 text-[11px]">
                        <span className="font-mono text-[#DFC07A]">v{rev.version} · {rev.title}</span>
                        <span className="font-mono text-[#7E92A8]">{shortId(rev.cid, 8, 6)} · {new Date(rev.createdAt).toLocaleString()}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </article>
            ) : (
              <div className="rounded-xl border border-dashed border-[#243347] bg-[#111924] p-10 text-center text-xs text-[#8FA2B7]">
                Select any knowledge entry to inspect its content, verify its SHA-256 CID, and browse its immutable append-only revision history.
              </div>
            )}
          </div>
        </div>
      )}

      {editorOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <form onSubmit={handleSaveEntry} className="w-full max-w-2xl rounded-2xl border border-[#2B3C52] bg-[#111924] p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-[#F3F7FC]">
                {editingId ? "Publish New Knowledge Revision" : "Publish Knowledge Entry"}
              </h2>
              <button type="button" onClick={() => setEditorOpen(false)} aria-label="Close">
                <X className="h-4 w-4 text-[#8FA2B7]" />
              </button>
            </div>
            <input required value={title} onChange={e => setTitle(e.target.value)} placeholder="Title" className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-sm text-[#ECF1F7]" />
            <div className="grid gap-3 sm:grid-cols-2">
              <select value={entryCat} onChange={e => setEntryCat(e.target.value as KnowledgeEntry["category"])} className="rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]">
                {CATEGORIES.filter(c => c !== "All").map(c => <option key={c}>{c}</option>)}
              </select>
              <input value={license} onChange={e => setLicense(e.target.value)} placeholder="License (e.g. CC-BY-4.0, MIT)" className="rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]" />
            </div>
            <input value={summary} onChange={e => setSummary(e.target.value)} placeholder="Short summary (optional)" className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]" />
            <textarea required rows={8} value={body} onChange={e => setBody(e.target.value)} placeholder="Write article, research note, dataset schema, or educational lesson…" className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] p-3 text-xs text-[#ECF1F7]" />
            <input value={tagsInput} onChange={e => setTagsInput(e.target.value)} placeholder="Tags (comma-separated)" className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditorOpen(false)} className="rounded-lg border border-[#2B3C52] px-4 py-2 text-xs text-[#ECF1F7]">Cancel</button>
              <button type="submit" disabled={saving} className="rounded-lg bg-[#DFC07A] px-4 py-2 text-xs font-semibold text-[#0B1017] disabled:opacity-50">
                {saving ? "Publishing…" : editingId ? "Save Revision" : "Publish CID Entry"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
