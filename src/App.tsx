import { useEffect, useState } from "react";

type Page = "Գլխավոր" | "Browser" | "Messenger" | "App Store" | "ONECOIN" | "Ֆայլեր" | "P2P ցանց" | "Կառավարում";
const pages: Page[] = ["Գլխավոր", "Browser", "Messenger", "App Store", "ONECOIN", "Ֆայլեր", "P2P ցանց", "Կառավարում"];
const symbols = ["⌂", "◎", "✉", "▦", "◈", "▤", "◇", "⚙"];
const apps = [
  { name: "Figma", category: "Design", url: "https://figma.com", mark: "F" },
  { name: "GitHub", category: "Development", url: "https://github.com", mark: "G" },
  { name: "Excalidraw", category: "Whiteboard", url: "https://excalidraw.com", mark: "E" },
  { name: "Photopea", category: "Design", url: "https://photopea.com", mark: "P" },
  { name: "Notion", category: "Workspace", url: "https://notion.so", mark: "N" },
  { name: "CodePen", category: "Development", url: "https://codepen.io", mark: "C" }
];
type LocalFile = { id: number; name: string; size: number; blob: Blob; added: number };
function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open("awenet-library", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("files", { keyPath: "id", autoIncrement: true });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function fileRequest(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<unknown> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction("files", mode);
    const r = fn(tx.objectStore("files"));
    tx.oncomplete = () => { d.close(); resolve(r.result); };
    tx.onerror = tx.onabort = () => { d.close(); reject(tx.error); };
  });
}
function download(f: LocalFile) {
  const url = URL.createObjectURL(f.blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = f.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export default function App() {
  const [page, setPage] = useState<Page>("Գլխավոր");
  const [files, setFiles] = useState<LocalFile[]>([]);
  const [error, setError] = useState("");
  const [address, setAddress] = useState("");
  const [query, setQuery] = useState("");
  const [fileQuery, setFileQuery] = useState("");
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [preview, setPreview] = useState<{ file: LocalFile; url: string; text?: string } | null>(null);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);
  const [favorites, setFavorites] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem("awenet-favorites") || "[]"); } catch { return []; }
  });
  const [draft, setDraft] = useState(() => localStorage.getItem("awenet-draft") || "");
  async function refresh() {
    try { setFiles(await fileRequest("readonly", s => s.getAll()) as LocalFile[]); }
    catch { setError("Ֆայլերի պահեստը հասանելի չէ։"); }
  }
  useEffect(() => { void refresh(); }, []);
  useEffect(() => { localStorage.setItem("awenet-favorites", JSON.stringify(favorites)); }, [favorites]);
  useEffect(() => { localStorage.setItem("awenet-draft", draft); }, [draft]);
  async function upload(list: FileList | null) {
    if (!list) return;
    setError("");
    try {
      for (const f of Array.from(list)) {
        await fileRequest("readwrite", s => s.add({ name: f.name, size: f.size, blob: f, added: Date.now() }));
      }
      await refresh();
    } catch { setError("Ֆայլը չհաջողվեց պահել։ Ստուգեք պահեստի ազատ տարածքը։"); }
  }
  async function remove(id: number) {
    if (!window.confirm("Հեռացնե՞լ այս ֆայլը տեղային պահեստից։")) return;
    try { await fileRequest("readwrite", s => s.delete(id)); await refresh(); }
    catch { setError("Ֆայլը չհաջողվեց հեռացնել։"); }
  }
  async function rename(f: LocalFile) {
    const name = window.prompt("Ֆայլի նոր անունը", f.name)?.trim();
    if (!name || name === f.name) return;
    try { await fileRequest("readwrite", s => s.put({ ...f, name })); await refresh(); }
    catch { setError("Անունը չհաջողվեց փոխել։"); }
  }
  async function showPreview(f: LocalFile) {
    try {
      const text = f.blob.type.startsWith("text/") ? await f.blob.slice(0, 100000).text() : undefined;
      setPreview({ file: f, url: URL.createObjectURL(f.blob), text });
    } catch { setError("Նախադիտումը հասանելի չէ։"); }
  }
  function openAddress(e: React.FormEvent) {
    e.preventDefault();
    const value = address.trim();
    if (!value) return;
    const url = /^https?:\/\//i.test(value) ? value : "https://" + value;
    window.open(url, "_blank", "noopener,noreferrer");
  }
  const descriptions: Record<Page, string> = {
    "Գլխավոր": "Ձեր միասնական թվային աշխատատարածքը",
    "Browser": "Բացեք կայք համակարգի դիտարկիչում։",
    "Messenger": "Տեղային հաղորդագրության սևագիր։ Ուղարկման ծառայությունը հասանելի չէ։",
    "App Store": "Վեբ հավելվածների կատալոգ։ Հղումները բացվում են նոր ներդիրում։",
    "ONECOIN": "Դրամապանակի ծառայությունը դեռ հասանելի չէ։",
    "Ֆայլեր": "Պահեք և կառավարեք ֆայլերը այս սարքի դիտարկիչում։",
    "P2P ցանց": "Ցանցային ծառայությունը դեռ հասանելի չէ։",
    "Կառավարում": "Կառավարման ծառայությունը դեռ հասանելի չէ։"
  };
  return <div className="aw-shell">
    <style>{css}</style>
    <aside className="aw-side">
      <div className="aw-brand"><strong>A</strong><div>AWENET<small>CONNECTED WORKSPACE</small></div></div>
      <div className="aw-caption">ԱՇԽԱՏԱՏԱՐԱԾՔ</div>
      <nav>{pages.map((p, i) => <button key={p} className={page === p ? "selected" : ""} onClick={() => { setPage(p); setError(""); }}><i>{symbols[i]}</i>{p}</button>)}</nav>
      <div className="aw-foot"><span className="aw-dot"/> Տեղային աշխատատարածք <small>AWENET · 0.1</small></div>
    </aside>
    <main className="aw-main">
      <div className="aw-top"><span>AWENET / {page}</span><span>HY · Workspace</span></div>
      <div className="aw-content">
        <div className="aw-kicker">DIGITAL WORKSPACE</div>
        <h1>{page}</h1><p className="aw-sub">{descriptions[page]}</p>
        {page === "Գլխավոր" && <>
          <div className="aw-hero"><div><div className="aw-kicker">AWENET WORKSPACE</div><h2>Մեկ աշխատատարածք</h2><p>Ֆայլեր, հավելվածներ և դիտարկիչ՝ մեկ միջերեսում։</p><button className="aw-primary" onClick={() => setPage("Ֆայլեր")}>Բացել ֆայլերը →</button></div><div className="aw-orb">A</div></div>
          <h2 className="aw-heading">Արագ հասանելիություն</h2>
          <div className="aw-grid">{pages.slice(1).map((p, i) => <button className="aw-card" key={p} onClick={() => setPage(p)}><i>{symbols[i + 1]}</i><b>{p}</b><small>{p === "Ֆայլեր" || p === "Browser" || p === "App Store" ? "Բացել" : "Դիտել կարգավիճակը"}</small></button>)}</div>
          <h2 className="aw-heading">Տեղային գրադարան</h2><div className="aw-panel">{files.length} ֆայլ պահված է <button onClick={() => setPage("Ֆայլեր")}>Դիտել →</button></div>
        </>}
        {page === "Browser" && <div className="aw-panel"><form onSubmit={openAddress}><input aria-label="Կայքի հասցե" placeholder="example.com" value={address} onChange={e => setAddress(e.target.value)}/><button className="aw-primary">Բացել ↗</button></form></div>}
        {page === "App Store" && <><input className="aw-search" placeholder="Որոնել հավելված…" value={query} onChange={e => setQuery(e.target.value)}/><button className="aw-toggle" onClick={() => setOnlyFavorites(v => !v)}>{onlyFavorites ? "★ Ընտրյալներ" : "☆ Միայն ընտրյալները"}</button><div className="aw-grid">{apps.filter(a => (!onlyFavorites || favorites.includes(a.name)) && (a.name + a.category).toLowerCase().includes(query.toLowerCase())).map(a => <div className="aw-card" key={a.name}><i>{a.mark}</i><b>{a.name}</b><small>{a.category}</small><div className="aw-actions"><a href={a.url} target="_blank" rel="noreferrer">Բացել ↗</a><button onClick={() => setFavorites(f => f.includes(a.name) ? f.filter(n => n !== a.name) : [...f, a.name])}>{favorites.includes(a.name) ? "★" : "☆"}</button></div></div>)}</div></>}
        {page === "Ֆայլեր" && <div className="aw-panel"><label className="aw-primary">＋ Ավելացնել ֆայլեր<input type="file" multiple hidden onChange={e => { void upload(e.target.files); e.target.value = ""; }}/></label>
          {error && <p role="alert">{error}</p>}
          {files.length === 0 && <p className="aw-sub">Գրադարանը դատարկ է։ Ավելացրեք առաջին ֆայլը։</p>}
          <input className="aw-search" placeholder="Որոնել ֆայլերը…" value={fileQuery} onChange={e => setFileQuery(e.target.value)}/>{files.filter(f => f.name.toLowerCase().includes(fileQuery.toLowerCase())).map(f => <div className="aw-row" key={f.id}><span><b>{f.name}</b><small>{(f.size / 1024).toFixed(1)} KB · {new Date(f.added).toLocaleDateString()}</small></span><div className="aw-actions"><button onClick={() => void showPreview(f)}>Նախադիտել</button><button onClick={() => void rename(f)}>Վերանվանել</button><button onClick={() => download(f)}>Ներբեռնել</button><button onClick={() => void remove(f.id)}>Հեռացնել</button></div></div>)}
        </div>}
        {page === "Messenger" && <div className="aw-panel"><textarea placeholder="Գրել սևագիր…" value={draft} onChange={e => setDraft(e.target.value)}/><small>Սևագիրը պահպանվում է այս դիտարկիչում։</small></div>}
        {["ONECOIN", "P2P ցանց", "Կառավարում"].includes(page) && <div className="aw-panel"><span className="aw-tag">Դեռ հասանելի չէ</span><p>{descriptions[page]}</p></div>}
        {preview && <div className="aw-overlay" onClick={() => setPreview(null)}><div className="aw-dialog" role="dialog" aria-modal="true" aria-label={preview.file.name} onClick={e => e.stopPropagation()}><div className="aw-row"><b>{preview.file.name}</b><button onClick={() => setPreview(null)}>Փակել ×</button></div>
          {preview.file.blob.type.startsWith("image/") ? <img src={preview.url} alt={preview.file.name}/> : preview.text !== undefined ? <pre>{preview.text}</pre> : <p>Այս ձևաչափի նախադիտումը հասանելի չէ։</p>}
          <button onClick={() => download(preview.file)}>Ներբեռնել</button></div></div>}
      </div>
    </main>
  </div>;
}
const css = `
.aw-shell{display:flex;min-height:100vh;background:#0b1119;color:#edf3fa;font-family:Inter,"Segoe UI",Arial,sans-serif}
.aw-shell *{box-sizing:border-box}.aw-side{width:240px;flex-shrink:0;background:#111c28;border-right:1px solid #29394a;padding:25px 16px;display:flex;flex-direction:column}
.aw-brand{display:flex;align-items:center;gap:12px;font-weight:700;letter-spacing:2px;margin:0 5px 40px}.aw-brand strong,.aw-orb{display:grid;place-items:center;background:linear-gradient(135deg,#f1d38a,#b58a43);color:#15202c;border-radius:12px}.aw-brand strong{width:43px;height:43px;font-size:25px}.aw-brand small,.aw-foot small,.aw-card small,.aw-row small{display:block;font-size:10px;letter-spacing:0;color:#94a8ba;margin-top:5px}.aw-caption,.aw-kicker{font-size:10px;letter-spacing:2px;color:#cdb478}.aw-caption{padding:0 10px 12px;color:#8498aa}
.aw-side nav{display:flex;flex-direction:column;gap:5px}.aw-shell button,.aw-shell a{cursor:pointer;font:inherit}.aw-side nav button{border:0;background:transparent;color:#afbdcb;text-align:left;padding:12px 10px;border-radius:9px;display:flex;align-items:center;gap:12px;font-size:13px}.aw-side nav button.selected,.aw-side nav button:hover{background:#27384a;color:#f1d38a}.aw-side i,.aw-card i{font-style:normal;font-size:20px;width:25px;text-align:center}.aw-foot{margin-top:auto;padding:20px 8px 0;border-top:1px solid #29394a;font-size:11px;color:#afbdcb}.aw-dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:#62c9a7;margin-right:5px}
.aw-main{flex:1;min-width:0}.aw-top{height:62px;border-bottom:1px solid #29394a;display:flex;justify-content:space-between;align-items:center;padding:0 34px;font-size:11px;color:#a8b8c8}.aw-content{max-width:1150px;margin:auto;padding:36px}.aw-content h1{font-size:32px;margin:9px 0;color:#f0f5fa}.aw-sub,.aw-hero p{color:#a6b8c8;line-height:1.7;font-size:14px}.aw-hero{margin:25px 0;padding:32px;min-height:210px;border:1px solid #40566a;border-radius:18px;background:radial-gradient(ellipse at 85% 20%,#364d60,transparent 55%),linear-gradient(120deg,#1a2b3b,#142130);display:flex;align-items:center;justify-content:space-between;gap:20px}.aw-hero h2{font-size:32px;margin:12px 0}.aw-orb{width:115px;height:115px;border-radius:50%;font-size:65px;box-shadow:0 0 0 12px #ffffff0b,0 0 0 25px #ffffff08;margin-right:20px}
.aw-primary,.aw-shell .aw-primary{background:#e1c17b;color:#17202a;border:0;border-radius:8px;padding:11px 16px;display:inline-block;font-weight:600;font-size:13px;cursor:pointer}.aw-heading{font-size:18px;margin:28px 0 14px}.aw-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:12px;margin-top:15px}.aw-card,.aw-panel{background:#15222f;border:1px solid #2c4052;border-radius:12px;padding:17px;color:#edf3fa;text-align:left}.aw-card i{display:grid;place-items:center;width:35px;height:35px;background:#263b50;color:#e1c17b;border-radius:9px;margin-bottom:12px}.aw-card b{display:block;font-size:15px}.aw-card:hover{border-color:#b69b63}.aw-panel{margin-top:22px;font-size:14px}.aw-panel form,.aw-actions,.aw-row{display:flex;gap:9px;align-items:center}.aw-panel input:not([type=file]),.aw-search,.aw-panel textarea{background:#0d1721;border:1px solid #3c5064;border-radius:8px;color:#eef4fb;padding:12px;font:inherit}.aw-panel form input{flex:1;min-width:0}.aw-search,.aw-panel textarea{width:100%}.aw-panel textarea{min-height:140px;resize:vertical}.aw-panel button:not(.aw-primary),.aw-actions button,.aw-actions a{background:#25384a;color:#d8e5f1;border:1px solid #3a5064;border-radius:7px;padding:7px 10px;font-size:12px;text-decoration:none}.aw-row{justify-content:space-between;border-top:1px solid #304355;padding:14px 0;margin-top:10px;flex-wrap:wrap}.aw-actions{margin-top:9px;flex-wrap:wrap}.aw-tag{color:#e1c17b;background:#342e20;border-radius:20px;padding:5px 10px;font-size:11px}.aw-panel small{color:#94a8ba}
.aw-toggle{margin-top:12px;background:#25384a;color:#e1c17b;border:1px solid #3a5064;border-radius:8px;padding:9px 12px}.aw-panel .aw-search{margin-top:16px}.aw-overlay{position:fixed;inset:0;z-index:20;background:#000a;display:grid;place-items:center;padding:20px}.aw-dialog{background:#15222f;color:#edf3fa;border:1px solid #40566a;border-radius:14px;padding:20px;width:min(700px,100%);max-height:85vh;overflow:auto}.aw-dialog img{display:block;max-width:100%;max-height:55vh;margin:12px auto}.aw-dialog pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#0d1721;padding:14px;max-height:50vh;overflow:auto}.aw-dialog button{background:#25384a;color:#e1c17b;border:1px solid #3a5064;border-radius:8px;padding:9px 12px}@media(max-width:720px){.aw-shell{flex-direction:column}.aw-side{width:100%;padding:12px;border-right:0;border-bottom:1px solid #29394a}.aw-brand{margin:0 0 12px}.aw-caption,.aw-foot{display:none}.aw-side nav{flex-direction:row;overflow:auto}.aw-side nav button{white-space:nowrap}.aw-content{padding:20px}.aw-top{padding:0 20px}.aw-orb{display:none}.aw-hero{padding:22px}}
`;
