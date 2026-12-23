import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Copy,
  Database,
  Globe,
  Hash,
  Link2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Square,
  Terminal,
  Trash2,
  Wrench
} from "lucide-react";
import { apiRequest } from "../../core/api";
import { useAwenet } from "../../context/AwenetContext";

interface Entitlements {
  networkSharePercent: number;
  privateReservePercent: number;
  accessMode: "public" | "hybrid" | "private";
  autoDns: boolean;
  autoDnsTier: string;
  edgeCachePercent: number;
  securityShieldPercent: number;
  replicationPercent: number;
  signWithAweId: boolean;
  summary: string;
}

interface BackendServiceItem {
  id: string;
  name: string;
  slug: string;
  serviceType: string;
  description: string;
  targetType: string;
  targetId: string;
  hostingNode: string;
  endpointBase: string;
  status: string;
  kvCount: number;
  runsCount: number;
  routes: Array<{ method: string; path: string; handler: string }>;
  entitlements: Entitlements;
}

interface NodeGroupRef {
  id: string;
  name: string;
  depth: number;
  totalNodes: number;
  onlineNodes: number;
}

interface SiteBindingItem {
  domain: string;
  bound: boolean;
  targetType: string;
  targetId: string;
  targetLabel?: string;
  onlineNodes: number;
  entitlements: Entitlements;
}

interface ToolCatalogItem {
  id: string;
  category: string;
  title: string;
  description: string;
  cli: string;
}

async function digestHex(algo: "SHA-256" | "SHA-512", input: string): Promise<string> {
  const buf = await crypto.subtle.digest(algo, new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf))
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig))
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
}

