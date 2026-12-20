export type OfficeDocType = "document" | "slides" | "sheet";

export type SlideLayout = "cover" | "bullets" | "two-col" | "metric" | "quote";
export type SlideTheme = "obsidian-gold" | "warm-ivory" | "nordic-slate" | "emerald-mesh";

export interface SlideItem {
  id: string;
  layout: SlideLayout;
  title: string;
  subtitle: string;
  bullets: string[];
  leftHeading: string;
  leftBody: string;
  rightHeading: string;
  rightBody: string;
  metricValue: string;
  metricLabel: string;
  quoteAuthor: string;
  notes: string;
}

export interface SlideDeckPayload {
  kind: "awenet-slides-v1";
  theme: SlideTheme;
  slides: SlideItem[];
}

export interface SheetPayload {
  kind: "awenet-sheet-v1";
  columns: string[];
  rows: string[][];
}

// =========================================================================
// Rich Document Sanitization & Conversion
// =========================================================================

const ALLOWED_TAGS = new Set([
  "h1", "h2", "h3", "h4", "p", "br", "b", "strong", "i", "em", "u", "s", "strike",
  "ul", "ol", "li", "blockquote", "pre", "code", "hr", "a", "div", "span",
  "table", "thead", "tbody", "tr", "th", "td"
]);

export function sanitizeRichHtml(input: string): string {
  if (!input) return "";
  let clean = input
    // Strip dangerous container elements completely
    .replace(/<(script|style|iframe|object|embed|svg|form|meta|link)[\s\S]*?<\/\1>/gi, "")
    .replace(/<(script|style|iframe|object|embed|svg|form|meta|link)[^>]*\/?>/gi, "")
    // Strip inline event handlers
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    // Strip javascript:/data: href/src schemes
    .replace(/(href|src)\s*=\s*(["'])\s*(?:javascript|vbscript|data):[^"']*\2/gi, '$1="#"');

  // Filter disallowed HTML tags while keeping allowed tags intact
  clean = clean.replace(/<\/?([a-zA-Z0-9-]+)([^>]*)>/g, (full, rawTag: string, attrs: string) => {
    const tag = rawTag.toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) return "";
    if (full.startsWith("</")) return `</${tag}>`;
    if (tag === "a") {
      const hrefMatch = attrs.match(/href\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      const href = hrefMatch ? (hrefMatch[1] || hrefMatch[2] || "#").trim() : "#";
      const safeHref = /^(https?:\/\/|awe:\/\/|#|\/)/i.test(href) ? href : "#";
      return `<a href="${safeHref.replace(/"/g, "&quot;")}" target="_blank" rel="noopener noreferrer">`;
    }
    return `<${tag}>`;
  });

  return clean;
}

export function stripHtmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|li|blockquote|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function getDocumentStats(htmlOrText: string): {
  words: number;
  chars: number;
  readingMinutes: number;
} {
  const plain = stripHtmlToText(htmlOrText);
  const words = plain ? plain.split(/\s+/).filter(Boolean).length : 0;
  const chars = plain.length;
  const readingMinutes = Math.max(words === 0 ? 0 : 1, Math.ceil(words / 200));
  return { words, chars, readingMinutes };
}

export function plainTextToRichHtml(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "<p></p>";
  if (/<(p|h[1-4]|ul|ol|div|blockquote|pre|table)\b/i.test(trimmed)) {
    return sanitizeRichHtml(trimmed);
  }
  return trimmed
    .split(/\n{2,}/)
    .map(para => {
      const escaped = para
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/\n/g, "<br/>");
      return `<p>${escaped}</p>`;
    })
    .join("\n");
}

export function htmlToBasicMarkdown(html: string): string {
  return html
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, "# $1\n\n")
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, "## $1\n\n")
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, "### $1\n\n")
    .replace(/<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi, "**$2**")
    .replace(/<(em|i)[^>]*>([\s\S]*?)<\/\1>/gi, "*$2*")
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, "- $1\n")
    .replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, "> $1\n\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// =========================================================================
// Slide Deck Studio Format & Standalone HTML Exporter
// =========================================================================

