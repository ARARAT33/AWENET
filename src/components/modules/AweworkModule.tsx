import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Bold,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  CloudUpload,
  Code,
  Columns2,
  Copy,
  Download,
  FileText,
  Heading1,
  Heading2,
  Italic,
  List,
  ListOrdered,
  MoveDown,
  MoveUp,
  Play,
  Plus,
  Presentation,
  Quote,
  Save,
  Search,
  Table2,
  Trash2,
  Underline,
  X
} from "lucide-react";
import { useAwenet, type ServerDoc, type ServerTask } from "../../context/AwenetContext";
import { triggerFileDownload } from "../../core/crypto";
import {
  columnIndexToLabel,
  createDefaultSheet,
  createDefaultSlideDeck,
  createSlide,
  evaluateSheetCell,
  exportSlideDeckToHtml,
  getDocumentStats,
  htmlToBasicMarkdown,
  parseSheet,
  parseSlideDeck,
  plainTextToRichHtml,
  sanitizeRichHtml,
  sheetToCsv,
  type OfficeDocType,
  type SheetPayload,
  type SlideDeckPayload,
  type SlideLayout,
  type SlideTheme
} from "../../utils/officeFormat";

const SLIDE_THEME_STYLES: Record<
  SlideTheme,
  { label: string; bg: string; card: string; fg: string; muted: string; accent: string; border: string }
> = {
  "obsidian-gold": {
    label: "Obsidian Gold",
    bg: "#0A0F16",
    card: "#111924",
    fg: "#F3F7FC",
    muted: "#9EB0C3",
    accent: "#DFC07A",
    border: "#28384D"
  },
  "warm-ivory": {
    label: "Warm Ivory",
    bg: "#FFFBF9",
    card: "#FFFFFF",
    fg: "#231F20",
    muted: "#5C5253",
    accent: "#8F4F43",
    border: "#E8E1DF"
  },
  "nordic-slate": {
    label: "Nordic Slate",
    bg: "#0F172A",
    card: "#1E293B",
    fg: "#F8FAFC",
    muted: "#94A3B8",
    accent: "#38BDF8",
    border: "#334155"
  },
  "emerald-mesh": {
    label: "Emerald Mesh",
    bg: "#061412",
    card: "#0D2420",
    fg: "#ECFDF5",
    muted: "#94B8AE",
    accent: "#4EC49F",
    border: "#1F443C"
  }
};

