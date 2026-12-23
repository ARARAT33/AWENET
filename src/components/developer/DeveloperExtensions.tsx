import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Bot,
  Code2,
  Copy,
  Cpu,
  CreditCard,
  FolderGit2,
  GitBranch,
  Globe,
  KeyRound,
  Package,
  Play,
  Radio,
  RefreshCw,
  Trash2,
  Users,
  Workflow
} from "lucide-react";
import { apiRequest, getSessionToken } from "../../core/api";

interface DevOverview {
  projects: number;
  apiKeys: number;
  sites: number;
  apps: number;
  bots: number;
  merchants: number;
  teams: number;
  computeJobs: number;
}

interface DevProject {
  id: string;
  name: string;
  repoUrl: string;
  branch: string;
  runtime: "web" | "node" | "rust" | "python" | "android" | "desktop";
  deployDomain: string;
  status: "active" | "building" | "deployed" | "paused";
  lastCommit: string;
  description: string;
  updatedAt: number;
}

interface DevApiKey {
  id: string;
  label: string;
  keyPrefix: string;
  scopes: string[];
  rateLimitPerMin: number;
  usageCount: number;
  revokedAt: number | null;
  createdAt: number;
}

interface WorkflowItem {
  file: string;
  name: string;
  platforms: string[];
  sizeBytes: number;
}

interface OpenApiSpec {
  openapi: string;
  info: { title: string; version: string; description: string };
  paths: Record<string, Record<string, { summary?: string }>>;
}

const KEY_SCOPES = ["read", "write", "bots", "sites", "payments", "compute"] as const;

export function DevOverviewPanel({ onNavigateTab }: { onNavigateTab: (t: string) => void }) {
  const [stats, setStats] = useState<DevOverview | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<DevOverview>("GET", "/api/developer/overview");
      setStats(res);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const cards = [
    { label: "Projects", value: stats?.projects ?? 0, icon: FolderGit2, tab: "projects" },
    { label: "Active API Keys", value: stats?.apiKeys ?? 0, icon: KeyRound, tab: "keys" },
    { label: "Published Sites", value: stats?.sites ?? 0, icon: Globe, tab: "sites" },
    { label: "App Store Packages", value: stats?.apps ?? 0, icon: Package, tab: "apps" },
    { label: "Messenger Bots", value: stats?.bots ?? 0, icon: Bot, tab: "api" },
    { label: "Merchants", value: stats?.merchants ?? 0, icon: CreditCard, tab: "api" },
    { label: "Teams", value: stats?.teams ?? 0, icon: Users, tab: "teams" },
    { label: "Compute Jobs", value: stats?.computeJobs ?? 0, icon: Cpu, tab: "api" }
  ];

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map(c => {
          const Icon = c.icon;
          return (
            <button
              key={c.label}
              type="button"
              onClick={() => onNavigateTab(c.tab)}
              className="flex items-start justify-between rounded-xl border border-[#223042] bg-[#111924] p-4 text-left hover:border-[#DFC07A]/60 transition-colors"
            >
              <div>
                <div className="text-[11px] uppercase tracking-wider text-[#7E92A8]">{c.label}</div>
                <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-[#F3F7FC]">{c.value}</div>
              </div>
              <Icon className="h-4 w-4 text-[#DFC07A]" />
            </button>
          );
        })}
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
            <Activity className="h-4 w-4 text-[#4EC49F]" />
            Live Backend State
          </div>
          <p className="text-xs leading-relaxed text-[#8FA2B7]">
            Every counter above is read directly from SQLite in real time. No placeholder metrics or synthetic traffic are shown.
          </p>
        </div>
        <div className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
            <Code2 className="h-4 w-4 text-[#DFC07A]" />
            REST, Bot &amp; Payment SDKs
          </div>
          <p className="text-xs leading-relaxed text-[#8FA2B7]">
            Issue SHA-256 hashed developer keys, test live OpenAPI 3.1 endpoints, or integrate Messenger bots using <span className="font-mono text-[#ECF1F7]">X-AWENET-BOT-TOKEN</span>.
          </p>
        </div>
        <div className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
            <Workflow className="h-4 w-4 text-[#4EC49F]" />
            Multiplatform CI/CD
          </div>
          <p className="text-xs leading-relaxed text-[#8FA2B7]">
            Inspect GitHub Actions workflows for Web, Android (APK/AAB), Desktop (Windows, Linux, macOS), Native Rust, Security Audit, and Release publishing.
          </p>
        </div>
      </div>
    </div>
  );
}