export function createSlide(partial: Partial<SlideItem> = {}): SlideItem {
  return {
    id: partial.id || `sl_${Math.random().toString(36).slice(2, 8)}`,
    layout: partial.layout || "bullets",
    title: partial.title ?? "New Slide",
    subtitle: partial.subtitle ?? "",
    bullets: Array.isArray(partial.bullets) ? partial.bullets : ["Key point one", "Key point two"],
    leftHeading: partial.leftHeading ?? "Left Column",
    leftBody: partial.leftBody ?? "Primary context or comparison details.",
    rightHeading: partial.rightHeading ?? "Right Column",
    rightBody: partial.rightBody ?? "Supporting outcomes or metrics.",
    metricValue: partial.metricValue ?? "99.9%",
    metricLabel: partial.metricLabel ?? "Multi-Server Availability",
    quoteAuthor: partial.quoteAuthor ?? "AWENET Network",
    notes: partial.notes ?? ""
  };
}

export function createDefaultSlideDeck(title = "AWENET Presentation"): SlideDeckPayload {
  return {
    kind: "awenet-slides-v1",
    theme: "obsidian-gold",
    slides: [
      createSlide({
        id: "sl_1",
        layout: "cover",
        title,
        subtitle: "Decentralized Storage · Built-in Office · AWENET 1.0",
        bullets: [],
        notes: "Opening title slide."
      }),
      createSlide({
        id: "sl_2",
        layout: "bullets",
        title: "Core Highlights",
        subtitle: "Why teams build inside AWENET",
        bullets: [
          "Files sharded & replicated across independent network servers",
          "Documents, presentations & spreadsheets edited natively in-app",
          "Cryptographic identity (AWE-ID) & ONECOIN settlement built in"
        ],
        notes: "Summarize the core value proposition."
      }),
      createSlide({
        id: "sl_3",
        layout: "metric",
        title: "Resilient Multi-Server Vault",
        subtitle: "Zero single-server point of failure",
        metricValue: "4 Pools",
        metricLabel: "Automatic SHA-256 Chunk Replication",
        notes: "Highlight multi-server durability."
      })
    ]
  };
}