export function DevBackendServicesPanel() {
  const { nodes, notify } = useAwenet();
  const [services, setServices] = useState<BackendServiceItem[]>([]);
  const [groups, setGroups] = useState<NodeGroupRef[]>([]);
  const [loading, setLoading] = useState(true);

  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [serviceType, setServiceType] = useState<"api" | "site_backend" | "bot_backend" | "worker" | "webhook" | "cron">("api");
  const [targetValue, setTargetValue] = useState("auto:");

  const [selectedSvcId, setSelectedSvcId] = useState<string | null>(null);
  const [invokeMethod, setInvokeMethod] = useState<"GET" | "POST">("GET");
  const [invokePath, setInvokePath] = useState("/health");
  const [invokeBody, setInvokeBody] = useState('{"key":"hello","value":"awenet"}');
  const [invokeResult, setInvokeResult] = useState("");
  const [kvItems, setKvItems] = useState<Array<{ key: string; value: string }>>([]);
  const [kvKey, setKvKey] = useState("");
  const [kvVal, setKvVal] = useState("");
  const [logs, setLogs] = useState<Array<{ id: string; method: string; routePath: string; statusCode: number; latencyMs: number; summary: string }>>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [sRes, gRes] = await Promise.all([
        apiRequest<{ services: BackendServiceItem[] }>("GET", "/api/dev/services"),
        apiRequest<{ groups: NodeGroupRef[] }>("GET", "/api/nodes/groups")
      ]);
      setServices(sRes.services);
      setGroups(gRes.groups);
      if (!selectedSvcId && sRes.services.length > 0) setSelectedSvcId(sRes.services[0].id);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [selectedSvcId]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadServiceDetails = useCallback(async (id: string) => {
    try {
      const [kvRes, logRes] = await Promise.all([
        apiRequest<{ items: Array<{ key: string; value: string }> }>("GET", `/api/dev/services/${encodeURIComponent(id)}/kv`),
        apiRequest<{ logs: Array<{ id: string; method: string; routePath: string; statusCode: number; latencyMs: number; summary: string }> }>(
          "GET",
          `/api/dev/services/${encodeURIComponent(id)}/logs`
        )
      ]);
      setKvItems(kvRes.items);
      setLogs(logRes.logs);
    } catch {
      setKvItems([]);
      setLogs([]);
    }
  }, []);

  useEffect(() => {
    if (selectedSvcId) void loadServiceDetails(selectedSvcId);
  }, [selectedSvcId, loadServiceDetails]);

  const handleDeploy = async (e: React.FormEvent) => {
    e.preventDefault();
    const [targetType, targetId] = targetValue.split(":");
    try {
      const res = await apiRequest<{ service: BackendServiceItem }>("POST", "/api/dev/services", {
        name: name.trim(),
        slug: slug.trim().toLowerCase(),
        serviceType,
        targetType: targetType || "auto",
        targetId: targetId || "",
        routes: [
          { method: "GET", path: "/health", handler: "health", statusCode: 200 },
          { method: "GET", path: "/kv", handler: "kv_list", statusCode: 200 },
          { method: "POST", path: "/kv", handler: "kv_set", statusCode: 200 },
          { method: "POST", path: "/echo", handler: "echo", statusCode: 200 }
        ]
      });
      setName("");
      setSlug("");
      setSelectedSvcId(res.service.id);
      notify(`Backend service "${res.service.slug}" deployed to ${res.service.hostingNode}.`);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not deploy backend service.");
    }
  };

  const handleAction = async (id: string, action: "start" | "pause" | "stop" | "restart") => {
    try {
      await apiRequest("POST", `/api/dev/services/${encodeURIComponent(id)}/action`, { action });
      await load();
      notify(`Service ${action} applied.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Action failed.");
    }
  };

  const handleInvoke = async () => {
    if (!selectedSvcId) return;
    let body: Record<string, unknown> = {};
    if (invokeMethod === "POST" && invokeBody.trim()) {
      try {
        body = JSON.parse(invokeBody) as Record<string, unknown>;
      } catch {
        notify("Invalid JSON body.");
        return;
      }
    }
    try {
      const res = await apiRequest<Record<string, unknown>>(
        "POST",
        `/api/dev/services/${encodeURIComponent(selectedSvcId)}/invoke`,
        { method: invokeMethod, path: invokePath, body }
      );
      setInvokeResult(JSON.stringify(res, null, 2));
      await loadServiceDetails(selectedSvcId);
      await load();
    } catch (err) {
      setInvokeResult(err instanceof Error ? err.message : "Invoke failed");
    }
  };

  const handleSaveKv = async () => {
    if (!selectedSvcId || !kvKey.trim()) return;
    try {
      await apiRequest("PUT", `/api/dev/services/${encodeURIComponent(selectedSvcId)}/kv`, {
        key: kvKey.trim(),
        value: kvVal
      });
      setKvKey("");
      setKvVal("");
      await loadServiceDetails(selectedSvcId);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : "KV write failed.");
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
      <div className="xl:col-span-5 space-y-4">
        <form onSubmit={handleDeploy} className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#F3F7FC]">
              <Server className="h-4 w-4 text-[#DFC07A]" /> Deploy Network Backend
            </div>
            <span className="text-[10px] text-[#4EC49F] font-mono">Safe Declarative + KV</span>
          </div>
          <p className="text-[11px] text-[#8FA2B7]">
            Host REST APIs, site backends, bot backends, webhooks, and worker services pinned to specific AWENET nodes or nested node groups.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <input
              required
              value={name}
              onChange={e => {
                setName(e.target.value);
                if (!slug) setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""));
              }}
              placeholder="Service name"
              className="rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-2 text-xs text-[#F3F7FC]"
            />
            <input
              required
              value={slug}
              onChange={e => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))}
              placeholder="url-slug"
              className="rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-2 font-mono text-xs text-[#F3F7FC]"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <select
              value={serviceType}
              onChange={e => setServiceType(e.target.value as typeof serviceType)}
              className="rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-2 text-xs text-[#F3F7FC]"
            >
              <option value="api">REST API</option>
              <option value="site_backend">Site Backend</option>
              <option value="bot_backend">Bot Backend</option>
              <option value="worker">Worker Job</option>
              <option value="webhook">Webhook Handler</option>
              <option value="cron">Cron Service</option>
            </select>
            <select
              value={targetValue}
              onChange={e => setTargetValue(e.target.value)}
              className="rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-2 text-xs text-[#F3F7FC]"
            >
              <option value="auto:">Auto Mesh Pool</option>
              {nodes.map(n => (
                <option key={n.nodeId} value={`node:${n.nodeId}`}>
                  Node: {n.clusterName}
                </option>
              ))}
              {groups.map(g => (
                <option key={g.id} value={`group:${g.id}`}>
                  Group: {g.name} ({g.onlineNodes}/{g.totalNodes})
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            className="w-full rounded-lg bg-[#DFC07A] py-2 text-xs font-semibold text-[#0A0F16] flex items-center justify-center gap-1.5"
          >
            <Plus className="h-3.5 w-3.5" /> Deploy Backend Service
          </button>
        </form>

        {/* Service List */}
        <div className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#F3F7FC]">
              Deployed Services ({services.length})
            </span>
            <button onClick={() => void load()} className="text-[#8FA2B7] hover:text-[#DFC07A]">
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
          {services.length === 0 ? (
            <div className="py-6 text-center text-xs text-[#8FA2B7]">No backend services deployed yet.</div>
          ) : (
            <div className="space-y-2">
              {services.map(svc => {
                const selected = svc.id === selectedSvcId;
                return (
                  <div
                    key={svc.id}
                    onClick={() => setSelectedSvcId(svc.id)}
                    className={`cursor-pointer rounded-lg border p-3 space-y-1.5 transition ${
                      selected ? "border-[#DFC07A] bg-[#0D141D]" : "border-[#223042] bg-[#0A0F16]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`h-2 w-2 rounded-full shrink-0 ${
                            svc.status === "running" ? "bg-[#4EC49F]" : svc.status === "paused" ? "bg-[#DFC07A]" : "bg-[#8FA2B7]"
                          }`}
                        />
                        <span className="truncate text-xs font-semibold text-[#F3F7FC]">{svc.name}</span>
                        <span className="text-[10px] font-mono text-[#DFC07A]">{svc.serviceType}</span>
                      </div>
                      <div className="flex items-center gap-1" onClick={e => e.stopPropagation()}>
                        <button onClick={() => void handleAction(svc.id, svc.status === "running" ? "pause" : "start")} className="p-1 rounded border border-[#223042] text-[#D7DFEC]">
                          {svc.status === "running" ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                        </button>
                        <button onClick={() => void handleAction(svc.id, "stop")} className="p-1 rounded border border-[#223042] text-[#D7DFEC]">
                          <Square className="h-3 w-3" />
                        </button>
                        <button
                          onClick={async () => {
                            await apiRequest("DELETE", `/api/dev/services/${encodeURIComponent(svc.id)}`);
                            if (selectedSvcId === svc.id) setSelectedSvcId(null);
                            await load();
                          }}
                          className="p-1 rounded border border-[#223042] text-rose-400"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                    <div className="font-mono text-[10px] text-[#4EC49F] truncate">{svc.endpointBase}/*</div>
                    <div className="flex flex-wrap gap-2 text-[10px] text-[#8FA2B7]">
                      <span>Host: {svc.hostingNode}</span>
                      <span>KV: {svc.kvCount}</span>
                      <span>Runs: {svc.runsCount}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Right: Live Invoke, KV Store & Execution Logs */}
      <div className="xl:col-span-7 space-y-4">
        <div className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#F3F7FC]">
            <Terminal className="h-4 w-4 text-[#4EC49F]" /> Live Route Tester
          </div>
          <div className="flex flex-wrap gap-2">
            <select
              value={invokeMethod}
              onChange={e => setInvokeMethod(e.target.value as "GET" | "POST")}
              className="rounded-lg border border-[#223042] bg-[#0A0F16] px-2 py-1.5 font-mono text-xs text-[#DFC07A]"
            >
              <option value="GET">GET</option>
              <option value="POST">POST</option>
            </select>
            <input
              value={invokePath}
              onChange={e => setInvokePath(e.target.value)}
              className="flex-1 min-w-[140px] rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-1.5 font-mono text-xs text-[#F3F7FC]"
            />
            <button
              onClick={() => void handleInvoke()}
              disabled={!selectedSvcId}
              className="rounded-lg bg-[#4EC49F] px-3.5 py-1.5 text-xs font-semibold text-[#0A0F16] disabled:opacity-40"
            >
              Invoke Live
            </button>
          </div>
          {invokeMethod === "POST" && (
            <textarea
              rows={2}
              value={invokeBody}
              onChange={e => setInvokeBody(e.target.value)}
              className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] p-2 font-mono text-[11px] text-[#D7DFEC]"
            />
          )}
          {invokeResult && (
            <pre className="max-h-48 overflow-auto rounded-lg border border-[#223042] bg-[#0A0F16] p-2.5 font-mono text-[11px] text-[#4EC49F]">
              {invokeResult}
            </pre>
          )}
        </div>

        <div className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#F3F7FC]">
            <Database className="h-4 w-4 text-[#DFC07A]" /> Service Persistent KV Store ({kvItems.length})
          </div>
          <div className="flex gap-2">
            <input value={kvKey} onChange={e => setKvKey(e.target.value)} placeholder="key" className="w-1/3 rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-1.5 font-mono text-xs text-[#F3F7FC]" />
            <input value={kvVal} onChange={e => setKvVal(e.target.value)} placeholder="value" className="flex-1 rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-1.5 font-mono text-xs text-[#F3F7FC]" />
            <button onClick={() => void handleSaveKv()} disabled={!selectedSvcId || !kvKey.trim()} className="rounded-lg bg-[#DFC07A] px-3 py-1.5 text-xs font-semibold text-[#0A0F16] disabled:opacity-40">
              Set
            </button>
          </div>
          <div className="max-h-36 overflow-y-auto space-y-1">
            {kvItems.map(item => (
              <div key={item.key} className="flex items-center justify-between gap-2 rounded bg-[#0A0F16] border border-[#223042] px-2.5 py-1.5 font-mono text-[11px]">
                <span className="text-[#DFC07A] truncate">{item.key}</span>
                <span className="text-[#D7DFEC] truncate flex-1 text-right">{item.value}</span>
                <button
                  onClick={async () => {
                    if (!selectedSvcId) return;
                    await apiRequest("DELETE", `/api/dev/services/${encodeURIComponent(selectedSvcId)}/kv/${encodeURIComponent(item.key)}`);
                    await loadServiceDetails(selectedSvcId);
                  }}
                  className="text-rose-400"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#F3F7FC]">
            <Activity className="h-4 w-4 text-[#DFC07A]" /> Execution Logs ({logs.length})
          </div>
          <div className="max-h-40 overflow-y-auto space-y-1">
            {logs.length === 0 ? (
              <div className="text-[11px] text-[#8FA2B7]">No requests recorded yet.</div>
            ) : (
              logs.map(l => (
                <div key={l.id} className="flex items-center justify-between gap-2 rounded bg-[#0A0F16] border border-[#223042] px-2.5 py-1 font-mono text-[10px]">
                  <span className="text-[#DFC07A]">{l.method} {l.routePath}</span>
                  <span className="text-[#8FA2B7]">{l.summary}</span>
                  <span className={l.statusCode < 400 ? "text-[#4EC49F]" : "text-rose-400"}>{l.statusCode} · {l.latencyMs}ms</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function DevToolsWorkbenchPanel() {
  const { sites, nodes, notify } = useAwenet();
  const [catalog, setCatalog] = useState<ToolCatalogItem[]>([]);
  const [search, setSearch] = useState("");
  const [bindings, setBindings] = useState<SiteBindingItem[]>([]);
  const [groups, setGroups] = useState<NodeGroupRef[]>([]);

  // Site binding form
  const [bindDomain, setBindDomain] = useState("");
  const [bindTarget, setBindTarget] = useState("");

  // Interactive crypto/encoding/json tools
  const [toolInput, setToolInput] = useState('{"network":"awenet","version":"1.0"}');
  const [hmacSecret, setHmacSecret] = useState("awenet-secret");
  const [toolOut, setToolOut] = useState("");
  const [regexPattern, setRegexPattern] = useState("^[a-z0-9-]+\\.awe$");
  const [regexSample, setRegexSample] = useState("my-app.awe");
  const [regexOut, setRegexOut] = useState("");

  const load = useCallback(async () => {
    try {
      const [tRes, bRes, gRes] = await Promise.all([
        apiRequest<{ tools: ToolCatalogItem[] }>("GET", "/api/dev/tools"),
        apiRequest<{ bindings: SiteBindingItem[] }>("GET", "/api/sites/bindings"),
        apiRequest<{ groups: NodeGroupRef[] }>("GET", "/api/nodes/groups")
      ]);
      setCatalog(tRes.tools);
      setBindings(bRes.bindings);
      setGroups(gRes.groups);
      if (!bindDomain && sites.length > 0) setBindDomain(sites[0].domain);
      if (!bindTarget && nodes.length > 0) setBindTarget(`node:${nodes[0].nodeId}`);
    } catch {
      // ignore
    }
  }, [bindDomain, bindTarget, nodes, sites]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleBindSite = async () => {
    if (!bindDomain || !bindTarget) return;
    const [targetType, targetId] = bindTarget.split(":");
    try {
      await apiRequest("PUT", `/api/sites/${encodeURIComponent(bindDomain)}/binding`, {
        targetType,
        targetId,
        failoverEnabled: true
      });
      notify(`Bound ${bindDomain} to ${targetType} ${targetId}.`);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not bind site.");
    }
  };

  const filteredTools = catalog.filter(t => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return t.title.toLowerCase().includes(q) || t.description.toLowerCase().includes(q) || t.category.toLowerCase().includes(q) || t.cli.toLowerCase().includes(q);
  });

  return (
    <div className="space-y-4">
      {/* Site <-> Node Binding */}
      <div className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#F3F7FC]">
            <Link2 className="h-4 w-4 text-[#DFC07A]" /> Site ↔ Node / Group Binding
          </div>
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#4EC49F] bg-[#4EC49F]/10 border border-[#4EC49F]/30 px-2 py-0.5 rounded">
            <ShieldCheck className="h-3 w-3" /> Sign with AWE-ID ALWAYS ON
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          <select value={bindDomain} onChange={e => setBindDomain(e.target.value)} className="flex-1 min-w-[160px] rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-2 text-xs text-[#F3F7FC]">
            <option value="">Select site domain</option>
            {sites.map(s => (
              <option key={s.domain} value={s.domain}>{s.domain}</option>
            ))}
          </select>
          <select value={bindTarget} onChange={e => setBindTarget(e.target.value)} className="flex-1 min-w-[180px] rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-2 text-xs text-[#F3F7FC]">
            <option value="">Select target node or group</option>
            {nodes.map(n => (
              <option key={n.nodeId} value={`node:${n.nodeId}`}>Node: {n.clusterName}</option>
            ))}
            {groups.map(g => (
              <option key={g.id} value={`group:${g.id}`}>Group: {g.name}</option>
            ))}
          </select>
          <button onClick={() => void handleBindSite()} disabled={!bindDomain || !bindTarget} className="rounded-lg bg-[#DFC07A] px-4 py-2 text-xs font-semibold text-[#0A0F16] disabled:opacity-40">
            Bind Site
          </button>
        </div>
        {bindings.length > 0 && (
          <div className="grid gap-2 md:grid-cols-2">
            {bindings.map(b => (
              <div key={b.domain} className="rounded-lg border border-[#223042] bg-[#0A0F16] p-2.5 text-[11px] space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-semibold text-[#DFC07A]">{b.domain}</span>
                  <span className="text-[10px] uppercase text-[#4EC49F]">{b.entitlements.accessMode} ({b.entitlements.networkSharePercent}%)</span>
                </div>
                <div className="text-[#8FA2B7]">
                  Target: {b.targetType} · {b.targetLabel || b.targetId} · Auto DNS: {b.entitlements.autoDns ? "ON" : "OFF"} · Cache: {b.entitlements.edgeCachePercent}% · Security: {b.entitlements.securityShieldPercent}%
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Interactive Workbench */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#F3F7FC]">
            <Hash className="h-4 w-4 text-[#DFC07A]" /> Crypto, Encoding & JSON Workbench
          </div>
          <textarea rows={4} value={toolInput} onChange={e => setToolInput(e.target.value)} className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] p-2 font-mono text-[11px] text-[#F3F7FC]" />
          <input value={hmacSecret} onChange={e => setHmacSecret(e.target.value)} placeholder="HMAC secret" className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-1.5 font-mono text-[11px] text-[#D7DFEC]" />
          <div className="flex flex-wrap gap-1.5 text-[10px]">
            <button onClick={async () => setToolOut(`SHA-256:\n${await digestHex("SHA-256", toolInput)}`)} className="px-2 py-1 rounded bg-[#0A0F16] border border-[#223042] text-[#DFC07A]">SHA-256</button>
            <button onClick={async () => setToolOut(`SHA-512:\n${await digestHex("SHA-512", toolInput)}`)} className="px-2 py-1 rounded bg-[#0A0F16] border border-[#223042] text-[#DFC07A]">SHA-512</button>
            <button onClick={async () => setToolOut(`HMAC-SHA256:\n${await hmacHex(hmacSecret, toolInput)}`)} className="px-2 py-1 rounded bg-[#0A0F16] border border-[#223042] text-[#4EC49F]">HMAC</button>
            <button onClick={() => setToolOut(btoa(unescape(encodeURIComponent(toolInput))))} className="px-2 py-1 rounded bg-[#0A0F16] border border-[#223042] text-[#D7DFEC]">B64 Encode</button>
            <button onClick={() => { try { setToolOut(decodeURIComponent(escape(atob(toolInput.trim())))); } catch { setToolOut("Invalid Base64"); } }} className="px-2 py-1 rounded bg-[#0A0F16] border border-[#223042] text-[#D7DFEC]">B64 Decode</button>
            <button onClick={() => { try { setToolOut(JSON.stringify(JSON.parse(toolInput), null, 2)); } catch { setToolOut("Invalid JSON"); } }} className="px-2 py-1 rounded bg-[#0A0F16] border border-[#223042] text-[#D7DFEC]">JSON Pretty</button>
            <button onClick={() => { try { setToolOut(JSON.stringify(JSON.parse(toolInput))); } catch { setToolOut("Invalid JSON"); } }} className="px-2 py-1 rounded bg-[#0A0F16] border border-[#223042] text-[#D7DFEC]">JSON Minify</button>
            <button onClick={() => setToolOut(crypto.randomUUID())} className="px-2 py-1 rounded bg-[#0A0F16] border border-[#223042] text-[#4EC49F]">UUID v4</button>
            <button onClick={() => setToolOut(`awe_tok_${Array.from(crypto.getRandomValues(new Uint8Array(18))).map(b => b.toString(16).padStart(2, "0")).join("")}`)} className="px-2 py-1 rounded bg-[#0A0F16] border border-[#223042] text-[#4EC49F]">Secure Token</button>
          </div>
          {toolOut && <pre className="max-h-32 overflow-auto rounded-lg border border-[#223042] bg-[#0A0F16] p-2 font-mono text-[11px] text-[#4EC49F] whitespace-pre-wrap break-all">{toolOut}</pre>}
        </div>

        <div className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#F3F7FC]">
            <Wrench className="h-4 w-4 text-[#4EC49F]" /> Safe Regex Tester & Snippet Gen
          </div>
          <input value={regexPattern} onChange={e => setRegexPattern(e.target.value)} placeholder="Regex pattern" className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-1.5 font-mono text-xs text-[#DFC07A]" />
          <input value={regexSample} onChange={e => setRegexSample(e.target.value)} placeholder="Sample string" className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-1.5 font-mono text-xs text-[#F3F7FC]" />
          <button
            onClick={() => {
              if (/(\+|\*|\{[0-9,]+\})\s*\)(\+|\*|\{[0-9,]+\})/.test(regexPattern)) {
                setRegexOut("Blocked: unsafe nested quantifier regex.");
                return;
              }
              try {
                const m = regexSample.match(new RegExp(regexPattern, "i"));
                setRegexOut(m ? `MATCH: ${JSON.stringify(m)}` : "NO MATCH");
              } catch (err) {
                setRegexOut(err instanceof Error ? err.message : "Invalid regex");
              }
            }}
            className="rounded-lg bg-[#4EC49F] px-3 py-1.5 text-xs font-semibold text-[#0A0F16]"
          >
            Test Regex
          </button>
          {regexOut && <div className="rounded-lg border border-[#223042] bg-[#0A0F16] p-2 font-mono text-[11px] text-[#D7DFEC]">{regexOut}</div>}
          <div className="pt-2 border-t border-[#223042] text-[10px] text-[#8FA2B7] font-mono">
            Quick CLI: <span className="text-[#DFC07A]">npm run cli -- dev tools --json</span>
          </div>
        </div>
      </div>

      {/* Full Searchable Tools Catalog */}
      <div className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#F3F7FC]">
            <Globe className="h-4 w-4 text-[#DFC07A]" /> Developer & CLI Tools Suite ({filteredTools.length})
          </div>
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search tools or CLI commands…"
            className="w-64 rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-1.5 text-xs text-[#F3F7FC]"
          />
        </div>
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {filteredTools.map(tool => (
            <div key={tool.id} className="rounded-lg border border-[#223042] bg-[#0A0F16] p-3 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#F3F7FC]">{tool.title}</span>
                <span className="text-[10px] text-[#DFC07A]">{tool.category}</span>
              </div>
              <p className="text-[11px] text-[#8FA2B7] leading-snug">{tool.description}</p>
              <button
                onClick={() => {
                  void navigator.clipboard?.writeText(`npm run cli -- ${tool.cli.replace(/^awenet\s+/, "")}`);
                  notify(`Copied CLI command: ${tool.cli}`);
                }}
                className="flex w-full items-center justify-between rounded bg-[#111924] border border-[#223042] px-2 py-1 font-mono text-[10px] text-[#4EC49F]"
              >
                <span className="truncate">{tool.cli}</span>
                <Copy className="h-3 w-3 shrink-0" />
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
