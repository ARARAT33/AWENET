import React, { useCallback, useEffect, useState } from "react";
import { Cloud, Coins, Database, Globe, HardDrive, Play, Square, Trash2, Zap } from "lucide-react";
import { useAwenet } from "../../context/AwenetContext";
import { apiRequest } from "../../core/api";

interface CloudInstance {
  id: string;
  name: string;
  kind: "compute" | "database" | "bucket" | "function" | "dns" | "cdn";
  plan: string;
  cpuCores: number;
  ramGb: number;
  storageGb: number;
  bandwidthGb: number;
  region: string;
  providerAlias: string;
  hostNodeName: string | null;
  hostClusterName: string | null;
  endpointUrl: string;
  status: "running" | "stopped";
  ratePerUnitMinor: number;
  usageUnits: number;
  totalPaidMinor: number;
  isOwner: boolean;
  isProvider: boolean;
}

interface CloudEarnings {
  events: number;
  totalUnits: number;
  grossMinor: number;
  feeMinor: number;
  netEarnedMinor: number;
  recent: Array<{
    id: string;
    instanceName: string;
    units: number;
    grossMinor: number;
    feeMinor: number;
    netMinor: number;
    createdAt: number;
  }>;
}

interface ClusterRef {
  id: string;
  name: string;
  kind: string;
  region: string;
}

const SERVICE_KINDS = [
  { id: "compute", label: "Compute VM", icon: Cloud },
  { id: "database", label: "Managed DB", icon: Database },
  { id: "bucket", label: "Object Bucket", icon: HardDrive },
  { id: "function", label: "Serverless Fn", icon: Zap },
  { id: "dns", label: "AWENET DNS", icon: Globe },
  { id: "cdn", label: "Edge CDN", icon: Globe }
] as const;