export function parseSlideDeck(raw: string): SlideDeckPayload {
  if (!raw || !raw.trim()) return createDefaultSlideDeck();
  try {
    const parsed = JSON.parse(raw) as Partial<SlideDeckPayload>;
    if (parsed && parsed.kind === "awenet-slides-v1" && Array.isArray(parsed.slides) && parsed.slides.length > 0) {
      return {
        kind: "awenet-slides-v1",
        theme: parsed.theme || "obsidian-gold",
        slides: parsed.slides.map(s => createSlide(s))
      };
    }
  } catch {
    // Fall through to upgrading plain text
  }
  const lines = raw.split(/\r?\n/).filter(Boolean);
  return {
    kind: "awenet-slides-v1",
    theme: "obsidian-gold",
    slides: [
      createSlide({
        layout: "bullets",
        title: lines[0]?.slice(0, 80) || "Presentation Slide",
        subtitle: "Imported into AWENET Slide Studio",
        bullets: lines.slice(1, 7).length ? lines.slice(1, 7) : ["Edit bullets directly in the canvas"]
      })
    ]
  };
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function exportSlideDeckToHtml(title: string, deck: SlideDeckPayload): string {
  const palette: Record<SlideTheme, { bg: string; card: string; fg: string; muted: string; accent: string }> = {
    "obsidian-gold": { bg: "#0A0F16", card: "#111924", fg: "#F3F7FC", muted: "#8FA2B7", accent: "#DFC07A" },
    "warm-ivory": { bg: "#FFFBF9", card: "#FFFFFF", fg: "#231F20", muted: "#5C5253", accent: "#8F4F43" },
    "nordic-slate": { bg: "#0F172A", card: "#1E293B", fg: "#F8FAFC", muted: "#94A3B8", accent: "#38BDF8" },
    "emerald-mesh": { bg: "#061412", card: "#0D2420", fg: "#ECFDF5", muted: "#94B8AE", accent: "#4EC49F" }
  };
  const colors = palette[deck.theme] || palette["obsidian-gold"];

  const slidesHtml = deck.slides
    .map((s, idx) => {
      let body = "";
      if (s.layout === "cover") {
        body = `<div class="center"><h1>${escapeHtml(s.title)}</h1><p class="sub">${escapeHtml(s.subtitle)}</p></div>`;
      } else if (s.layout === "metric") {
        body = `<h2>${escapeHtml(s.title)}</h2><p class="sub">${escapeHtml(s.subtitle)}</p><div class="metric">${escapeHtml(s.metricValue)}</div><div class="metric-label">${escapeHtml(s.metricLabel)}</div>`;
      } else if (s.layout === "two-col") {
        body = `<h2>${escapeHtml(s.title)}</h2><p class="sub">${escapeHtml(s.subtitle)}</p><div class="cols"><div class="col"><h3>${escapeHtml(s.leftHeading)}</h3><p>${escapeHtml(s.leftBody)}</p></div><div class="col"><h3>${escapeHtml(s.rightHeading)}</h3><p>${escapeHtml(s.rightBody)}</p></div></div>`;
      } else if (s.layout === "quote") {
        body = `<blockquote>“${escapeHtml(s.title)}”</blockquote><p class="sub">— ${escapeHtml(s.quoteAuthor)}</p>`;
      } else {
        const items = s.bullets.map(b => `<li>${escapeHtml(b)}</li>`).join("");
        body = `<h2>${escapeHtml(s.title)}</h2><p class="sub">${escapeHtml(s.subtitle)}</p><ul>${items}</ul>`;
      }
      return `<section class="slide${idx === 0 ? " active" : ""}" data-index="${idx}">${body}<div class="foot">${escapeHtml(title)} · ${idx + 1} / ${deck.slides.length}</div></section>`;
    })
    .join("\n");

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"/><title>${escapeHtml(title)}</title>
<style>
  *{box-sizing:border-box} body{margin:0;background:${colors.bg};color:${colors.fg};font-family:system-ui,sans-serif;height:100vh;display:flex;align-items:center;justify-content:center}
  .deck{width:min(960px,94vw);aspect-ratio:16/9;position:relative}
  .slide{display:none;width:100%;height:100%;background:${colors.card};border:1px solid ${colors.muted}33;border-radius:20px;padding:56px;flex-direction:column;justify-content:center}
  .slide.active{display:flex}
  h1{font-size:3rem;margin:0 0 12px;color:${colors.accent}} h2{font-size:2.1rem;margin:0 0 8px} h3{margin:0 0 8px;color:${colors.accent}}
  .sub{color:${colors.muted};font-size:1.15rem;margin:0 0 28px} ul{font-size:1.25rem;line-height:1.8;padding-left:24px}
  .center{text-align:center} .metric{font-size:4.2rem;font-weight:800;color:${colors.accent};margin:12px 0 4px}
  .metric-label{font-size:1.2rem;color:${colors.muted}} blockquote{font-size:2rem;line-height:1.4;border-left:4px solid ${colors.accent};padding-left:24px;margin:0 0 16px}
  .cols{display:grid;grid-template-columns:1fr 1fr;gap:24px}.col{border:1px solid ${colors.muted}33;border-radius:12px;padding:20px}
  .foot{position:absolute;bottom:20px;right:28px;font-size:12px;color:${colors.muted}}
</style></head><body><main class="deck">${slidesHtml}</main>
<script>
let i=0;const slides=document.querySelectorAll('.slide');
function show(n){i=(n+slides.length)%slides.length;slides.forEach((s,idx)=>s.classList.toggle('active',idx===i));}
document.addEventListener('keydown',e=>{if(e.key==='ArrowRight'||e.key===' ')show(i+1);if(e.key==='ArrowLeft')show(i-1);});
document.addEventListener('click',()=>show(i+1));
</script></body></html>`;
}

// =========================================================================
// Spreadsheet & Formula Evaluator
// =========================================================================

export function columnIndexToLabel(idx: number): string {
  let n = idx;
  let label = "";
  while (n >= 0) {
    label = String.fromCharCode(65 + (n % 26)) + label;
    n = Math.floor(n / 26) - 1;
  }
  return label;
}

export function cellRefToCoords(ref: string): { row: number; col: number } | null {
  const m = ref.trim().toUpperCase().match(/^([A-Z]+)(\d+)$/);
  if (!m) return null;
  const colLetters = m[1];
  const row = Number(m[2]) - 1;
  if (row < 0) return null;
  let col = 0;
  for (let i = 0; i < colLetters.length; i++) {
    col = col * 26 + (colLetters.charCodeAt(i) - 64);
  }
  return { row, col: col - 1 };
}

export function createDefaultSheet(): SheetPayload {
  return {
    kind: "awenet-sheet-v1",
    columns: ["Item", "Servers", "Size (KB)", "Status", "Cost (ONE)"],
    rows: [
      ["Core Bundle", "3", "124", "Replicated", "1.20"],
      ["Brand Deck", "4", "86", "Healthy", "0.85"],
      ["Mesh Spec", "3", "42", "Healthy", "0.45"],
      ["Total", "=SUM(B1:B3)", "=SUM(C1:C3)", "Auto", "=SUM(E1:E3)"],
      ["Average", "=AVG(B1:B3)", "=AVG(C1:C3)", "Auto", "=AVG(E1:E3)"]
    ]
  };
}

export function parseSheet(raw: string): SheetPayload {
  if (!raw || !raw.trim()) return createDefaultSheet();
  try {
    const parsed = JSON.parse(raw) as Partial<SheetPayload>;
    if (parsed && parsed.kind === "awenet-sheet-v1" && Array.isArray(parsed.columns) && Array.isArray(parsed.rows)) {
      return {
        kind: "awenet-sheet-v1",
        columns: parsed.columns.map(String),
        rows: parsed.rows.map(r => (Array.isArray(r) ? r.map(String) : []))
      };
    }
  } catch {
    // Check if CSV text was passed
  }
  return parseCsvToSheet(raw);
}

export function parseCsvToSheet(csv: string): SheetPayload {
  const lines = csv
    .split(/\r?\n/)
    .map(l => l.trimEnd())
    .filter(Boolean);
  if (lines.length === 0) return createDefaultSheet();
  const splitLine = (line: string) => {
    const cells: string[] = [];
    let current = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === "," && !inQuotes) {
        cells.push(current);
        current = "";
      } else {
        current += ch;
      }
    }
    cells.push(current);
    return cells;
  };
  const parsedRows = lines.map(splitLine);
  const colCount = Math.max(4, ...parsedRows.map(r => r.length));
  const firstRowLooksHeader = parsedRows.length > 1;
  const columns = firstRowLooksHeader
    ? Array.from({ length: colCount }, (_, i) => parsedRows[0][i] || columnIndexToLabel(i))
    : Array.from({ length: colCount }, (_, i) => columnIndexToLabel(i));
  const bodyRows = (firstRowLooksHeader ? parsedRows.slice(1) : parsedRows).map(r =>
    Array.from({ length: colCount }, (_, i) => r[i] ?? "")
  );
  return {
    kind: "awenet-sheet-v1",
    columns,
    rows: bodyRows.length ? bodyRows : [Array(colCount).fill("")]
  };
}

export function sheetToCsv(sheet: SheetPayload): string {
  const esc = (v: string) => {
    if (/[",\n]/.test(v)) return `"${v.replace(/"/g, '""')}"`;
    return v;
  };
  const lines = [sheet.columns.map(esc).join(",")];
  for (let r = 0; r < sheet.rows.length; r++) {
    const rowValues = sheet.columns.map((_, c) => {
      const raw = sheet.rows[r]?.[c] ?? "";
      return esc(evaluateSheetCell(raw, sheet, r, c).display);
    });
    lines.push(rowValues.join(","));
  }
  return lines.join("\n");
}

