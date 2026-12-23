import React, { useCallback, useEffect, useState } from "react";
import { Layers, Pause, Play, RefreshCw, Server, ShieldCheck, Square } from "lucide-react";
import { apiRequest } from "../../core/api";

interface NetworkFabricData {
  summary: {
    totalNodes: number;
    publicNodes: number;
    hybridNodes: number;
    privateNodes: number;
    totalGroups: number;
    maxGroupDepth: number;
    totalBindings: number;
    totalBackendServices: number;
    runningBackendServices: number;
    signWithAweIdInvariant: string;
  };
  nodes: Array<{
    nodeId: string;
    clusterName: string;
    region: string;
    status: string;
    entitlements: {
      networkSharePercent: number;
      accessMode: string;
      autoDns: boolean;
      edgeCachePercent: number;
      securityShieldPercent: number;
      signWithAweId: boolean;
    };
  }>;
  groups: Array<{
    id: string;
    name: string;
    depth: number;
    totalNodes: number;
    onlineNodes: number;
    avgSharePercent: number;
  }>;
  services: Array<{
    id: string;
    name: string;
    slug: string;
    serviceType: string;
    status: string;
    hostingNode: string;
    runsCount: number;
  }>;
}

export function AdminNetworkFabricPanel({ notify }: { notify: (msg: string) => void }) {
  const [data, setData] = useState<NetworkFabricData | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<NetworkFabricData>("GET", "/api/admin/network-fabric");
      setData(res);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const moderateService = async (id: string, status: "running" | "paused" | "stopped") => {
    try {
      await apiRequest("POST", `/api/admin/services/${encodeURIComponent(id)}/moderate`, { status });
      notify(`Backend service set to ${status}.`);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Moderation failed.");
    }
  };

  if (!data) {
    return (
      <div className="rounded-xl border border-[#223042] bg-[#111924] p-6 text-center text-xs text-[#8FA2B7]">
        {loading ? "Loading network fabric…" : "Network fabric unavailable."}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Server className="h-4 w-4 text-[#DFC07A]" />
          <h3 className="text-sm font-semibold text-[#F3F7FC]">Network Fabric, Hierarchical Groups & Backend Governance</h3>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded border border-[#4EC49F]/40 bg-[#4EC49F]/10 px-2 py-0.5 text-[10px] font-semibold text-[#4EC49F]">
            <ShieldCheck className="h-3 w-3" /> Sign with AWE-ID: 100% invariant
          </span>
          <button onClick={() => void load()} className="rounded border border-[#223042] bg-[#111924] p-1.5 text-[#8FA2B7] hover:text-[#DFC07A]">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: "Public / Hybrid / Private Nodes", value: `${data.summary.publicNodes} / ${data.summary.hybridNodes} / ${data.summary.privateNodes}` },
          { label: "Node Groups (Max Depth)", value: `${data.summary.totalGroups} (d${data.summary.maxGroupDepth})` },
          { label: "Site ↔ Node Bindings", value: String(data.summary.totalBindings) },
          { label: "Backend Services (Running)", value: `${data.summary.runningBackendServices}/${data.summary.totalBackendServices}` }
        ].map(k => (
          <div key={k.label} className="rounded-xl border border-[#223042] bg-[#111924] p-3">
            <div className="text-[10px] uppercase tracking-wider text-[#8FA2B7]">{k.label}</div>
            <div className="mt-1 font-mono text-lg font-bold text-[#F3F7FC]">{k.value}</div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#F3F7FC]">
            <Layers className="h-4 w-4 text-[#DFC07A]" /> Nested Node Groups ({data.groups.length})
          </div>
          <div className="max-h-60 overflow-y-auto space-y-1.5">
            {data.groups.length === 0 ? (
              <div className="text-xs text-[#8FA2B7]">No node groups registered.</div>
            ) : (
              data.groups.map(g => (
                <div key={g.id} className="flex items-center justify-between rounded bg-[#0A0F16] border border-[#223042] px-3 py-2 text-xs">
                  <div>
                    <span className="font-semibold text-[#F3F7FC]">{g.name}</span>
                    <span className="ml-2 font-mono text-[10px] text-[#DFC07A]">depth {g.depth}</span>
                  </div>
                  <div className="font-mono text-[10px] text-[#4EC49F]">
                    {g.onlineNodes}/{g.totalNodes} online · {g.avgSharePercent}% share
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#F3F7FC]">
            <Server className="h-4 w-4 text-[#4EC49F]" /> Backend Services Moderation ({data.services.length})
          </div>
          <div className="max-h-60 overflow-y-auto space-y-1.5">
            {data.services.length === 0 ? (
              <div className="text-xs text-[#8FA2B7]">No backend services deployed.</div>
            ) : (
              data.services.map(s => (
                <div key={s.id} className="flex items-center justify-between gap-2 rounded bg-[#0A0F16] border border-[#223042] px-3 py-2 text-xs">
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-[#F3F7FC]">{s.name} <span className="font-mono text-[10px] text-[#DFC07A]">/{s.slug}</span></div>
                    <div className="text-[10px] text-[#8FA2B7]">{s.hostingNode} · {s.status} · {s.runsCount} runs</div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button onClick={() => void moderateService(s.id, "running")} className="p-1 rounded border border-[#223042] text-[#4EC49F]"><Play className="h-3 w-3" /></button>
                    <button onClick={() => void moderateService(s.id, "paused")} className="p-1 rounded border border-[#223042] text-[#DFC07A]"><Pause className="h-3 w-3" /></button>
                    <button onClick={() => void moderateService(s.id, "stopped")} className="p-1 rounded border border-[#223042] text-rose-400"><Square className="h-3 w-3" /></button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