export function DevProjectsPanel({ notify }: { notify: (msg: string) => void }) {
  const [projects, setProjects] = useState<DevProject[]>([]);
  const [name, setName] = useState("");
  const [repoUrl, setRepoUrl] = useState("");
  const [branch, setBranch] = useState("main");
  const [runtime, setRuntime] = useState<DevProject["runtime"]>("web");
  const [deployDomain, setDeployDomain] = useState("");
  const [description, setDescription] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<{ projects: DevProject[] }>("GET", "/api/developer/projects");
      setProjects(res.projects || []);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const createProject = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest("POST", "/api/developer/projects", {
        name: name.trim(),
        repoUrl: repoUrl.trim(),
        branch: branch.trim() || "main",
        runtime,
        deployDomain: deployDomain.trim(),
        description: description.trim()
      });
      setName("");
      setRepoUrl("");
      setDeployDomain("");
      setDescription("");
      await load();
      notify("Project registered.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not create project.");
    }
  };

  const updateStatus = async (id: string, status: DevProject["status"]) => {
    try {
      await apiRequest("PATCH", `/api/developer/projects/${encodeURIComponent(id)}`, { status });
      await load();
      notify("Project status updated.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Update failed.");
    }
  };

  const deleteProject = async (id: string) => {
    try {
      await apiRequest("DELETE", `/api/developer/projects/${encodeURIComponent(id)}`);
      await load();
      notify("Project deleted.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Delete failed.");
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <form onSubmit={createProject} className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3 lg:col-span-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
          <FolderGit2 className="h-4 w-4 text-[#DFC07A]" />
          Register Project
        </div>
        <input
          required
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder="Project name"
          className="w-full rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-2 text-xs text-[#ECF1F7]"
        />
        <input
          value={repoUrl}
          onChange={e => setRepoUrl(e.target.value)}
          placeholder="https://github.com/org/repo"
          className="w-full rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-2 font-mono text-xs text-[#ECF1F7]"
        />
        <div className="grid grid-cols-2 gap-2">
          <input
            value={branch}
            onChange={e => setBranch(e.target.value)}
            placeholder="main"
            className="rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-2 font-mono text-xs text-[#ECF1F7]"
          />
          <select
            value={runtime}
            onChange={e => setRuntime(e.target.value as DevProject["runtime"])}
            className="rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-2 text-xs text-[#ECF1F7]"
          >
            <option value="web">Web</option>
            <option value="node">Node.js</option>
            <option value="rust">Rust</option>
            <option value="python">Python</option>
            <option value="android">Android</option>
            <option value="desktop">Desktop</option>
          </select>
        </div>
        <input
          value={deployDomain}
          onChange={e => setDeployDomain(e.target.value)}
          placeholder="Target domain (e.g. app.awe)"
          className="w-full rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-2 font-mono text-xs text-[#ECF1F7]"
        />
        <textarea
          rows={3}
          value={description}
          onChange={e => setDescription(e.target.value)}
          placeholder="Short description…"
          className="w-full rounded-lg border border-[#223042] bg-[#0D141D] p-3 text-xs text-[#ECF1F7]"
        />
        <button type="submit" className="w-full rounded-lg bg-[#DFC07A] py-2 text-xs font-semibold text-[#0D141D]">
          Add Project
        </button>
      </form>

      <div className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3 lg:col-span-3">
        <h2 className="font-display text-base font-semibold text-[#F3F7FC]">Developer Projects ({projects.length})</h2>
        {projects.length === 0 ? (
          <p className="text-xs text-[#7E92A8]">No projects registered yet.</p>
        ) : (
          <div className="space-y-2.5">
            {projects.map(p => (
              <div key={p.id} className="rounded-xl border border-[#223042] bg-[#0D141D] p-3.5 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-semibold text-[#F3F7FC]">{p.name}</span>
                      <span className="font-mono text-[10px] uppercase text-[#DFC07A]">{p.runtime}</span>
                    </div>
                    {p.repoUrl && <div className="truncate font-mono text-[11px] text-[#8FA2B7]">{p.repoUrl}</div>}
                    <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-[#7E92A8]">
                      <span className="inline-flex items-center gap-1 font-mono">
                        <GitBranch className="h-3 w-3" /> {p.branch}
                      </span>
                      {p.deployDomain && <span className="font-mono text-[#4EC49F]">{p.deployDomain}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      value={p.status}
                      onChange={e => void updateStatus(p.id, e.target.value as DevProject["status"])}
                      className="rounded-lg border border-[#223042] bg-[#111924] px-2 py-1 text-[11px] text-[#ECF1F7]"
                    >
                      <option value="active">active</option>
                      <option value="building">building</option>
                      <option value="deployed">deployed</option>
                      <option value="paused">paused</option>
                    </select>
                    <button type="button" onClick={() => void deleteProject(p.id)} className="text-[#7E92A8] hover:text-rose-400">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                {p.description && <p className="text-xs text-[#8FA2B7]">{p.description}</p>}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function DevApiKeysPanel({ notify }: { notify: (msg: string) => void }) {
  const [keys, setKeys] = useState<DevApiKey[]>([]);
  const [label, setLabel] = useState("");
  const [scopes, setScopes] = useState<string[]>(["read"]);
  const [rateLimit, setRateLimit] = useState("60");
  const [issuedKey, setIssuedKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<{ keys: DevApiKey[] }>("GET", "/api/developer/api-keys");
      setKeys(res.keys || []);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleScope = (s: string) => {
    setScopes(prev => (prev.includes(s) ? prev.filter(x => x !== s) : [...prev, s]));
  };

  const createKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (scopes.length === 0) return notify("Select at least one scope.");
    try {
      const res = await apiRequest<{ oneTimeApiKey: string }>("POST", "/api/developer/api-keys", {
        label: label.trim(),
        scopes,
        rateLimitPerMin: Math.max(1, Math.min(1000, Number(rateLimit) || 60))
      });
      setIssuedKey(res.oneTimeApiKey);
      setLabel("");
      await load();
      notify("API key issued.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not create API key.");
    }
  };

  const revokeKey = async (id: string) => {
    try {
      await apiRequest("DELETE", `/api/developer/api-keys/${encodeURIComponent(id)}`);
      await load();
      notify("API key revoked.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not revoke key.");
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <form onSubmit={createKey} className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-4 lg:col-span-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
          <KeyRound className="h-4 w-4 text-[#DFC07A]" />
          Create API Key
        </div>
        <input
          required
          value={label}
          onChange={e => setLabel(e.target.value)}
          placeholder="Key label (e.g. CI Deployer)"
          className="w-full rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-2 text-xs text-[#ECF1F7]"
        />
        <div className="space-y-1.5">
          <div className="text-[11px] text-[#8FA2B7]">Scopes</div>
          <div className="flex flex-wrap gap-1.5">
            {KEY_SCOPES.map(s => (
              <button
                key={s}
                type="button"
                onClick={() => toggleScope(s)}
                className={`rounded-md border px-2.5 py-1 font-mono text-[11px] ${
                  scopes.includes(s) ? "border-[#DFC07A] bg-[#182433] text-[#DFC07A]" : "border-[#223042] bg-[#0D141D] text-[#7E92A8]"
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center justify-between gap-2">
          <label className="text-xs text-[#8FA2B7]">Rate limit (req/min)</label>
          <input
            type="number"
            min={1}
            max={1000}
            value={rateLimit}
            onChange={e => setRateLimit(e.target.value)}
            className="w-24 rounded-lg border border-[#223042] bg-[#0D141D] px-2.5 py-1.5 text-right font-mono text-xs text-[#ECF1F7]"
          />
        </div>
        <button type="submit" className="w-full rounded-lg bg-[#DFC07A] py-2 text-xs font-semibold text-[#0D141D]">
          Generate Key
        </button>

        {issuedKey && (
          <div className="rounded-xl border border-[#4EC49F]/50 bg-[#0D141D] p-3 space-y-1.5 text-xs">
            <div className="font-semibold text-[#4EC49F]">One-Time API Key</div>
            <p className="text-[10px] text-[#8FA2B7]">Only the SHA-256 hash is stored. Save this key now.</p>
            <div className="flex items-center justify-between gap-2 rounded-lg border border-[#223042] bg-[#111924] px-2.5 py-1.5 font-mono text-[11px] text-[#DFC07A]">
              <span className="truncate">{issuedKey}</span>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(issuedKey);
                  notify("API key copied.");
                }}
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </form>

      <div className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3 lg:col-span-3">
        <h2 className="font-display text-base font-semibold text-[#F3F7FC]">API Keys ({keys.length})</h2>
        {keys.length === 0 ? (
          <p className="text-xs text-[#7E92A8]">No API keys issued yet.</p>
        ) : (
          <div className="space-y-2">
            {keys.map(k => (
              <div key={k.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#223042] bg-[#0D141D] p-3 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-[#F3F7FC]">
                    {k.label} {k.revokedAt && <span className="text-[10px] text-rose-400">· revoked</span>}
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-[#8FA2B7]">
                    {k.keyPrefix}… · {k.scopes.join(", ")} · {k.rateLimitPerMin}/min
                  </div>
                </div>
                {!k.revokedAt && (
                  <button
                    type="button"
                    onClick={() => void revokeKey(k.id)}
                    className="rounded-lg border border-rose-500/40 px-2.5 py-1 text-[11px] text-rose-400 hover:bg-rose-500/10"
                  >
                    Revoke
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function DevApiExplorerPanel() {
  const [spec, setSpec] = useState<OpenApiSpec | null>(null);
  const [method, setMethod] = useState<"GET" | "POST">("GET");
  const [endpoint, setEndpoint] = useState("/api/health");
  const [bodyDraft, setBodyDraft] = useState("{}");
  const [responseText, setResponseText] = useState("");
  const [responseStatus, setResponseStatus] = useState<number | null>(null);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    void apiRequest<OpenApiSpec>("GET", "/api/developer/openapi.json").then(setSpec).catch(() => {});
  }, []);

  const runRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunning(true);
    try {
      const token = getSessionToken();
      const res = await fetch(endpoint, {
        method,
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: method === "POST" ? bodyDraft : undefined
      });
      setResponseStatus(res.status);
      const text = await res.text();
      try {
        setResponseText(JSON.stringify(JSON.parse(text), null, 2));
      } catch {
        setResponseText(text);
      }
    } catch (err) {
      setResponseStatus(0);
      setResponseText(err instanceof Error ? err.message : "Request failed.");
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-base font-semibold text-[#F3F7FC]">OpenAPI 3.1 Endpoints</h2>
          <a
            href="/api/developer/openapi.json"
            target="_blank"
            rel="noreferrer"
            className="font-mono text-[11px] text-[#DFC07A] hover:underline"
          >
            openapi.json
          </a>
        </div>
        <div className="max-h-[420px] overflow-y-auto space-y-1.5 pr-1">
          {spec &&
            Object.entries(spec.paths).map(([path, methods]) =>
              Object.entries(methods).map(([m, info]) => (
                <button
                  key={`${m}:${path}`}
                  type="button"
                  onClick={() => {
                    const upper = m.toUpperCase() === "POST" ? "POST" : "GET";
                    setMethod(upper);
                    setEndpoint(path.replace(/\{[^}]+\}/g, "example"));
                  }}
                  className="flex w-full items-start justify-between gap-2 rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-2 text-left hover:border-[#DFC07A]/60"
                >
                  <div className="min-w-0">
                    <div className="font-mono text-[11px] text-[#ECF1F7] truncate">
                      <span className={m === "post" ? "text-[#DFC07A] mr-2 font-bold" : "text-[#4EC49F] mr-2 font-bold"}>
                        {m.toUpperCase()}
                      </span>
                      {path}
                    </div>
                    <div className="mt-0.5 text-[10px] text-[#8FA2B7]">{info.summary || ""}</div>
                  </div>
                </button>
              ))
            )}
        </div>
      </div>

      <form onSubmit={runRequest} className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
        <h2 className="font-display text-base font-semibold text-[#F3F7FC]">Interactive REST API Tester</h2>
        <div className="flex gap-2">
          <select
            value={method}
            onChange={e => setMethod(e.target.value as "GET" | "POST")}
            className="rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-2 font-mono text-xs text-[#DFC07A]"
          >
            <option value="GET">GET</option>
            <option value="POST">POST</option>
          </select>
          <input
            value={endpoint}
            onChange={e => setEndpoint(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-2 font-mono text-xs text-[#ECF1F7]"
          />
          <button
            type="submit"
            disabled={running}
            className="inline-flex items-center gap-1 rounded-lg bg-[#DFC07A] px-3.5 py-2 text-xs font-semibold text-[#0D141D] disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            Send
          </button>
        </div>

        {method === "POST" && (
          <textarea
            rows={4}
            value={bodyDraft}
            onChange={e => setBodyDraft(e.target.value)}
            className="w-full rounded-lg border border-[#223042] bg-[#0D141D] p-3 font-mono text-xs text-[#ECF1F7]"
            placeholder='{"key": "value"}'
          />
        )}

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-[#8FA2B7]">
            <span>Response</span>
            {responseStatus !== null && (
              <span className={`font-mono font-bold ${responseStatus >= 200 && responseStatus < 300 ? "text-[#4EC49F]" : "text-rose-400"}`}>
                HTTP {responseStatus}
              </span>
            )}
          </div>
          <pre className="max-h-72 overflow-auto rounded-lg border border-[#223042] bg-[#0D141D] p-3 font-mono text-[11px] text-[#ECF1F7]">
            {responseText || "Click any OpenAPI endpoint on the left or press Send to inspect a live response."}
          </pre>
        </div>
      </form>
    </div>
  );
}

export function DevWorkflowsPanel() {
  const [workflows, setWorkflows] = useState<WorkflowItem[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ workflows: WorkflowItem[] }>("GET", "/api/developer/workflows");
      setWorkflows(res.workflows || []);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-base font-semibold text-[#F3F7FC]">GitHub Actions CI/CD Workflows</h2>
          <p className="text-xs text-[#8FA2B7]">
            Live inventory read directly from <span className="font-mono">.github/workflows/*.yml</span> using SHA-256-safe tarball downloads.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#2A3A4F] bg-[#111924] px-3 py-1.5 text-xs text-[#ECF1F7]"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </button>
      </div>

      {loading ? (
        <p className="text-xs text-[#7E92A8]">Scanning workflow files…</p>
      ) : workflows.length === 0 ? (
        <p className="text-xs text-[#7E92A8]">No workflow files found in .github/workflows.</p>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {workflows.map(w => (
            <div key={w.file} className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-[#F3F7FC]">{w.name}</div>
                  <div className="font-mono text-[11px] text-[#DFC07A]">.github/workflows/{w.file}</div>
                </div>
                <span className="font-mono text-[10px] text-[#7E92A8] shrink-0">{(w.sizeBytes / 1024).toFixed(1)} KB</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {w.platforms.length > 0 ? (
                  w.platforms.map(p => (
                    <span key={p} className="rounded border border-[#223042] bg-[#0D141D] px-2 py-0.5 font-mono text-[10px] text-[#4EC49F]">
                      {p}
                    </span>
                  ))
                ) : (
                  <span className="rounded border border-[#223042] bg-[#0D141D] px-2 py-0.5 font-mono text-[10px] text-[#8FA2B7]">
                    CI / Automation
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-xl border border-[#223042] bg-[#111924] p-4 text-xs text-[#8FA2B7] space-y-1">
        <div className="font-semibold text-[#F3F7FC]">Signing &amp; Release Notes</div>
        <p>
          Android APK/AAB and Desktop installers (Windows EXE/MSI, Linux AppImage/DEB/RPM, macOS DMG/PKG) build automatically on GitHub Actions. When platform signing secrets are not set, workflows emit unsigned artifacts plus <span className="font-mono text-[#ECF1F7]">SHA256SUMS.txt</span> cleanly instead of failing silently. See <span className="font-mono text-[#DFC07A]">docs/CI_CD_AND_SECRETS.md</span>.
        </p>
      </div>
    </div>
  );
}

interface FederationManifest {
  nodeId: string;
  name: string;
  region: string;
  version: string;
  protocol: string;
  schemaVersion: number;
  pqcEnabled: boolean;
  stunConfigured?: boolean;
  turnConfigured: boolean;
  iceMode?: "turn_relay" | "stun_assisted" | "local_lan_only";
  peerDigest: string;
  counts: Record<string, number>;
}

interface FederationPeer {
  id: string;
  label: string;
  peerUrl: string;
  nodeId: string;
  region: string;
  status: string;
  schemaVersion: number;
  peerDigest: string;
  latencyMs: number | null;
  lastError: string;
  lastSyncAt: number | null;
}

export function DevFederationPanel({ notify }: { notify: (msg: string) => void }) {
  const [localNode, setLocalNode] = useState<FederationManifest | null>(null);
  const [peers, setPeers] = useState<FederationPeer[]>([]);
  const [loading, setLoading] = useState(true);
  const [label, setLabel] = useState("");
  const [peerUrl, setPeerUrl] = useState("");
  const [region, setRegion] = useState("global");
  const [syncingId, setSyncingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ localNode: FederationManifest; peers: FederationPeer[] }>("GET", "/api/federation/peers");
      setLocalNode(res.localNode);
      setPeers(res.peers || []);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim() || !peerUrl.trim()) return;
    try {
      await apiRequest("POST", "/api/federation/peers", {
        label: label.trim(),
        peerUrl: peerUrl.trim(),
        region: region.trim() || "global"
      });
      setLabel("");
      setPeerUrl("");
      notify("Federation peer registered.");
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not add federation peer.");
    }
  };

  const handleSync = async (id: string) => {
    setSyncingId(id);
    try {
      const res = await apiRequest<{ latencyMs: number; schemaMatch: boolean }>("POST", `/api/federation/peers/${encodeURIComponent(id)}/sync`);
      notify(`Peer synced (${res.latencyMs}ms, schema ${res.schemaMatch ? "matched" : "differs"}).`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Peer sync failed.");
    } finally {
      setSyncingId(null);
      await load();
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiRequest("DELETE", `/api/federation/peers/${encodeURIComponent(id)}`);
      notify("Federation peer removed.");
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not remove peer.");
    }
  };

  return (
    <div className="space-y-5">
      {localNode && (
        <div className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
              <Radio className="h-4 w-4 text-[#4EC49F]" />
              Local Node Manifest
            </div>
            <span className="font-mono text-[11px] text-[#DFC07A]">{localNode.protocol} · Schema v{localNode.schemaVersion}</span>
          </div>
          <div className="grid gap-2 text-xs sm:grid-cols-2 lg:grid-cols-4 text-[#8FA2B7]">
            <div>Node ID: <span className="font-mono text-[#ECF1F7]">{localNode.nodeId}</span></div>
            <div>Region: <span className="font-mono text-[#ECF1F7]">{localNode.region}</span></div>
            <div>PQC: <span className="font-mono text-[#4EC49F]">{localNode.pqcEnabled ? "FIPS 203/204/205" : "Off"}</span></div>
            <div>
              ICE / Relay:{" "}
              <span className="font-mono text-[#ECF1F7]">
                {localNode.turnConfigured
                  ? "TURN Relay"
                  : localNode.stunConfigured
                  ? "AWENET STUN"
                  : "LAN / Host only"}
              </span>
            </div>
          </div>
          <div className="font-mono text-[10px] text-[#7E92A8] break-all">
            Digest: {localNode.peerDigest}
          </div>
        </div>
      )}

      <form onSubmit={handleAdd} className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-3">
        <div className="text-sm font-semibold text-[#F3F7FC]">Connect Remote AWENET Peer Server</div>
        <div className="grid gap-3 sm:grid-cols-4">
          <input
            required
            value={label}
            onChange={e => setLabel(e.target.value)}
            placeholder="Peer label (e.g. EU-Relay-1)"
            className="rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-2 text-xs text-[#ECF1F7]"
          />
          <input
            required
            value={peerUrl}
            onChange={e => setPeerUrl(e.target.value)}
            placeholder="https://node.example.org"
            className="sm:col-span-2 rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-2 font-mono text-xs text-[#ECF1F7]"
          />
          <div className="flex gap-2">
            <input
              value={region}
              onChange={e => setRegion(e.target.value)}
              placeholder="eu-west"
              className="w-24 rounded-lg border border-[#223042] bg-[#0D141D] px-2.5 py-2 font-mono text-xs text-[#ECF1F7]"
            />
            <button
              type="submit"
              className="flex-1 rounded-lg bg-[#DFC07A] px-3 py-2 text-xs font-semibold text-[#0D141D] hover:opacity-90"
            >
              Add Peer
            </button>
          </div>
        </div>
        <p className="text-[11px] text-[#7E92A8]">
          Live HTTP/HTTPS sync fetches <span className="font-mono">/api/federation/info</span>, checks schema compatibility, and records latency and SHA-256 digest. Loopback/private peers are blocked unless <span className="font-mono">AWENET_ALLOW_LOCAL_PEERS=1</span> is set on the server.
        </p>
      </form>

      <div className="space-y-2.5">
        {loading ? (
          <p className="text-xs text-[#7E92A8]">Loading federation peers…</p>
        ) : peers.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#2A3A4F] bg-[#111924] p-6 text-center text-xs text-[#8FA2B7]">
            No remote AWENET peer servers registered yet. Add an HTTPS peer above or use <span className="font-mono text-[#DFC07A]">npm run cli -- federation add</span>.
          </div>
        ) : (
          peers.map(p => (
            <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#223042] bg-[#111924] p-4">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-[#F3F7FC]">{p.label}</span>
                  <span
                    className={`rounded border px-2 py-0.5 font-mono text-[10px] uppercase ${
                      p.status === "online"
                        ? "border-[#4EC49F]/40 bg-[#0D141D] text-[#4EC49F]"
                        : p.status === "degraded"
                        ? "border-[#DFC07A]/40 bg-[#0D141D] text-[#DFC07A]"
                        : "border-[#2A3A4F] bg-[#0D141D] text-[#8FA2B7]"
                    }`}
                  >
                    {p.status}
                  </span>
                  {p.latencyMs !== null && (
                    <span className="font-mono text-[10px] text-[#4EC49F]">{p.latencyMs}ms</span>
                  )}
                </div>
                <div className="font-mono text-[11px] text-[#DFC07A] break-all">{p.peerUrl}</div>
                <div className="text-[11px] text-[#7E92A8]">
                  Region: {p.region} · Schema v{p.schemaVersion || "?"}
                  {p.peerDigest ? ` · Digest ${p.peerDigest.slice(0, 12)}…` : ""}
                  {p.lastError ? ` · Error: ${p.lastError}` : ""}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={syncingId === p.id}
                  onClick={() => void handleSync(p.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#2A3A4F] bg-[#0D141D] px-3 py-1.5 text-xs text-[#ECF1F7] disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncingId === p.id ? "animate-spin" : ""}`} />
                  Sync
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete(p.id)}
                  className="rounded-lg border border-[#2A3A4F] bg-[#0D141D] p-1.5 text-[#8FA2B7] hover:text-rose-400"
                  aria-label="Remove peer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