export function AweworkModule() {
  const {
    docs,
    tasks,
    saveDoc,
    deleteDoc,
    saveTask,
    deleteTask,
    uploadTextAsFile,
    pendingEditorDocId,
    clearPendingEditorDocId,
    notify
  } = useAwenet();

  const [tab, setTab] = useState<"studio" | "tasks">("studio");
  const [filterQuery, setFilterQuery] = useState("");
  const [activeDocId, setActiveDocId] = useState<string | null>(null);
  const [docType, setDocType] = useState<OfficeDocType>("document");
  const [docTitle, setDocTitle] = useState("");
  const [docHtml, setDocHtml] = useState("");
  const [rawHtmlMode, setRawHtmlMode] = useState(false);

  // Slide Deck State
  const [deck, setDeck] = useState<SlideDeckPayload>(() => createDefaultSlideDeck("AWENET Presentation"));
  const [activeSlideIdx, setActiveSlideIdx] = useState(0);
  const [presenting, setPresenting] = useState(false);

  // Spreadsheet State
  const [sheet, setSheet] = useState<SheetPayload>(() => createDefaultSheet());
  const [selectedCell, setSelectedCell] = useState<{ r: number; c: number }>({ r: 0, c: 0 });

  const [saving, setSaving] = useState(false);
  const [replicating, setReplicating] = useState(false);

  // Tasks State
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskPriority, setNewTaskPriority] = useState<ServerTask["priority"]>("Normal");

  const editorRef = useRef<HTMLDivElement | null>(null);

  const loadDocIntoState = (doc: ServerDoc) => {
    const inferredType: OfficeDocType =
      doc.docType === "slides" || doc.docType === "sheet"
        ? doc.docType
        : doc.content.includes('"awenet-slides-v1"')
          ? "slides"
          : doc.content.includes('"awenet-sheet-v1"')
            ? "sheet"
            : "document";
    setActiveDocId(doc.id);
    setDocType(inferredType);
    setDocTitle(doc.title);

    if (inferredType === "slides") {
      setDeck(parseSlideDeck(doc.content));
      setActiveSlideIdx(0);
    } else if (inferredType === "sheet") {
      setSheet(parseSheet(doc.content));
      setSelectedCell({ r: 0, c: 0 });
    } else {
      const rich = plainTextToRichHtml(doc.content);
      setDocHtml(rich);
      if (editorRef.current && editorRef.current.innerHTML !== rich) {
        editorRef.current.innerHTML = rich;
      }
    }
  };

  useEffect(() => {
    if (pendingEditorDocId) {
      const target = docs.find(d => d.id === pendingEditorDocId);
      if (target) {
        setTab("studio");
        loadDocIntoState(target);
        clearPendingEditorDocId();
        return;
      }
    }
    if (!activeDocId && docs.length > 0) {
      loadDocIntoState(docs[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingEditorDocId, docs]);

  // Keep contentEditable synced when switching documents or toggling raw mode
  useEffect(() => {
    if (docType === "document" && !rawHtmlMode && editorRef.current) {
      if (editorRef.current.innerHTML !== docHtml) {
        editorRef.current.innerHTML = docHtml;
      }
    }
  }, [activeDocId, docType, rawHtmlMode, docHtml]);

  // Keyboard shortcuts during Slide Presentation Mode
  useEffect(() => {
    if (!presenting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPresenting(false);
      } else if (e.key === "ArrowRight" || e.key === " ") {
        e.preventDefault();
        setActiveSlideIdx(i => Math.min(deck.slides.length - 1, i + 1));
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setActiveSlideIdx(i => Math.max(0, i - 1));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [presenting, deck.slides.length]);

  const filteredDocs = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return docs;
    return docs.filter(d => d.title.toLowerCase().includes(q));
  }, [docs, filterQuery]);

  const docStats = useMemo(() => getDocumentStats(docHtml), [docHtml]);

  const serializeCurrentContent = (): string => {
    if (docType === "slides") return JSON.stringify(deck);
    if (docType === "sheet") return JSON.stringify(sheet);
    return sanitizeRichHtml(editorRef.current && !rawHtmlMode ? editorRef.current.innerHTML : docHtml);
  };

  const handleCreateNew = async (kind: OfficeDocType) => {
    const id = `doc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const defaultTitle =
      kind === "slides"
        ? "Untitled Presentation"
        : kind === "sheet"
          ? "Untitled Spreadsheet"
          : "Untitled Document";
    const initialContent =
      kind === "slides"
        ? JSON.stringify(createDefaultSlideDeck(defaultTitle))
        : kind === "sheet"
          ? JSON.stringify(createDefaultSheet())
          : "<h1>Untitled Document</h1><p>Start writing rich formatted notes, specifications, or announcements inside AWENET.</p>";

    setSaving(true);
    try {
      await saveDoc(id, defaultTitle, initialContent, kind, {});
      setTab("studio");
      loadDocIntoState({
        id,
        title: defaultTitle,
        content: initialContent,
        docType: kind,
        updatedAt: Date.now()
      });
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not create item.");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveCurrent = async () => {
    if (!activeDocId) return;
    setSaving(true);
    try {
      const payload = serializeCurrentContent();
      if (docType === "document") setDocHtml(payload);
      await saveDoc(activeDocId, docTitle.trim() || "Untitled", payload, docType, {});
    } catch (err) {
      notify(err instanceof Error ? err.message : "Save failed.");
    } finally {
      setSaving(false);
    }
  };

  const handleReplicateToNetworkFiles = async () => {
    const cleanTitle = (docTitle.trim() || "awenet-file").replace(/[^a-zA-Z0-9._-]+/g, "-");
    setReplicating(true);
    try {
      const payload = serializeCurrentContent();
      if (activeDocId) {
        await saveDoc(activeDocId, docTitle.trim() || "Untitled", payload, docType, {});
      }
      if (docType === "slides") {
        await uploadTextAsFile(`${cleanTitle}.aweslide.json`, payload, "application/json", 3);
      } else if (docType === "sheet") {
        await uploadTextAsFile(`${cleanTitle}.csv`, sheetToCsv(sheet), "text/csv;charset=utf-8", 3);
      } else {
        const htmlDoc = `<!doctype html><html><head><meta charset="utf-8"/><title>${docTitle.trim() || "Document"}</title></head><body>${payload}</body></html>`;
        await uploadTextAsFile(`${cleanTitle}.awedoc.html`, htmlDoc, "text/html;charset=utf-8", 3);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not replicate file to network servers.");
    } finally {
      setReplicating(false);
    }
  };

  const handleExportDownload = () => {
    const safeName = (docTitle.trim() || "awenet-export").replace(/[^a-zA-Z0-9._-]+/g, "-");
    if (docType === "slides") {
      triggerFileDownload(exportSlideDeckToHtml(docTitle || "Presentation", deck), `${safeName}-slides.html`, "text/html");
    } else if (docType === "sheet") {
      triggerFileDownload(sheetToCsv(sheet), `${safeName}.csv`, "text/csv");
    } else {
      const clean = serializeCurrentContent();
      triggerFileDownload(htmlToBasicMarkdown(clean), `${safeName}.md`, "text/markdown");
    }
  };

  const handleDeleteDoc = async (id: string) => {
    try {
      await deleteDoc(id);
      if (activeDocId === id) {
        setActiveDocId(null);
        setDocTitle("");
        setDocHtml("");
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : "Delete failed.");
    }
  };

  const execRichCmd = (cmd: string, value?: string) => {
    if (!editorRef.current) return;
    editorRef.current.focus();
    document.execCommand(cmd, false, value);
    setDocHtml(editorRef.current.innerHTML);
  };

  // Slide mutation helpers
  const currentSlide = deck.slides[activeSlideIdx] || deck.slides[0];
  const updateSlide = (patch: Partial<typeof currentSlide>) => {
    setDeck(prev => ({
      ...prev,
      slides: prev.slides.map((s, idx) => (idx === activeSlideIdx ? { ...s, ...patch } : s))
    }));
  };

  const addSlide = () => {
    const next = createSlide({ title: `Slide ${deck.slides.length + 1}`, layout: "bullets" });
    setDeck(prev => ({ ...prev, slides: [...prev.slides, next] }));
    setActiveSlideIdx(deck.slides.length);
  };

  const duplicateSlide = () => {
    if (!currentSlide) return;
    const copy = createSlide({ ...currentSlide, id: `sl_${Math.random().toString(36).slice(2, 8)}` });
    setDeck(prev => {
      const next = [...prev.slides];
      next.splice(activeSlideIdx + 1, 0, copy);
      return { ...prev, slides: next };
    });
    setActiveSlideIdx(activeSlideIdx + 1);
  };

  const moveSlide = (dir: -1 | 1) => {
    const target = activeSlideIdx + dir;
    if (target < 0 || target >= deck.slides.length) return;
    setDeck(prev => {
      const next = [...prev.slides];
      const [item] = next.splice(activeSlideIdx, 1);
      next.splice(target, 0, item);
      return { ...prev, slides: next };
    });
    setActiveSlideIdx(target);
  };

  const removeSlide = () => {
    if (deck.slides.length <= 1) {
      notify("A presentation needs at least 1 slide.");
      return;
    }
    setDeck(prev => ({
      ...prev,
      slides: prev.slides.filter((_, idx) => idx !== activeSlideIdx)
    }));
    setActiveSlideIdx(i => Math.max(0, i - 1));
  };

  // Spreadsheet mutation helpers
  const updateCell = (r: number, c: number, val: string) => {
    setSheet(prev => ({
      ...prev,
      rows: prev.rows.map((row, rIdx) => (rIdx === r ? row.map((cell, cIdx) => (cIdx === c ? val : cell)) : row))
    }));
  };

  const addSheetRow = () => {
    setSheet(prev => ({
      ...prev,
      rows: [...prev.rows, Array(prev.columns.length).fill("")]
    }));
  };

  const addSheetCol = () => {
    setSheet(prev => {
      const nextIdx = prev.columns.length;
      return {
        ...prev,
        columns: [...prev.columns, columnIndexToLabel(nextIdx)],
        rows: prev.rows.map(r => [...r, ""])
      };
    });
  };

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim()) return;
    try {
      await saveTask({
        id: `task_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        title: newTaskTitle.trim(),
        description: "",
        status: "todo",
        priority: newTaskPriority
      });
      setNewTaskTitle("");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not create task.");
    }
  };

  const cycleStatus = async (task: ServerTask) => {
    const next: ServerTask["status"] =
      task.status === "todo" ? "in_progress" : task.status === "in_progress" ? "done" : "todo";
    await saveTask({
      id: task.id,
      title: task.title,
      description: task.description,
      status: next,
      priority: task.priority
    });
  };

  const themeColors = SLIDE_THEME_STYLES[deck.theme] || SLIDE_THEME_STYLES["obsidian-gold"];

  const renderSlidePreview = (slide: typeof currentSlide, compact = false) => {
    if (!slide) return null;
    return (
      <div
        className={`flex h-full w-full flex-col justify-center rounded-xl border p-6 transition-colors ${
          compact ? "p-3 text-[10px]" : "sm:p-10"
        }`}
        style={{
          backgroundColor: themeColors.card,
          color: themeColors.fg,
          borderColor: themeColors.border
        }}
      >
        {slide.layout === "cover" && (
          <div className="text-center space-y-2">
            <h2
              className={`font-display font-bold leading-tight ${compact ? "text-xs" : "text-2xl sm:text-3xl"}`}
              style={{ color: themeColors.accent }}
            >
              {slide.title || "Presentation Title"}
            </h2>
            {slide.subtitle && (
              <p className={compact ? "text-[9px]" : "text-sm sm:text-base"} style={{ color: themeColors.muted }}>
                {slide.subtitle}
              </p>
            )}
          </div>
        )}

        {slide.layout === "bullets" && (
          <div className="space-y-3">
            <div>
              <h2 className={`font-display font-bold ${compact ? "text-xs" : "text-xl sm:text-2xl"}`}>
                {slide.title || "Slide Title"}
              </h2>
              {slide.subtitle && (
                <p className={compact ? "text-[9px]" : "text-xs sm:text-sm"} style={{ color: themeColors.muted }}>
                  {slide.subtitle}
                </p>
              )}
            </div>
            <ul className={`list-disc pl-5 space-y-1.5 ${compact ? "text-[9px]" : "text-sm sm:text-base"}`}>
              {slide.bullets.map((b, i) => (
                <li key={i}>{b}</li>
              ))}
            </ul>
          </div>
        )}

        {slide.layout === "two-col" && (
          <div className="space-y-3">
            <div>
              <h2 className={`font-display font-bold ${compact ? "text-xs" : "text-xl sm:text-2xl"}`}>
                {slide.title || "Comparison"}
              </h2>
              {slide.subtitle && (
                <p className={compact ? "text-[9px]" : "text-xs sm:text-sm"} style={{ color: themeColors.muted }}>
                  {slide.subtitle}
                </p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg border p-3" style={{ borderColor: themeColors.border }}>
                <div className={`font-semibold mb-1 ${compact ? "text-[9px]" : "text-sm"}`} style={{ color: themeColors.accent }}>
                  {slide.leftHeading}
                </div>
                <div className={compact ? "text-[8px]" : "text-xs leading-relaxed"} style={{ color: themeColors.muted }}>
                  {slide.leftBody}
                </div>
              </div>
              <div className="rounded-lg border p-3" style={{ borderColor: themeColors.border }}>
                <div className={`font-semibold mb-1 ${compact ? "text-[9px]" : "text-sm"}`} style={{ color: themeColors.accent }}>
                  {slide.rightHeading}
                </div>
                <div className={compact ? "text-[8px]" : "text-xs leading-relaxed"} style={{ color: themeColors.muted }}>
                  {slide.rightBody}
                </div>
              </div>
            </div>
          </div>
        )}

        {slide.layout === "metric" && (
          <div className="space-y-2">
            <h2 className={`font-display font-bold ${compact ? "text-xs" : "text-xl sm:text-2xl"}`}>
              {slide.title || "Key Metric"}
            </h2>
            {slide.subtitle && (
              <p className={compact ? "text-[9px]" : "text-xs sm:text-sm"} style={{ color: themeColors.muted }}>
                {slide.subtitle}
              </p>
            )}
            <div
              className={`font-display font-extrabold tabular-nums pt-2 ${compact ? "text-base" : "text-4xl sm:text-5xl"}`}
              style={{ color: themeColors.accent }}
            >
              {slide.metricValue}
            </div>
            <div className={compact ? "text-[9px]" : "text-sm"} style={{ color: themeColors.muted }}>
              {slide.metricLabel}
            </div>
          </div>
        )}

        {slide.layout === "quote" && (
          <div className="space-y-3 border-l-4 pl-5" style={{ borderColor: themeColors.accent }}>
            <blockquote className={`font-display italic leading-snug ${compact ? "text-xs" : "text-xl sm:text-2xl"}`}>
              &ldquo;{slide.title || "Insight quote"}&rdquo;
            </blockquote>
            <div className={compact ? "text-[9px]" : "text-sm"} style={{ color: themeColors.muted }}>
              — {slide.quoteAuthor || "AWENET"}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F3F7FC]">AWENET Office &amp; Studio</h1>
          <p className="mt-1 text-sm text-[#8FA2B7]">
            Create and edit rich documents, interactive slide decks, formulas-enabled spreadsheets, and workspace tasks —
            saved in SQLite or replicated across network servers.
          </p>
        </div>
        <div className="inline-flex rounded-lg border border-[#223042] bg-[#111924] p-1">
          <button
            type="button"
            onClick={() => setTab("studio")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${
              tab === "studio" ? "bg-[#1A2636] text-[#DFC07A]" : "text-[#A7B7C8]"
            }`}
          >
            <FileText className="h-3.5 w-3.5" />
            Docs, Slides &amp; Sheets ({docs.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("tasks")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${
              tab === "tasks" ? "bg-[#1A2636] text-[#DFC07A]" : "text-[#A7B7C8]"
            }`}
          >
            <CheckSquare className="h-3.5 w-3.5" />
            Tasks ({tasks.length})
          </button>
        </div>
      </div>

      {tab === "studio" ? (
        <div className="grid min-h-[540px] gap-4 lg:grid-cols-[268px_1fr]">
          {/* Left Document / Slide / Sheet Sidebar */}
          <div className="rounded-xl border border-[#223042] bg-[#111924] p-3.5 space-y-3 h-fit">
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleCreateNew("document")}
                className="flex flex-col items-center justify-center gap-1 rounded-lg bg-[#DFC07A] py-2 text-[11px] font-semibold text-[#0B1017] hover:bg-[#ECD294]"
              >
                <FileText className="h-3.5 w-3.5" />
                <span>+ Doc</span>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleCreateNew("slides")}
                className="flex flex-col items-center justify-center gap-1 rounded-lg border border-[#2B3C52] bg-[#0D141D] py-2 text-[11px] font-semibold text-[#ECF1F7] hover:border-[#DFC07A]/60"
              >
                <Presentation className="h-3.5 w-3.5 text-[#DFC07A]" />
                <span>+ Slides</span>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleCreateNew("sheet")}
                className="flex flex-col items-center justify-center gap-1 rounded-lg border border-[#2B3C52] bg-[#0D141D] py-2 text-[11px] font-semibold text-[#ECF1F7] hover:border-[#4EC49F]/60"
              >
                <Table2 className="h-3.5 w-3.5 text-[#4EC49F]" />
                <span>+ Sheet</span>
              </button>
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6B8098]" />
              <input
                value={filterQuery}
                onChange={e => setFilterQuery(e.target.value)}
                placeholder="Search workspace files…"
                className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] py-1.5 pl-8 pr-2.5 text-xs text-[#ECF1F7] focus:border-[#DFC07A] focus:outline-none"
              />
            </div>

            <div className="space-y-1 max-h-[420px] overflow-y-auto">
              {filteredDocs.map(doc => {
                const kind: OfficeDocType =
                  doc.docType === "slides" || doc.docType === "sheet" ? doc.docType : "document";
                const Icon = kind === "slides" ? Presentation : kind === "sheet" ? Table2 : FileText;
                const active = doc.id === activeDocId;
                return (
                  <div
                    key={doc.id}
                    className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs transition-colors ${
                      active ? "bg-[#1A2636] text-[#DFC07A]" : "text-[#A7B7C8] hover:bg-[#141E2B]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => loadDocIntoState(doc)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{doc.title}</span>
                        <span className="block text-[10px] text-[#7E92A8] capitalize">
                          {kind} · {new Date(doc.updatedAt).toLocaleDateString()}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteDoc(doc.id)}
                      aria-label={`Delete ${doc.title}`}
                      className="shrink-0 text-[#7E92A8] hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
              {filteredDocs.length === 0 && (
                <p className="py-8 text-center text-xs text-[#7E92A8]">
                  No workspace files yet. Create a Document, Slide Deck, or Spreadsheet above.
                </p>
              )}
            </div>
          </div>

          {/* Right Main Editor Surface */}
          <div className="flex flex-col rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-4">
            {activeDocId ? (
              <>
                {/* Top Action Bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E2C3D] pb-3.5">
                  <div className="flex min-w-[200px] flex-1 items-center gap-2.5">
                    <input
                      value={docTitle}
                      onChange={e => setDocTitle(e.target.value)}
                      placeholder="Title…"
                      aria-label="Document title"
                      className="w-full bg-transparent font-display text-xl font-bold text-[#F3F7FC] focus:outline-none"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {docType === "slides" && (
                      <button
                        type="button"
                        onClick={() => setPresenting(true)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#4EC49F] px-3.5 py-2 text-xs font-semibold text-[#081216] hover:opacity-90 whitespace-nowrap"
                      >
                        <Play className="h-3.5 w-3.5" />
                        Present
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleExportDownload}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#2B3C52] bg-[#0D141D] px-3 py-2 text-xs font-medium text-[#ECF1F7] hover:border-[#DFC07A]/60 whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Export
                    </button>
                    <button
                      type="button"
                      disabled={replicating}
                      onClick={() => void handleReplicateToNetworkFiles()}
                      title="Save a copy replicated across multiple AWENET storage servers"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#2B3C52] bg-[#0D141D] px-3 py-2 text-xs font-medium text-[#ECF1F7] hover:border-[#4EC49F]/60 disabled:opacity-50 whitespace-nowrap"
                    >
                      <CloudUpload className="h-3.5 w-3.5 text-[#4EC49F]" />
                      {replicating ? "Replicating…" : "Save to Files"}
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSaveCurrent()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#DFC07A] px-4 py-2 text-xs font-semibold text-[#0B1017] hover:bg-[#ECD294] disabled:opacity-60 whitespace-nowrap"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {saving ? "Saving…" : "Save"}
                    </button>
                  </div>
                </div>

                {/* 1. RICH DOCUMENT EDITOR */}
                {docType === "document" && (
                  <div className="flex flex-1 flex-col space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#1E2C3D] bg-[#0D141D] px-2.5 py-1.5">
                      <div className="flex flex-wrap items-center gap-1">
                        {[
                          { icon: Heading1, label: "Heading 1", fn: () => execRichCmd("formatBlock", "H1") },
                          { icon: Heading2, label: "Heading 2", fn: () => execRichCmd("formatBlock", "H2") },
                          { icon: Bold, label: "Bold", fn: () => execRichCmd("bold") },
                          { icon: Italic, label: "Italic", fn: () => execRichCmd("italic") },
                          { icon: Underline, label: "Underline", fn: () => execRichCmd("underline") },
                          { icon: List, label: "Bullet List", fn: () => execRichCmd("insertUnorderedList") },
                          { icon: ListOrdered, label: "Numbered List", fn: () => execRichCmd("insertOrderedList") },
                          { icon: Quote, label: "Blockquote", fn: () => execRichCmd("formatBlock", "BLOCKQUOTE") }
                        ].map(btn => {
                          const Icon = btn.icon;
                          return (
                            <button
                              key={btn.label}
                              type="button"
                              disabled={rawHtmlMode}
                              title={btn.label}
                              aria-label={btn.label}
                              onMouseDown={e => {
                                e.preventDefault();
                                btn.fn();
                              }}
                              className="inline-flex h-7 w-7 items-center justify-center rounded text-[#A7B7C8] hover:bg-[#192434] hover:text-[#DFC07A] disabled:opacity-40"
                            >
                              <Icon className="h-3.5 w-3.5" />
                            </button>
                          );
                        })}
                        <button
                          type="button"
                          disabled={rawHtmlMode}
                          onMouseDown={e => {
                            e.preventDefault();
                            execRichCmd("insertHTML", "<hr/>");
                          }}
                          className="rounded px-2 py-1 text-[11px] font-medium text-[#A7B7C8] hover:bg-[#192434] hover:text-[#DFC07A] disabled:opacity-40"
                        >
                          Divider
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (!rawHtmlMode && editorRef.current) {
                            setDocHtml(sanitizeRichHtml(editorRef.current.innerHTML));
                          }
                          setRawHtmlMode(v => !v);
                        }}
                        className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-[#8FA2B7] hover:text-[#DFC07A]"
                      >
                        <Code className="h-3.5 w-3.5" />
                        {rawHtmlMode ? "Visual Editor" : "HTML Source"}
                      </button>
                    </div>

                    {rawHtmlMode ? (
                      <textarea
                        value={docHtml}
                        onChange={e => setDocHtml(e.target.value)}
                        className="min-h-[380px] flex-1 resize-y rounded-lg border border-[#1E2C3D] bg-[#0A0F16] p-4 font-mono text-xs leading-relaxed text-[#ECF1F7] focus:border-[#DFC07A] focus:outline-none"
                      />
                    ) : (
                      <div
                        ref={editorRef}
                        contentEditable
                        suppressContentEditableWarning
                        onInput={e => setDocHtml((e.currentTarget as HTMLDivElement).innerHTML)}
                        aria-label="Rich document editor"
                        className="min-h-[380px] flex-1 rounded-lg border border-[#1E2C3D] bg-[#0A0F16] p-5 text-sm leading-relaxed text-[#ECF1F7] focus:border-[#DFC07A] focus:outline-none [&_h1]:font-display [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:mb-3 [&_h2]:font-display [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:mt-4 [&_h2]:mb-2 [&_p]:mb-2.5 [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:mb-3 [&_ol]:list-decimal [&_ol]:pl-6 [&_ol]:mb-3 [&_blockquote]:border-l-2 [&_blockquote]:border-[#DFC07A] [&_blockquote]:pl-4 [&_blockquote]:italic [&_blockquote]:text-[#9EB0C3]"
                      />
                    )}

                    <div className="flex items-center justify-between text-[11px] text-[#7E92A8] tabular-nums">
                      <span>
                        {docStats.words} words · {docStats.chars} characters · ~{docStats.readingMinutes} min read
                      </span>
                      <span>Auto-sanitized rich HTML · Safe across dark &amp; light themes</span>
                    </div>
                  </div>
                )}

                {/* 2. SLIDE DECK STUDIO */}
                {docType === "slides" && currentSlide && (
                  <div className="space-y-4">
                    {/* Deck Theme & Slide Strip */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#1E2C3D] bg-[#0D141D] px-3 py-2 text-xs">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[#8FA2B7]">Deck Theme:</span>
                        {(Object.keys(SLIDE_THEME_STYLES) as SlideTheme[]).map(tKey => (
                          <button
                            key={tKey}
                            type="button"
                            onClick={() => setDeck(prev => ({ ...prev, theme: tKey }))}
                            className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${
                              deck.theme === tKey
                                ? "bg-[#DFC07A] text-[#0B1017]"
                                : "border border-[#223042] text-[#A7B7C8]"
                            }`}
                          >
                            {SLIDE_THEME_STYLES[tKey].label}
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={addSlide}
                          className="inline-flex items-center gap-1 rounded-md bg-[#192434] px-2.5 py-1 text-[11px] font-medium text-[#DFC07A] hover:bg-[#223042]"
                        >
                          <Plus className="h-3 w-3" /> Add Slide
                        </button>
                        <button
                          type="button"
                          onClick={duplicateSlide}
                          title="Duplicate current slide"
                          className="inline-flex items-center gap-1 rounded-md border border-[#223042] px-2 py-1 text-[11px] text-[#A7B7C8] hover:text-[#ECF1F7]"
                        >
                          <Copy className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveSlide(-1)}
                          disabled={activeSlideIdx === 0}
                          title="Move slide left"
                          className="rounded-md border border-[#223042] p-1 text-[#A7B7C8] disabled:opacity-40"
                        >
                          <MoveUp className="h-3 w-3 -rotate-90" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveSlide(1)}
                          disabled={activeSlideIdx === deck.slides.length - 1}
                          title="Move slide right"
                          className="rounded-md border border-[#223042] p-1 text-[#A7B7C8] disabled:opacity-40"
                        >
                          <MoveDown className="h-3 w-3 -rotate-90" />
                        </button>
                        <button
                          type="button"
                          onClick={removeSlide}
                          title="Delete slide"
                          className="rounded-md border border-[#223042] p-1 text-[#7E92A8] hover:text-rose-400"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>

                    {/* Slide Selector Thumbnails */}
                    <div className="flex gap-2.5 overflow-x-auto pb-1">
                      {deck.slides.map((sl, idx) => (
                        <button
                          key={sl.id}
                          type="button"
                          onClick={() => setActiveSlideIdx(idx)}
                          className={`w-40 shrink-0 rounded-lg border p-1.5 text-left transition-colors ${
                            idx === activeSlideIdx
                              ? "border-[#DFC07A] bg-[#192434]"
                              : "border-[#223042] bg-[#0D141D] opacity-80 hover:opacity-100"
                          }`}
                        >
                          <div className="mb-1 flex items-center justify-between text-[10px] text-[#8FA2B7] tabular-nums">
                            <span>Slide {idx + 1}</span>
                            <span className="capitalize">{sl.layout}</span>
                          </div>
                          <div className="h-20 overflow-hidden pointer-events-none">
                            {renderSlidePreview(sl, true)}
                          </div>
                        </button>
                      ))}
                    </div>

                    {/* Live 16:9 Canvas + Field Inspector */}
                    <div className="grid gap-4 xl:grid-cols-12">
                      <div className="xl:col-span-7 aspect-video">
                        {renderSlidePreview(currentSlide, false)}
                      </div>

                      <div className="xl:col-span-5 rounded-xl border border-[#223042] bg-[#0D141D] p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-[#F3F7FC]">
                            Edit Slide {activeSlideIdx + 1} of {deck.slides.length}
                          </span>
                          <span className="text-[11px] text-[#7E92A8]">Layout</span>
                        </div>

                        <div className="grid grid-cols-5 gap-1">
                          {(
                            [
                              { id: "cover", label: "Cover" },
                              { id: "bullets", label: "Bullets" },
                              { id: "two-col", label: "2-Col" },
                              { id: "metric", label: "Metric" },
                              { id: "quote", label: "Quote" }
                            ] as Array<{ id: SlideLayout; label: string }>
                          ).map(lay => (
                            <button
                              key={lay.id}
                              type="button"
                              onClick={() => updateSlide({ layout: lay.id })}
                              className={`rounded-md py-1.5 text-[11px] font-medium ${
                                currentSlide.layout === lay.id
                                  ? "bg-[#DFC07A] text-[#0B1017]"
                                  : "border border-[#223042] text-[#A7B7C8]"
                              }`}
                            >
                              {lay.label}
                            </button>
                          ))}
                        </div>

                        <div>
                          <label className="mb-1 block text-[11px] text-[#8FA2B7]">
                            {currentSlide.layout === "quote" ? "Quote Text" : "Slide Title"}
                          </label>
                          <input
                            value={currentSlide.title}
                            onChange={e => updateSlide({ title: e.target.value })}
                            className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-1.5 text-xs text-[#ECF1F7]"
                          />
                        </div>

                        {currentSlide.layout !== "quote" && (
                          <div>
                            <label className="mb-1 block text-[11px] text-[#8FA2B7]">Subtitle</label>
                            <input
                              value={currentSlide.subtitle}
                              onChange={e => updateSlide({ subtitle: e.target.value })}
                              className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-1.5 text-xs text-[#ECF1F7]"
                            />
                          </div>
                        )}

                        {currentSlide.layout === "bullets" && (
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between text-[11px] text-[#8FA2B7]">
                              <span>Bullet Points (one per line)</span>
                            </div>
                            <textarea
                              rows={4}
                              value={currentSlide.bullets.join("\n")}
                              onChange={e =>
                                updateSlide({ bullets: e.target.value.split("\n") })
                              }
                              className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] p-2.5 text-xs text-[#ECF1F7]"
                            />
                          </div>
                        )}

                        {currentSlide.layout === "two-col" && (
                          <div className="grid grid-cols-2 gap-2">
                            <div className="space-y-1">
                              <input
                                value={currentSlide.leftHeading}
                                onChange={e => updateSlide({ leftHeading: e.target.value })}
                                placeholder="Left heading"
                                className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-1 text-xs text-[#ECF1F7]"
                              />
                              <textarea
                                rows={3}
                                value={currentSlide.leftBody}
                                onChange={e => updateSlide({ leftBody: e.target.value })}
                                className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] p-2 text-xs text-[#ECF1F7]"
                              />
                            </div>
                            <div className="space-y-1">
                              <input
                                value={currentSlide.rightHeading}
                                onChange={e => updateSlide({ rightHeading: e.target.value })}
                                placeholder="Right heading"
                                className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-1 text-xs text-[#ECF1F7]"
                              />
                              <textarea
                                rows={3}
                                value={currentSlide.rightBody}
                                onChange={e => updateSlide({ rightBody: e.target.value })}
                                className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] p-2 text-xs text-[#ECF1F7]"
                              />
                            </div>
                          </div>
                        )}

                        {currentSlide.layout === "metric" && (
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="mb-1 block text-[11px] text-[#8FA2B7]">Metric Value</label>
                              <input
                                value={currentSlide.metricValue}
                                onChange={e => updateSlide({ metricValue: e.target.value })}
                                className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-1.5 font-mono text-xs text-[#DFC07A]"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-[11px] text-[#8FA2B7]">Metric Caption</label>
                              <input
                                value={currentSlide.metricLabel}
                                onChange={e => updateSlide({ metricLabel: e.target.value })}
                                className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-1.5 text-xs text-[#ECF1F7]"
                              />
                            </div>
                          </div>
                        )}

                        {currentSlide.layout === "quote" && (
                          <div>
                            <label className="mb-1 block text-[11px] text-[#8FA2B7]">Attribution</label>
                            <input
                              value={currentSlide.quoteAuthor}
                              onChange={e => updateSlide({ quoteAuthor: e.target.value })}
                              className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-1.5 text-xs text-[#ECF1F7]"
                            />
                          </div>
                        )}

                        <div>
                          <label className="mb-1 block text-[11px] text-[#8FA2B7]">Speaker Notes</label>
                          <input
                            value={currentSlide.notes}
                            onChange={e => updateSlide({ notes: e.target.value })}
                            placeholder="Optional presenter cues…"
                            className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-1.5 text-xs text-[#ECF1F7]"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* 3. SPREADSHEET / DATA GRID */}
                {docType === "sheet" && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#1E2C3D] bg-[#0D141D] px-3 py-2 text-xs">
                      <div className="flex items-center gap-2 flex-1 min-w-[220px]">
                        <span className="font-mono font-semibold text-[#DFC07A] shrink-0">
                          {columnIndexToLabel(selectedCell.c)}
                          {selectedCell.r + 1}
                        </span>
                        <input
                          value={sheet.rows[selectedCell.r]?.[selectedCell.c] ?? ""}
                          onChange={e => updateCell(selectedCell.r, selectedCell.c, e.target.value)}
                          placeholder="Enter value or formula like =SUM(B1:B3) or =AVG(E1:E3)"
                          className="w-full rounded border border-[#223042] bg-[#0A0F16] px-2.5 py-1 font-mono text-xs text-[#ECF1F7] focus:border-[#DFC07A] focus:outline-none"
                        />
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={addSheetRow}
                          className="inline-flex items-center gap-1 rounded border border-[#223042] px-2.5 py-1 text-[11px] text-[#ECF1F7] hover:border-[#DFC07A]/60"
                        >
                          <Plus className="h-3 w-3" /> Row
                        </button>
                        <button
                          type="button"
                          onClick={addSheetCol}
                          className="inline-flex items-center gap-1 rounded border border-[#223042] px-2.5 py-1 text-[11px] text-[#ECF1F7] hover:border-[#4EC49F]/60"
                        >
                          <Columns2 className="h-3 w-3" /> Column
                        </button>
                      </div>
                    </div>

                    <div className="overflow-x-auto rounded-lg border border-[#223042] bg-[#0A0F16]">
                      <table className="w-full border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-[#223042] bg-[#0D141D]">
                            <th className="w-10 border-r border-[#223042] px-2 py-2 text-center font-mono text-[10px] text-[#7E92A8]">
                              #
                            </th>
                            {sheet.columns.map((colTitle, cIdx) => (
                              <th key={cIdx} className="min-w-[120px] border-r border-[#223042] p-0">
                                <div className="flex items-center gap-1 px-2 py-1.5">
                                  <span className="font-mono text-[10px] text-[#DFC07A]">
                                    {columnIndexToLabel(cIdx)}
                                  </span>
                                  <input
                                    value={colTitle}
                                    onChange={e =>
                                      setSheet(prev => ({
                                        ...prev,
                                        columns: prev.columns.map((c, i) => (i === cIdx ? e.target.value : c))
                                      }))
                                    }
                                    className="w-full bg-transparent text-xs font-semibold text-[#ECF1F7] focus:outline-none"
                                  />
                                </div>
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#1E2C3D]">
                          {sheet.rows.map((row, rIdx) => (
                            <tr key={rIdx}>
                              <td className="border-r border-[#223042] bg-[#0D141D] px-2 py-1.5 text-center font-mono text-[11px] text-[#7E92A8] tabular-nums">
                                {rIdx + 1}
                              </td>
                              {sheet.columns.map((_, cIdx) => {
                                const rawVal = row[cIdx] ?? "";
                                const isSelected = selectedCell.r === rIdx && selectedCell.c === cIdx;
                                const evaluated = evaluateSheetCell(rawVal, sheet, rIdx, cIdx);
                                return (
                                  <td
                                    key={cIdx}
                                    className={`border-r border-[#1E2C3D] p-0 ${
                                      isSelected ? "ring-1 ring-inset ring-[#DFC07A]" : ""
                                    }`}
                                  >
                                    <input
                                      value={isSelected ? rawVal : evaluated.display}
                                      onFocus={() => setSelectedCell({ r: rIdx, c: cIdx })}
                                      onChange={e => updateCell(rIdx, cIdx, e.target.value)}
                                      className={`w-full bg-transparent px-2.5 py-2 text-xs focus:outline-none ${
                                        rawVal.startsWith("=") && !isSelected
                                          ? "font-mono text-[#4EC49F] tabular-nums"
                                          : evaluated.numeric !== null
                                            ? "font-mono text-[#ECF1F7] tabular-nums"
                                            : "text-[#ECF1F7]"
                                      }`}
                                    />
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <p className="text-[11px] text-[#7E92A8]">
                      Supports formulas: <span className="font-mono text-[#ECF1F7]">=SUM(B1:B3)</span>,{" "}
                      <span className="font-mono text-[#ECF1F7]">=AVG(B1:B3)</span>,{" "}
                      <span className="font-mono text-[#ECF1F7]">=MIN(...)</span>,{" "}
                      <span className="font-mono text-[#ECF1F7]">=MAX(...)</span>,{" "}
                      <span className="font-mono text-[#ECF1F7]">=COUNT(...)</span>, and cell math like{" "}
                      <span className="font-mono text-[#ECF1F7]">=B1*C1</span>.
                    </p>
                  </div>
                )}
              </>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center py-16 text-center space-y-4">
                <Presentation className="h-9 w-9 text-[#4B5F77]" />
                <div>
                  <p className="text-sm font-semibold text-[#F3F7FC]">AWENET In-App Office</p>
                  <p className="mt-1 text-xs text-[#8FA2B7]">
                    Start a Rich Document, interactive Slide Deck, or Formula Spreadsheet directly inside AWENET.
                  </p>
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCreateNew("document")}
                    className="rounded-lg bg-[#DFC07A] px-3.5 py-2 text-xs font-semibold text-[#0B1017]"
                  >
                    New Document
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCreateNew("slides")}
                    className="rounded-lg border border-[#2B3C52] bg-[#0D141D] px-3.5 py-2 text-xs font-semibold text-[#ECF1F7]"
                  >
                    New Slide Deck
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCreateNew("sheet")}
                    className="rounded-lg border border-[#2B3C52] bg-[#0D141D] px-3.5 py-2 text-xs font-semibold text-[#ECF1F7]"
                  >
                    New Spreadsheet
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* TASKS KANBAN TAB */
        <div className="space-y-4">
          <form onSubmit={handleAddTask} className="flex flex-wrap items-center gap-2 rounded-xl border border-[#223042] bg-[#111924] p-3">
            <input
              value={newTaskTitle}
              onChange={e => setNewTaskTitle(e.target.value)}
              placeholder="Add a persistent workspace task…"
              className="flex-1 min-w-[220px] rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-sm text-[#ECF1F7] focus:border-[#DFC07A] focus:outline-none"
            />
            <select
              value={newTaskPriority}
              onChange={e => setNewTaskPriority(e.target.value as ServerTask["priority"])}
              className="rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
            >
              <option value="Low">Low Priority</option>
              <option value="Normal">Normal</option>
              <option value="High">High Priority</option>
            </select>
            <button
              type="submit"
              className="rounded-lg bg-[#DFC07A] px-4 py-2 text-xs font-semibold text-[#0B1017] hover:bg-[#ECD294]"
            >
              Add Task
            </button>
          </form>

          <div className="grid gap-4 md:grid-cols-3">
            {(["todo", "in_progress", "done"] as const).map(col => {
              const items = tasks.filter(t => t.status === col);
              const title = col === "todo" ? "To Do" : col === "in_progress" ? "In Progress" : "Completed";
              return (
                <div key={col} className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-3">
                  <div className="flex items-center justify-between text-xs font-medium text-[#A7B7C8]">
                    <span>{title}</span>
                    <span className="font-mono text-[#7E92A8] tabular-nums">{items.length}</span>
                  </div>
                  <div className="space-y-2">
                    {items.map(task => (
                      <div key={task.id} className="rounded-lg border border-[#1E2C3D] bg-[#0E1520] p-3 space-y-2">
                        <div className="text-sm font-medium text-[#ECF1F7]">{task.title}</div>
                        <div className="flex items-center justify-between text-[11px] text-[#7E92A8]">
                          <span>{task.priority}</span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void cycleStatus(task)}
                              className="text-[#DFC07A] hover:underline"
                            >
                              Move →
                            </button>
                            <button
                              type="button"
                              onClick={() => void deleteTask(task.id)}
                              className="text-[#7E92A8] hover:text-rose-400"
                              aria-label="Delete task"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                    {items.length === 0 && (
                      <p className="py-4 text-center text-xs text-[#6B8098]">Empty</p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* FULL-SCREEN INTERACTIVE SLIDE PRESENTER MODAL */}
      {presenting && currentSlide && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[80] flex flex-col justify-between p-4 sm:p-8"
          style={{ backgroundColor: themeColors.bg, color: themeColors.fg }}
        >
          <div className="flex items-center justify-between text-xs">
            <span className="font-display font-semibold" style={{ color: themeColors.muted }}>
              {docTitle} · Slide {activeSlideIdx + 1} / {deck.slides.length}
            </span>
            <button
              type="button"
              onClick={() => setPresenting(false)}
              className="inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-medium"
              style={{ borderColor: themeColors.border }}
            >
              <X className="h-3.5 w-3.5" /> Exit (Esc)
            </button>
          </div>

          <div className="mx-auto w-full max-w-5xl aspect-video my-auto">
            {renderSlidePreview(currentSlide, false)}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 text-xs">
            <div className="max-w-xl truncate" style={{ color: themeColors.muted }}>
              {currentSlide.notes ? `Notes: ${currentSlide.notes}` : "Use Left / Right arrows or buttons to navigate."}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={activeSlideIdx === 0}
                onClick={() => setActiveSlideIdx(i => Math.max(0, i - 1))}
                className="inline-flex items-center gap-1 rounded-lg border px-3.5 py-2 disabled:opacity-40"
                style={{ borderColor: themeColors.border }}
              >
                <ChevronLeft className="h-4 w-4" /> Prev
              </button>
              <button
                type="button"
                disabled={activeSlideIdx === deck.slides.length - 1}
                onClick={() => setActiveSlideIdx(i => Math.min(deck.slides.length - 1, i + 1))}
                className="inline-flex items-center gap-1 rounded-lg px-3.5 py-2 font-semibold"
                style={{ backgroundColor: themeColors.accent, color: themeColors.bg }}
              >
                Next <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
