import React, { useCallback, useEffect, useState } from "react";
import { Pause, Play, RefreshCw, Webhook, Zap } from "lucide-react";
import { apiRequest } from "../../core/api";
import {
  LiveTelemetryBoard,
  LiveTopologyGraph,
  type TelemetryData,
  type TopologyGraphData
} from "../developer/TopologyAndTelemetryViz";

interface AdminPulseResponse {
  telemetry: TelemetryData;
  summary: {
    totalWebhooks: number;
    activeWebhooks: number;
    totalDeliveries: number;
    totalBridges: number;
    activeBridges: number;
    totalBridgeRuns: number;
  };
  webhooks: Array<{
    id: string;
    name: string;
    targetUrl: string;
    status: "active" | "paused";
    deliveriesCount: number;
    lastStatus: number | null;
  }>;
  bridges: Array<{
    id: string;
    name: string;
    triggerEvent: string;
    actionType: string;
    status: "active" | "paused";
    runsCount: number;
    lastStatus: string;
  }>;
}

export function AdminApiPulsePanel({ notify }: { notify: (msg: string) => void }) {
  const [pulse, setPulse] = useState<AdminPulseResponse | null>(null);
  const [graph, setGraph] = useState<TopologyGraphData | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [p, g] = await Promise.all([
        apiRequest<AdminPulseResponse>("GET", "/api/admin/api-pulse"),
        apiRequest<TopologyGraphData>("GET", "/api/v1/graph")
      ]);
      setPulse(p);
      setGraph(g);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not load API pulse.");
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleWebhook = async (id: string, current: string) => {
    try {
      const status = current === "active" ? "paused" : "active";
      await apiRequest("POST", `/api/admin/webhooks/${id}/toggle`, { status });
      notify(`Webhook set to ${status}.`);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Moderation failed.");
    }
  };

  const toggleBridge = async (id: string, current: string) => {
    try {
      const status = current === "active" ? "paused" : "active";
      await apiRequest("POST", `/api/admin/bridges/${id}/toggle`, { status });
      notify(`Bridge set to ${status}.`);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Moderation failed.");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-base font-bold text-[#F3F7FC]">Global API Telemetry, Topology &amp; Bridge Control</h3>
          <p className="text-xs text-[#8FA2B7]">
            Real-time server metrics, interactive topology graph, and Founder moderation over all webhooks and bridges.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#223042] bg-[#111924] px-3 py-1.5 text-xs text-[#ECF1F7] hover:border-[#32455D] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
        <div className="text-sm font-semibold text-[#F3F7FC]">Global Topology Map</div>
        <LiveTopologyGraph graph={graph} />
      </section>

      <LiveTelemetryBoard telemetry={pulse?.telemetry ?? null} />

      {pulse && (
        <div className="grid gap-5 lg:grid-cols-2">
          <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
                <Webhook className="h-4 w-4 text-[#E87A90]" />
                All Webhooks ({pulse.summary.activeWebhooks}/{pulse.summary.totalWebhooks} active)
              </div>
              <span className="font-mono text-[11px] text-[#7E92A8]">{pulse.summary.totalDeliveries} deliveries</span>
            </div>
            <div className="divide-y divide-[#1E2C3D] text-xs">
              {pulse.webhooks.length === 0 ? (
                <p className="py-3 text-[#7E92A8]">No webhooks registered yet.</p>
              ) : (
                pulse.webhooks.map(w => (
                  <div key={w.id} className="flex items-center justify-between gap-2 py-2.5">
                    <div className="min-w-0">
                      <div className="font-medium text-[#ECF1F7]">{w.name}</div>
                      <div className="truncate font-mono text-[11px] text-[#7E92A8]">
                        {w.targetUrl} · {w.deliveriesCount} runs
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void toggleWebhook(w.id, w.status)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#223042] px-2.5 py-1 text-[11px] text-[#DFC07A] hover:bg-[#16202E] whitespace-nowrap"
                    >
                      {w.status === "active" ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                      {w.status === "active" ? "Pause" : "Resume"}
                    </button>
                  </div>
                ))
              )}
            </div>
          </section>

          <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
                <Zap className="h-4 w-4 text-[#F2A65A]" />
                All Bridges ({pulse.summary.activeBridges}/{pulse.summary.totalBridges} active)
              </div>
              <span className="font-mono text-[11px] text-[#7E92A8]">{pulse.summary.totalBridgeRuns} executions</span>
            </div>
            <div className="divide-y divide-[#1E2C3D] text-xs">
              {pulse.bridges.length === 0 ? (
                <p className="py-3 text-[#7E92A8]">No connection bridges registered yet.</p>
              ) : (
                pulse.bridges.map(b => (
                  <div key={b.id} className="flex items-center justify-between gap-2 py-2.5">
                    <div className="min-w-0">
                      <div className="font-medium text-[#ECF1F7]">{b.name}</div>
                      <div className="font-mono text-[11px] text-[#7E92A8]">
                        {b.triggerEvent} → {b.actionType} · {b.runsCount} runs
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void toggleBridge(b.id, b.status)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#223042] px-2.5 py-1 text-[11px] text-[#DFC07A] hover:bg-[#16202E] whitespace-nowrap"
                    >
                      {b.status === "active" ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                      {b.status === "active" ? "Pause" : "Resume"}
                    </button>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