function collectRangeNumbers(
  startRef: string,
  endRef: string,
  sheet: SheetPayload,
  visited: Set<string>
): number[] {
  const start = cellRefToCoords(startRef);
  const end = cellRefToCoords(endRef);
  if (!start || !end) return [];
  const rMin = Math.min(start.row, end.row);
  const rMax = Math.max(start.row, end.row);
  const cMin = Math.min(start.col, end.col);
  const cMax = Math.max(start.col, end.col);
  const nums: number[] = [];
  for (let r = rMin; r <= rMax; r++) {
    for (let c = cMin; c <= cMax; c++) {
      const cellRaw = sheet.rows[r]?.[c];
      if (cellRaw === undefined) continue;
      const ev = evaluateSheetCell(cellRaw, sheet, r, c, visited);
      if (ev.numeric !== null) nums.push(ev.numeric);
    }
  }
  return nums;
}

export function evaluateSheetCell(
  rawValue: string,
  sheet: SheetPayload,
  rowIdx = -1,
  colIdx = -1,
  visited = new Set<string>()
): { display: string; numeric: number | null; error: string | null } {
  const raw = (rawValue ?? "").trim();
  if (!raw.startsWith("=")) {
    if (raw !== "" && !Number.isNaN(Number(raw))) {
      return { display: raw, numeric: Number(raw), error: null };
    }
    return { display: raw, numeric: null, error: null };
  }

  const key = `${rowIdx}:${colIdx}`;
  if (rowIdx >= 0 && colIdx >= 0) {
    if (visited.has(key)) return { display: "#CYCLE!", numeric: null, error: "cycle" };
    visited.add(key);
  }

  const expr = raw.slice(1).trim().toUpperCase();

  // Range functions: SUM, AVG, MIN, MAX, COUNT
  const fnMatch = expr.match(/^(SUM|AVG|AVERAGE|MIN|MAX|COUNT)\(([A-Z]+\d+):([A-Z]+\d+)\)$/);
  if (fnMatch) {
    const fn = fnMatch[1];
    const nums = collectRangeNumbers(fnMatch[2], fnMatch[3], sheet, visited);
    let val = 0;
    if (fn === "SUM") val = nums.reduce((a, b) => a + b, 0);
    else if (fn === "AVG" || fn === "AVERAGE") val = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;
    else if (fn === "MIN") val = nums.length ? Math.min(...nums) : 0;
    else if (fn === "MAX") val = nums.length ? Math.max(...nums) : 0;
    else if (fn === "COUNT") val = nums.length;
    const rounded = Number.isInteger(val) ? String(val) : Number(val.toFixed(2)).toString();
    return { display: rounded, numeric: val, error: null };
  }

  // Binary cell arithmetic: e.g. =A1+B1 or =A1*2
  const arithMatch = expr.match(/^([A-Z]+\d+|\d+(?:\.\d+)?)\s*([+\-*/])\s*([A-Z]+\d+|\d+(?:\.\d+)?)$/);
  if (arithMatch) {
    const resolveOperand = (tok: string): number | null => {
      if (/^\d+(?:\.\d+)?$/.test(tok)) return Number(tok);
      const coords = cellRefToCoords(tok);
      if (!coords) return null;
      const targetRaw = sheet.rows[coords.row]?.[coords.col];
      if (targetRaw === undefined) return 0;
      const ev = evaluateSheetCell(targetRaw, sheet, coords.row, coords.col, visited);
      return ev.numeric ?? 0;
    };
    const left = resolveOperand(arithMatch[1]);
    const op = arithMatch[2];
    const right = resolveOperand(arithMatch[3]);
    if (left === null || right === null) return { display: "#REF!", numeric: null, error: "ref" };
    if (op === "/" && right === 0) return { display: "#DIV/0!", numeric: null, error: "div0" };
    const val = op === "+" ? left + right : op === "-" ? left - right : op === "*" ? left * right : left / right;
    const rounded = Number.isInteger(val) ? String(val) : Number(val.toFixed(2)).toString();
    return { display: rounded, numeric: val, error: null };
  }

  // Direct cell reference: =A1
  const singleCoords = cellRefToCoords(expr);
  if (singleCoords) {
    const targetRaw = sheet.rows[singleCoords.row]?.[singleCoords.col] ?? "";
    return evaluateSheetCell(targetRaw, sheet, singleCoords.row, singleCoords.col, visited);
  }

  return { display: "#ERR", numeric: null, error: "syntax" };
}