export function CloudModule() {
  const { nodes, balance, refreshWallet, notify } = useAwenet();
  const [instances, setInstances] = useState<CloudInstance[]>([]);
  const [clusters, setClusters] = useState<ClusterRef[]>([]);
  const [earnings, setEarnings] = useState<CloudEarnings | null>(null);
  const [tab, setTab] = useState<"services" | "earnings">("services");

  const [name, setName] = useState("");
  const [kind, setKind] = useState<CloudInstance["kind"]>("compute");
  const [plan, setPlan] = useState<"micro" | "standard" | "pro" | "cluster">("standard");
  const [region, setRegion] = useState("Global Mesh");
  const [targetHost, setTargetHost] = useState("");
  const [meterUnits, setMeterUnits] = useState("2");
  const [creating, setCreating] = useState(false);

  const loadCloud = useCallback(async () => {
    try {
      const [instRes, earnRes, clRes] = await Promise.all([
        apiRequest<{ instances: CloudInstance[] }>("GET", "/api/cloud/instances"),
        apiRequest<CloudEarnings>("GET", "/api/cloud/earnings"),
        apiRequest<{ clusters: ClusterRef[] }>("GET", "/api/infra/clusters")
      ]);
      setInstances(instRes.instances);
      setEarnings(earnRes);
      setClusters(clRes.clusters);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not load cloud data.");
    }
  }, [notify]);

  useEffect(() => {
    void loadCloud();
  }, [loadCloud]);

  const handleDeploy = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const isCluster = targetHost.startsWith("cluster:");
      const isNode = targetHost.startsWith("node:");
      await apiRequest("POST", "/api/cloud/instances", {
        name: name.trim(),
        kind,
        plan,
        region,
        ...(isCluster ? { hostClusterId: targetHost.slice(8) } : {}),
        ...(isNode ? { hostNodeId: targetHost.slice(5) } : {})
      });
      setName("");
      await loadCloud();
      notify("Cloud service deployed on the mesh.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Deploy failed.");
    } finally {
      setCreating(false);
    }
  };

  const handleStatus = async (id: string, status: "running" | "stopped") => {
    try {
      await apiRequest("POST", `/api/cloud/instances/${encodeURIComponent(id)}/status`, { status });
      await loadCloud();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Status update failed.");
    }
  };

  const handleMeter = async (inst: CloudInstance) => {
    const units = Math.max(1, parseInt(meterUnits, 10) || 1);
    try {
      const res = await apiRequest<{ grossMinor: number; feeMinor: number; netProviderMinor: number }>(
        "POST",
        `/api/cloud/instances/${encodeURIComponent(inst.id)}/meter`,
        { units }
      );
      await Promise.all([loadCloud(), refreshWallet()]);
      notify(
        `Billed ${units} unit(s): ${(res.netProviderMinor / 1000).toFixed(3)} ONE paid to provider, ${(res.feeMinor / 1000).toFixed(3)} ONE fee to ONEBANK.`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : "Metering failed.");
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiRequest("DELETE", `/api/cloud/instances/${encodeURIComponent(id)}`);
      await loadCloud();
      notify("Cloud instance terminated.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Delete failed.");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F3F7FC]">AWENET Cloud</h1>
          <p className="mt-1 text-sm text-[#8FA2B7]">
            Deploy managed compute, databases, buckets, functions, DNS, and CDN directly onto Nodes, Data Centers, DGroups, and Centers.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className="font-mono text-xs text-[#DFC07A] tabular-nums">{balance.toFixed(3)} ONE</span>
          <div className="flex rounded-xl border border-[#223042] bg-[#111924] p-1 text-xs">
            <button
              type="button"
              onClick={() => setTab("services")}
              className={`rounded-lg px-3 py-1 font-medium ${tab === "services" ? "bg-[#192434] text-[#DFC07A]" : "text-[#8FA2B7]"}`}
            >
              Services
            </button>
            <button
              type="button"
              onClick={() => setTab("earnings")}
              className={`rounded-lg px-3 py-1 font-medium ${tab === "earnings" ? "bg-[#192434] text-[#4EC49F]" : "text-[#8FA2B7]"}`}
            >
              Provider Earnings
            </button>
          </div>
        </div>
      </div>

      {tab === "services" ? (
        <div className="grid gap-6 lg:grid-cols-5">
          <form onSubmit={handleDeploy} className="rounded-2xl border border-[#223042] bg-[#111924] p-5 space-y-3.5 lg:col-span-2 h-fit">
            <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">Provision Cloud Resource</h2>
            <input
              required
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="Service name (e.g. api-prod)"
              className="w-full rounded-xl border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={kind}
                onChange={e => setKind(e.target.value as CloudInstance["kind"])}
                className="rounded-xl border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
              >
                {SERVICE_KINDS.map(k => (
                  <option key={k.id} value={k.id}>{k.label}</option>
                ))}
              </select>
              <select
                value={plan}
                onChange={e => setPlan(e.target.value as typeof plan)}
                className="rounded-xl border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
              >
                <option value="micro">Micro (1c / 1GB · 0.25 ONE/u)</option>
                <option value="standard">Standard (2c / 4GB · 0.75 ONE/u)</option>
                <option value="pro">Pro (4c / 16GB · 2.00 ONE/u)</option>
                <option value="cluster">Cluster (8c / 32GB · 4.50 ONE/u)</option>
              </select>
            </div>
            <input
              value={region}
              onChange={e => setRegion(e.target.value)}
              placeholder="Region (e.g. Yerevan / EU Mesh)"
              className="w-full rounded-xl border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
            />
            <select
              value={targetHost}
              onChange={e => setTargetHost(e.target.value)}
              className="w-full rounded-xl border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
            >
              <option value="">Auto-select best active host</option>
              {clusters.map(c => (
                <option key={c.id} value={`cluster:${c.id}`}>
                  [{c.kind.toUpperCase()}] {c.name} ({c.region})
                </option>
              ))}
              {nodes.map(n => (
                <option key={n.nodeId} value={`node:${n.nodeId}`}>
                  [NODE] {n.clusterName} ({n.status})
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={creating}
              className="w-full rounded-xl bg-[#DFC07A] py-2.5 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296] disabled:opacity-50"
            >
              {creating ? "Deploying…" : "Deploy Resource"}
            </button>
          </form>

          <div className="lg:col-span-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#8FA2B7]">
              <span>Active Resources ({instances.length})</span>
              <label className="inline-flex items-center gap-2">
                <span>Meter units:</span>
                <input
                  type="number"
                  min="1"
                  max="1000"
                  value={meterUnits}
                  onChange={e => setMeterUnits(e.target.value)}
                  className="w-16 rounded-lg border border-[#223042] bg-[#0A0F16] px-2 py-1 font-mono text-xs text-[#ECF1F7] tabular-nums"
                />
              </label>
            </div>

            {instances.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#243347] bg-[#111924] p-10 text-center text-xs text-[#7E92A8]">
                No cloud resources deployed yet. Launch a VM, database, or bucket on the left.
              </div>
            ) : (
              instances.map(inst => (
                <div key={inst.id} className="rounded-2xl border border-[#223042] bg-[#111924] p-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#7E92A8]">
                        <span className="uppercase">{inst.kind}</span>
                        <span aria-hidden="true">·</span>
                        <span>{inst.status}</span>
                        <span aria-hidden="true">·</span>
                        <span>Host: {inst.hostClusterName || inst.hostNodeName || inst.providerAlias}</span>
                      </div>
                      <h3 className="font-display text-base font-semibold text-[#F3F7FC]">{inst.name}</h3>
                      <div className="font-mono text-[11px] text-[#4EC49F]">{inst.endpointUrl}</div>
                    </div>
                    <div className="text-right font-mono text-xs tabular-nums">
                      <div className="text-[#DFC07A]">{(inst.ratePerUnitMinor / 1000).toFixed(3)} ONE / unit</div>
                      <div className="text-[#7E92A8]">
                        {inst.usageUnits}u used · {(inst.totalPaidMinor / 1000).toFixed(3)} ONE paid
                      </div>
                    </div>
                  </div>
                  <div className="text-[11px] text-[#8FA2B7] tabular-nums">
                    {inst.cpuCores} vCPU · {inst.ramGb} GB RAM · {inst.storageGb} GB SSD · {inst.bandwidthGb} GB BW · {inst.region}
                  </div>
                  {inst.isOwner && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void handleMeter(inst)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#DFC07A] px-3 py-1.5 text-xs font-semibold text-[#0B1017]"
                      >
                        <Coins className="h-3.5 w-3.5" />
                        Bill {meterUnits || 1}u to Provider
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleStatus(inst.id, inst.status === "running" ? "stopped" : "running")}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#2B3C52] px-3 py-1.5 text-xs text-[#ECF1F7]"
                      >
                        {inst.status === "running" ? <Square className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                        {inst.status === "running" ? "Stop" : "Start"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(inst.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#2B3C52] px-2.5 py-1.5 text-xs text-[#8FA2B7] hover:text-rose-400"
                        aria-label="Terminate instance"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-4">
            {[
              { label: "Metered Events", val: String(earnings?.events ?? 0) },
              { label: "Units Served", val: String(earnings?.totalUnits ?? 0) },
              { label: "ONEBANK Fees", val: `${((earnings?.feeMinor ?? 0) / 1000).toFixed(3)} ONE` },
              { label: "Net Earned", val: `${((earnings?.netEarnedMinor ?? 0) / 1000).toFixed(3)} ONE` }
            ].map(stat => (
              <div key={stat.label} className="rounded-2xl border border-[#223042] bg-[#111924] p-4">
                <div className="text-[11px] text-[#7E92A8]">{stat.label}</div>
                <div className="mt-1 font-mono text-lg font-semibold text-[#F3F7FC] tabular-nums">{stat.val}</div>
              </div>
            ))}
          </div>

          <div className="rounded-2xl border border-[#223042] bg-[#111924] p-5">
            <h2 className="font-display text-sm font-semibold text-[#F3F7FC] mb-3">Usage Payout History</h2>
            {!earnings || earnings.recent.length === 0 ? (
              <p className="text-xs text-[#7E92A8]">
                More resource usage on your hosted nodes &amp; clusters earns more ONECOIN directly through metered payouts.
              </p>
            ) : (
              <div className="divide-y divide-[#1B2838] text-xs">
                {earnings.recent.map(row => (
                  <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 tabular-nums">
                    <div>
                      <span className="font-medium text-[#ECF1F7]">{row.instanceName}</span>
                      <span className="ml-2 text-[#7E92A8]">{row.units} unit(s)</span>
                    </div>
                    <div className="font-mono text-[#4EC49F]">+{(row.netMinor / 1000).toFixed(3)} ONE</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
