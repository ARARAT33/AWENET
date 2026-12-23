import React, { useCallback, useEffect, useState } from "react";
import {
  Copy,
  GitBranch,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  Webhook,
  Zap
} from "lucide-react";
import { apiRequest } from "../../core/api";
import { useAwenet } from "../../context/AwenetContext";
import {
  LiveTelemetryBoard,
  LiveTopologyGraph,
  type TelemetryData,
  type TopologyGraphData
} from "./TopologyAndTelemetryViz";

interface WebhookItem {
  id: string;
  name: string;
  targetUrl: string;
  targetKind: string;
  events: string[];
  secretPreview: string;
  status: "active" | "paused";
  deliveriesCount: number;
  lastStatus: number | null;
  lastDeliveryAt: number | null;
}

interface BridgeItem {
  id: string;
  name: string;
  description: string;
  triggerEvent: string;
  actionType: "backend_kv" | "webhook" | "messenger_alert" | "audit_log";
  targetRef: string;
  status: "active" | "paused";
  runsCount: number;
  lastStatus: string;
  lastRunAt: number | null;
}

interface DeliveryLog {
  id: string;
  eventName: string;
  statusCode: number;
  latencyMs: number;
  ok: boolean;
  responsePreview: string;
  createdAt: number;
}

export function DevApiHubPanel() {
  const { notify } = useAwenet();
  const [webhooks, setWebhooks] = useState<WebhookItem[]>([]);
  const [bridges, setBridges] = useState<BridgeItem[]>([]);
  const [telemetry, setTelemetry] = useState<TelemetryData | null>(null);
  const [graph, setGraph] = useState<TopologyGraphData | null>(null);
  const [loading, setLoading] = useState(true);

  // Webhook form
  const [whName, setWhName] = useState("");
  const [whUrl, setWhUrl] = useState("/api/backend/");
  const [whEvents, setWhEvents] = useState("*");
  const [newSecret, setNewSecret] = useState<string | null>(null);
  const [selectedWhDeliveries, setSelectedWhDeliveries] = useState<{ id: string; rows: DeliveryLog[] } | null>(null);

  // Bridge form
  const [brName, setBrName] = useState("");
  const [brTrigger, setBrTrigger] = useState("manual");
  const [brAction, setBrAction] = useState<BridgeItem["actionType"]>("audit_log");
  const [brTarget, setBrTarget] = useState("");

  // Batch runner
  const [batchKeys, setBatchKeys] = useState("health,nodes,groups,sites,services,graph_stats");
  const [batchOutput, setBatchOutput] = useState<string>("");

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [whRes, brRes, telRes, grRes] = await Promise.all([
        apiRequest<{ webhooks: WebhookItem[] }>("GET", "/api/dev/webhooks"),
        apiRequest<{ bridges: BridgeItem[] }>("GET", "/api/dev/bridges"),
        apiRequest<TelemetryData>("GET", "/api/dev/telemetry"),
        apiRequest<TopologyGraphData>("GET", "/api/v1/graph")
      ]);
      setWebhooks(whRes.webhooks || []);
      setBridges(brRes.bridges || []);
      setTelemetry(telRes);
      setGraph(grRes);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not load API Hub.");
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleCreateWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const events = whEvents.split(",").map(s => s.trim()).filter(Boolean);
      const res = await apiRequest<{ webhook: WebhookItem; signingSecret: string }>("POST", "/api/dev/webhooks", {
        name: whName,
        targetUrl: whUrl,
        events: events.length > 0 ? events : ["*"]
      });
      setNewSecret(res.signingSecret);
      setWhName("");
      notify("Signed webhook created. Copy your secret now — it is only shown once.");
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to create webhook.");
    }
  };

  const handleTestWebhook = async (wh: WebhookItem) => {
    try {
      const res = await apiRequest<{ ok: boolean; delivery: DeliveryLog }>(
        "POST",
        `/api/dev/webhooks/${wh.id}/test`,
        { event: "webhook.ping", payload: { source: "DeveloperDash" } }
      );
      notify(`Delivery ${res.ok ? "succeeded" : "returned error"}: HTTP ${res.delivery.statusCode} (${res.delivery.latencyMs}ms)`);
      const logs = await apiRequest<{ deliveries: DeliveryLog[] }>("GET", `/api/dev/webhooks/${wh.id}/deliveries`);
      setSelectedWhDeliveries({ id: wh.id, rows: logs.deliveries });
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Webhook test failed.");
    }
  };

  const handleToggleWebhook = async (wh: WebhookItem) => {
    try {
      const status = wh.status === "active" ? "paused" : "active";
      await apiRequest("PATCH", `/api/dev/webhooks/${wh.id}`, { status });
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not update webhook.");
    }
  };

  const handleDeleteWebhook = async (id: string) => {
    try {
      await apiRequest("DELETE", `/api/dev/webhooks/${id}`);
      if (selectedWhDeliveries?.id === id) setSelectedWhDeliveries(null);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not delete webhook.");
    }
  };

  const handleCreateBridge = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest("POST", "/api/dev/bridges", {
        name: brName,
        triggerEvent: brTrigger,
        actionType: brAction,
        targetRef: brTarget
      });
      setBrName("");
      setBrTarget("");
      notify("Connection bridge created.");
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to create bridge.");
    }
  };

  const handleTriggerBridge = async (br: BridgeItem) => {
    try {
      const res = await apiRequest<{ ok: boolean; latencyMs: number; detail: Record<string, unknown> }>(
        "POST",
        `/api/dev/bridges/${br.id}/trigger`,
        { payload: { triggeredFrom: "DeveloperDash", at: Date.now() } }
      );
      notify(`Bridge ${res.ok ? "executed" : "failed"} in ${res.latencyMs}ms`);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Bridge trigger failed.");
    }
  };

  const handleDeleteBridge = async (id: string) => {
    try {
      await apiRequest("DELETE", `/api/dev/bridges/${id}`);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not delete bridge.");
    }
  };

  const handleRunBatch = async () => {
    try {
      const queries = batchKeys.split(",").map(s => s.trim()).filter(Boolean);
      const res = await apiRequest("POST", "/api/v1/batch", { queries });
      setBatchOutput(JSON.stringify(res, null, 2));
      notify(`Batch API returned ${queries.length} queries in 1 round-trip.`);
      await loadAll();
    } catch (err) {
      setBatchOutput(err instanceof Error ? err.message : "Batch error");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold text-[#F3F7FC]">API Hub, Webhooks, Bridges &amp; Live Graph</h2>
          <p className="text-xs text-[#8FA2B7]">
            Real signed HMAC webhooks, cross-module event bridges, unified batch API, and live SQLite telemetry.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#223042] bg-[#111924] px-3 py-1.5 text-xs font-medium text-[#ECF1F7] hover:border-[#32455D] disabled:opacity-50 whitespace-nowrap"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh live data
        </button>
      </div>

      {/* Live Topology Graph */}
      <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
          <GitBranch className="h-4 w-4 text-[#DFC07A]" />
          Live Mesh &amp; API Topology Graph
        </div>
        <LiveTopologyGraph graph={graph} />
      </section>

      {/* Live API Telemetry */}
      <LiveTelemetryBoard telemetry={telemetry} />

      {/* Webhooks + Bridges */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Outbound HMAC Webhooks */}
        <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
            <Webhook className="h-4 w-4 text-[#E87A90]" />
            Signed HMAC Webhooks
          </div>
          <form onSubmit={handleCreateWebhook} className="space-y-2.5">
            <input
              required
              value={whName}
              onChange={e => setWhName(e.target.value)}
              placeholder="Webhook name (e.g. Deploy Notify)"
              className="w-full rounded-lg border border-[#223042] bg-[#0B1119] px-3 py-2 text-xs text-[#ECF1F7]"
            />
            <input
              required
              value={whUrl}
              onChange={e => setWhUrl(e.target.value)}
              placeholder="https://example.com/hook or /api/backend/my-api"
              className="w-full rounded-lg border border-[#223042] bg-[#0B1119] px-3 py-2 font-mono text-xs text-[#ECF1F7]"
            />
            <div className="flex gap-2">
              <input
                value={whEvents}
                onChange={e => setWhEvents(e.target.value)}
                placeholder="Events: *, node.changed, site.published"
                className="flex-1 rounded-lg border border-[#223042] bg-[#0B1119] px-3 py-2 font-mono text-xs text-[#ECF1F7]"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#DFC07A] px-3.5 py-2 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296] whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                Add
              </button>
            </div>
          </form>

          {newSecret && (
            <div className="rounded-lg border border-[#4EC49F]/40 bg-[#4EC49F]/10 p-3 text-xs space-y-1">
              <div className="font-semibold text-[#4EC49F]">One-time HMAC signing secret</div>
              <div className="flex items-center justify-between gap-2">
                <code className="truncate font-mono text-[#ECF1F7]">{newSecret}</code>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(newSecret);
                    notify("Secret copied.");
                  }}
                  className="inline-flex items-center gap-1 rounded border border-[#4EC49F]/40 px-2 py-1 text-[11px] text-[#4EC49F]"
                >
                  <Copy className="h-3 w-3" />
                  Copy
                </button>
              </div>
            </div>
          )}

          <div className="divide-y divide-[#1E2C3D]">
            {webhooks.length === 0 ? (
              <p className="py-4 text-xs text-[#7E92A8]">No webhooks registered yet.</p>
            ) : (
              webhooks.map(wh => (
                <div key={wh.id} className="py-3 space-y-1.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-[#ECF1F7]">{wh.name}</div>
                      <div className="truncate font-mono text-[11px] text-[#7E92A8]">{wh.targetUrl}</div>
                      <div className="text-[11px] text-[#8FA2B7]">
                        {wh.status} · {wh.deliveriesCount} deliveries
                        {wh.lastStatus ? ` · last HTTP ${wh.lastStatus}` : ""}
                        {" · "}
                        {wh.secretPreview}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleTestWebhook(wh)}
                        title="Send signed test event"
                        className="rounded-lg border border-[#223042] p-1.5 text-[#4EC49F] hover:bg-[#16202E]"
                      >
                        <Send className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleWebhook(wh)}
                        title={wh.status === "active" ? "Pause webhook" : "Resume webhook"}
                        className="rounded-lg border border-[#223042] p-1.5 text-[#DFC07A] hover:bg-[#16202E]"
                      >
                        {wh.status === "active" ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteWebhook(wh.id)}
                        title="Delete webhook"
                        className="rounded-lg border border-[#223042] p-1.5 text-rose-300 hover:bg-[#16202E]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          {selectedWhDeliveries && selectedWhDeliveries.rows.length > 0 && (
            <div className="rounded-lg border border-[#223042] bg-[#0B1119] p-3 space-y-1.5 text-[11px] font-mono">
              <div className="text-[#8FA2B7]">Recent delivery log</div>
              {selectedWhDeliveries.rows.slice(0, 4).map(d => (
                <div key={d.id} className="flex items-center justify-between gap-2">
                  <span className={d.ok ? "text-[#4EC49F]" : "text-rose-300"}>HTTP {d.statusCode}</span>
                  <span className="truncate text-[#ECF1F7]">{d.eventName}</span>
                  <span className="text-[#7E92A8]">{d.latencyMs}ms</span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Declarative Connection Bridges */}
        <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
            <Zap className="h-4 w-4 text-[#F2A65A]" />
            Cross-Module Connection Bridges
          </div>
          <form onSubmit={handleCreateBridge} className="space-y-2.5">
            <input
              required
              value={brName}
              onChange={e => setBrName(e.target.value)}
              placeholder="Bridge name (e.g. Node Change → KV Log)"
              className="w-full rounded-lg border border-[#223042] bg-[#0B1119] px-3 py-2 text-xs text-[#ECF1F7]"
            />
            <div className="grid gap-2 sm:grid-cols-2">
              <select
                value={brTrigger}
                onChange={e => setBrTrigger(e.target.value)}
                className="rounded-lg border border-[#223042] bg-[#0B1119] px-3 py-2 text-xs text-[#ECF1F7]"
              >
                <option value="manual">Manual trigger</option>
                <option value="node.changed">Node changed</option>
                <option value="site.published">Site published</option>
                <option value="backend.invoked">Backend invoked</option>
                <option value="webhook.event">Webhook event</option>
                <option value="schedule.ping">Schedule ping</option>
              </select>
              <select
                value={brAction}
                onChange={e => setBrAction(e.target.value as BridgeItem["actionType"])}
                className="rounded-lg border border-[#223042] bg-[#0B1119] px-3 py-2 text-xs text-[#ECF1F7]"
              >
                <option value="audit_log">Write audit log</option>
                <option value="backend_kv">Write Backend KV</option>
                <option value="webhook">Forward to Webhook</option>
                <option value="messenger_alert">Post Messenger alert</option>
              </select>
            </div>
            <div className="flex gap-2">
              <input
                value={brTarget}
                onChange={e => setBrTarget(e.target.value)}
                placeholder="Target ID / slug (service, webhook, or channel)"
                className="flex-1 rounded-lg border border-[#223042] bg-[#0B1119] px-3 py-2 font-mono text-xs text-[#ECF1F7]"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#DFC07A] px-3.5 py-2 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296] whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                Connect
              </button>
            </div>
          </form>

          <div className="divide-y divide-[#1E2C3D]">
            {bridges.length === 0 ? (
              <p className="py-4 text-xs text-[#7E92A8]">No connection bridges created yet.</p>
            ) : (
              bridges.map(br => (
                <div key={br.id} className="flex items-start justify-between gap-2 py-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-[#ECF1F7]">{br.name}</div>
                    <div className="font-mono text-[11px] text-[#7E92A8]">
                      {br.triggerEvent} → {br.actionType}
                      {br.targetRef ? ` (${br.targetRef})` : ""}
                    </div>
                    <div className="text-[11px] text-[#8FA2B7]">
                      {br.status} · {br.runsCount} runs{br.lastStatus ? ` · last: ${br.lastStatus}` : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleTriggerBridge(br)}
                      title="Execute bridge now"
                      className="inline-flex items-center gap-1 rounded-lg border border-[#4EC49F]/40 px-2.5 py-1.5 text-[11px] font-medium text-[#4EC49F] hover:bg-[#4EC49F]/10 whitespace-nowrap"
                    >
                      <Play className="h-3 w-3" />
                      Run
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteBridge(br.id)}
                      title="Delete bridge"
                      className="rounded-lg border border-[#223042] p-1.5 text-rose-300 hover:bg-[#16202E]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      {/* Unified Batch API Runner */}
      <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-sm font-semibold text-[#F3F7FC]">Unified Batch Query API (POST /api/v1/batch)</div>
            <p className="text-xs text-[#8FA2B7]">Fetch multiple live network resources in one atomic HTTP round-trip.</p>
          </div>
          <button
            type="button"
            onClick={() => void handleRunBatch()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#DFC07A] px-3.5 py-2 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296] whitespace-nowrap"
          >
            <Play className="h-3.5 w-3.5" />
            Execute batch
          </button>
        </div>
        <input
          value={batchKeys}
          onChange={e => setBatchKeys(e.target.value)}
          className="w-full rounded-lg border border-[#223042] bg-[#0B1119] px-3 py-2 font-mono text-xs text-[#ECF1F7]"
          placeholder="health,nodes,groups,sites,services,webhooks,bridges,telemetry,graph_stats"
        />
        {batchOutput && (
          <pre className="max-h-64 overflow-auto rounded-lg border border-[#223042] bg-[#0B1119] p-3 font-mono text-[11px] text-[#4EC49F]">
            {batchOutput}
          </pre>
        )}
      </section>
    </div>
  );
}
