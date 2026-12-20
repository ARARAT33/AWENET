import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowRightLeft,
  ChevronDown,
  ChevronUp,
  Cloud,
  Coins,
  Database,
  Download,
  FileUp,
  Globe,
  HardDrive,
  KeyRound,
  Layers,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Zap
} from "lucide-react";
import { useAwenet } from "../../context/AwenetContext";
import { apiRequest, getSessionToken } from "../../core/api";
import { fileToBase64, shortId } from "../../core/crypto";

interface CloudOverview {
  totalNodes: number;
  onlineNodes: number;
  offlineNodes: number;
  totalCpuCores: number;
  avgGpuPercent: number;
  totalRamGb: number;
  totalStorageGb: number;
  totalBandwidthMbps: number;
  clusterCounts: { datacenter: number; dgroup: number; center: number };
  totalInstances: number;
  runningInstances: number;
  totalObjects: number;
  bucketObjects: number;
  totalChunks: number;
  healthyReplicas: number;
  survivalPercent: number;
  totalMeteredMinor: number;
  totalFeesMinor: number;
  totalUnitsServed: number;
}

interface CloudInstance {
  id: string;
  name: string;
  kind: "compute" | "database" | "bucket" | "function" | "dns" | "cdn";
  plan: "micro" | "standard" | "pro" | "cluster";
  cpuCores: number;
  ramGb: number;
  storageGb: number;
  bandwidthGb: number;
  region: string;
  providerAlias: string;
  hostNodeId: string | null;
  hostNodeName: string | null;
  hostNodeStatus: string | null;
  hostClusterId: string | null;
  hostClusterName: string | null;
  endpointUrl: string;
  customDomain: string | null;
  autoscaleEnabled: boolean;
  hasEnvVars: boolean;
  bucketObjectCount: number;
  status: "running" | "stopped";
  ratePerUnitMinor: number;
  usageUnits: number;
  totalPaidMinor: number;
  lastMigratedAt: number | null;
  isOwner: boolean;
  isProvider: boolean;
}

interface CloudEvent {
  id: string;
  eventType: string;
  summary: string;
  createdAt: number;
}

interface BucketObject {
  id: string;
  cid: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  survivingReplicas: number;
  available: boolean;
  createdAt: number;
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
  { id: "cdn", label: "Edge CDN", icon: Layers }
] as const;

const TEMPLATES = [
  {
    name: "awenet-web-host",
    title: "Static AWENET Web Host",
    kind: "cdn" as const,
    plan: "micro" as const,
    desc: "Fast replicated edge hosting for .awe / .netx sites with autoscaling ready.",
    autoscale: true
  },
  {
    name: "decontrol-sql-db",
    title: "Managed Mesh Database",
    kind: "database" as const,
    plan: "standard" as const,
    desc: "Dedicated storage node backing your apps and encrypted state.",
    autoscale: false
  },
  {
    name: "media-vault-bucket",
    title: "Replicated Object Bucket",
    kind: "bucket" as const,
    plan: "standard" as const,
    desc: "S3-compatible decentralized bucket storing 64 KB SHA-256 replicated chunks.",
    autoscale: false
  },
  {
    name: "edge-api-worker",
    title: "Serverless Worker Function",
    kind: "function" as const,
    plan: "micro" as const,
    desc: "Lightweight compute worker with encrypted env secrets vault.",
    autoscale: true
  },
  {
    name: "private-mesh-relay",
    title: "Private P3P Mesh Relay",
    kind: "dns" as const,
    plan: "pro" as const,
    desc: "High-bandwidth relay & internal AWENET DNS router across clusters.",
    autoscale: true
  },
  {
    name: "ai-cluster-node",
    title: "Cluster Compute Fleet",
    kind: "compute" as const,
    plan: "cluster" as const,
    desc: "8 vCPU / 32 GB RAM / 500 GB SSD distributed workload unit.",
    autoscale: true
  }
];

export function CloudModule() {
  const { nodes, balance, refreshWallet, notify } = useAwenet();
  const [overview, setOverview] = useState<CloudOverview | null>(null);
  const [instances, setInstances] = useState<CloudInstance[]>([]);
  const [clusters, setClusters] = useState<ClusterRef[]>([]);
  const [earnings, setEarnings] = useState<CloudEarnings | null>(null);
  const [tab, setTab] = useState<"services" | "buckets" | "templates" | "earnings">("services");

  const [name, setName] = useState("");
  const [kind, setKind] = useState<CloudInstance["kind"]>("compute");
  const [plan, setPlan] = useState<"micro" | "standard" | "pro" | "cluster">("standard");
  const [region, setRegion] = useState("Global Mesh");
  const [customDomain, setCustomDomain] = useState("");
  const [autoscale, setAutoscale] = useState(true);
  const [targetHost, setTargetHost] = useState("");
  const [meterUnits, setMeterUnits] = useState("2");
  const [creating, setCreating] = useState(false);

  // Expanded instance inspector state
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [eventsMap, setEventsMap] = useState<Record<string, CloudEvent[]>>({});
  const [envDraft, setEnvDraft] = useState<string>("");
  const [domainDraft, setDomainDraft] = useState<string>("");
  const [migrateTarget, setMigrateTarget] = useState<string>("");
  const [resizePlan, setResizePlan] = useState<"micro" | "standard" | "pro" | "cluster">("standard");

  // Bucket manager state
  const [activeBucketId, setActiveBucketId] = useState<string>("");
  const [bucketObjects, setBucketObjects] = useState<BucketObject[]>([]);
  const [uploadingObj, setUploadingObj] = useState(false);
  const bucketFileRef = useRef<HTMLInputElement>(null);

  const loadCloud = useCallback(async () => {
    try {
      const [ovRes, instRes, earnRes, clRes] = await Promise.all([
        apiRequest<CloudOverview>("GET", "/api/cloud/overview"),
        apiRequest<{ instances: CloudInstance[] }>("GET", "/api/cloud/instances"),
        apiRequest<CloudEarnings>("GET", "/api/cloud/earnings"),
        apiRequest<{ clusters: ClusterRef[] }>("GET", "/api/infra/clusters")
      ]);
      setOverview(ovRes);
      setInstances(instRes.instances);
      setEarnings(earnRes);
      setClusters(clRes.clusters);
      const firstBucket = instRes.instances.find(i => i.kind === "bucket") || instRes.instances[0];
      if (!activeBucketId && firstBucket) {
        setActiveBucketId(firstBucket.id);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not load Decontrol Cloud Net.");
    }
  }, [activeBucketId, notify]);

  const loadBucketObjects = useCallback(
    async (bucketId: string) => {
      if (!bucketId) {
        setBucketObjects([]);
        return;
      }
      try {
        const res = await apiRequest<{ objects: BucketObject[] }>("GET", `/api/cloud/instances/${encodeURIComponent(bucketId)}/objects`);
        setBucketObjects(res.objects);
      } catch {
        setBucketObjects([]);
      }
    },
    []
  );

  const loadInspector = useCallback(
    async (inst: CloudInstance) => {
      setDomainDraft(inst.customDomain || "");
      setResizePlan(inst.plan);
      setMigrateTarget("");
      try {
        const [evRes, envRes] = await Promise.all([
          apiRequest<{ events: CloudEvent[] }>("GET", `/api/cloud/instances/${encodeURIComponent(inst.id)}/events`),
          inst.isOwner
            ? apiRequest<{ envVars: Record<string, string> }>("GET", `/api/cloud/instances/${encodeURIComponent(inst.id)}/env`)
            : Promise.resolve({ envVars: {} })
        ]);
        setEventsMap(prev => ({ ...prev, [inst.id]: evRes.events }));
        const lines = Object.entries(envRes.envVars)
          .map(([k, v]) => `${k}=${v}`)
          .join("\n");
        setEnvDraft(lines);
      } catch {
        setEnvDraft("");
      }
    },
    []
  );

  useEffect(() => {
    void loadCloud();
  }, [loadCloud]);

  useEffect(() => {
    if (tab === "buckets" && activeBucketId) {
      void loadBucketObjects(activeBucketId);
    }
  }, [tab, activeBucketId, loadBucketObjects]);

  const deployService = async (payload: {
    name: string;
    kind: CloudInstance["kind"];
    plan: "micro" | "standard" | "pro" | "cluster";
    region?: string;
    customDomain?: string;
    autoscaleEnabled?: boolean;
    targetHost?: string;
  }) => {
    setCreating(true);
    try {
      const host = payload.targetHost || "";
      const isCluster = host.startsWith("cluster:");
      const isNode = host.startsWith("node:");
      await apiRequest("POST", "/api/cloud/instances", {
        name: payload.name.trim(),
        kind: payload.kind,
        plan: payload.plan,
        region: payload.region || region,
        autoscaleEnabled: Boolean(payload.autoscaleEnabled),
        ...(payload.customDomain?.trim() ? { customDomain: payload.customDomain.trim() } : {}),
        ...(isCluster ? { hostClusterId: host.slice(8) } : {}),
        ...(isNode ? { hostNodeId: host.slice(5) } : {})
      });
      setName("");
      setCustomDomain("");
      setTab("services");
      await loadCloud();
      notify(`Deployed "${payload.name}" onto Decontrol Cloud Net.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Deploy failed.");
    } finally {
      setCreating(false);
    }
  };

  const handleDeployForm = (e: React.FormEvent) => {
    e.preventDefault();
    void deployService({
      name,
      kind,
      plan,
      region,
      customDomain,
      autoscaleEnabled: autoscale,
      targetHost
    });
  };

  const handleStatus = async (id: string, status: "running" | "stopped") => {
    try {
      await apiRequest("POST", `/api/cloud/instances/${encodeURIComponent(id)}/status`, { status });
      await loadCloud();
      const target = instances.find(i => i.id === id);
      if (target && expandedId === id) void loadInspector(target);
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
      if (expandedId === inst.id) void loadInspector(inst);
      notify(
        `Billed ${units}u: ${(res.netProviderMinor / 1000).toFixed(3)} ONE to provider, ${(res.feeMinor / 1000).toFixed(3)} ONE ONEBANK fee.`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : "Metering failed.");
    }
  };

  const handleResize = async (inst: CloudInstance) => {
    try {
      await apiRequest("POST", `/api/cloud/instances/${encodeURIComponent(inst.id)}/resize`, { plan: resizePlan });
      await loadCloud();
      await loadInspector(inst);
      notify(`Resized ${inst.name} to ${resizePlan}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Resize failed.");
    }
  };

  const handleMigrate = async (inst: CloudInstance) => {
    try {
      const body = migrateTarget.startsWith("cluster:")
        ? { hostClusterId: migrateTarget.slice(8) }
        : migrateTarget.startsWith("node:")
          ? { hostNodeId: migrateTarget.slice(5) }
          : {};
      const res = await apiRequest<{ targetLabel: string }>(
        "POST",
        `/api/cloud/instances/${encodeURIComponent(inst.id)}/migrate`,
        body
      );
      await loadCloud();
      await loadInspector(inst);
      notify(`Failover migrated to ${res.targetLabel}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Migration failed.");
    }
  };

  const handleSaveConfig = async (inst: CloudInstance) => {
    try {
      const envVars: Record<string, string> = {};
      for (const rawLine of envDraft.split("\n")) {
        const line = rawLine.trim();
        if (!line || line.startsWith("#")) continue;
        const eq = line.indexOf("=");
        if (eq > 0) {
          envVars[line.slice(0, eq).trim()] = line.slice(eq + 1);
        }
      }
      await apiRequest("PATCH", `/api/cloud/instances/${encodeURIComponent(inst.id)}/config`, {
        customDomain: domainDraft.trim() || null,
        autoscaleEnabled: inst.autoscaleEnabled,
        envVars
      });
      await loadCloud();
      await loadInspector(inst);
      notify("Saved domain & encrypted env secrets (AES-256-GCM).");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Config update failed.");
    }
  };

  const handleToggleAutoscale = async (inst: CloudInstance) => {
    try {
      await apiRequest("PATCH", `/api/cloud/instances/${encodeURIComponent(inst.id)}/config`, {
        autoscaleEnabled: !inst.autoscaleEnabled
      });
      await loadCloud();
      await loadInspector(inst);
      notify(`Autoscale turned ${!inst.autoscaleEnabled ? "ON" : "OFF"}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Toggle failed.");
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiRequest("DELETE", `/api/cloud/instances/${encodeURIComponent(id)}`);
      if (expandedId === id) setExpandedId(null);
      if (activeBucketId === id) setActiveBucketId("");
      await loadCloud();
      notify("Cloud instance terminated.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Delete failed.");
    }
  };

  const handleBucketUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !activeBucketId) return;
    setUploadingObj(true);
    try {
      const contentBase64 = await fileToBase64(file);
      await apiRequest("POST", `/api/cloud/instances/${encodeURIComponent(activeBucketId)}/objects`, {
        name: file.name,
        mimeType: file.type || "application/octet-stream",
        contentBase64
      });
      await Promise.all([loadBucketObjects(activeBucketId), loadCloud()]);
      notify(`Uploaded & replicated ${file.name} into bucket.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Bucket upload failed.");
    } finally {
      setUploadingObj(false);
    }
  };

  const handleBucketDownload = async (obj: BucketObject) => {
    try {
      const token = getSessionToken();
      const res = await fetch(
        `/api/cloud/instances/${encodeURIComponent(activeBucketId)}/objects/${encodeURIComponent(obj.id)}/download`,
        { headers: token ? { Authorization: `Bearer ${token}` } : {} }
      );
      if (!res.ok) throw new Error("Download failed.");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = obj.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1200);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Download failed.");
    }
  };

  const handleBucketDelete = async (objId: string) => {
    try {
      await apiRequest("DELETE", `/api/cloud/instances/${encodeURIComponent(activeBucketId)}/objects/${encodeURIComponent(objId)}`);
      await Promise.all([loadBucketObjects(activeBucketId), loadCloud()]);
      notify("Object removed from bucket.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Delete failed.");
    }
  };

  const handleExportBilling = async () => {
    try {
      const token = getSessionToken();
      const res = await fetch("/api/cloud/billing/export", {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!res.ok) throw new Error("Export failed.");
      const text = await res.text();
      const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "awenet-cloud-billing.csv";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1200);
      notify("Exported awenet-cloud-billing.csv.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Billing export failed.");
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F3F7FC]">Decontrol Cloud Net</h1>
          <p className="mt-1 text-sm text-[#8FA2B7]">
            Full decentralized cloud console — compute, managed DB, replicated buckets, encrypted env vault, live failover migration &amp; metered ONECOIN payouts.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-mono text-xs text-[#DFC07A] tabular-nums">{balance.toFixed(3)} ONE</span>
          <button
            type="button"
            onClick={() => void loadCloud()}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#223042] bg-[#111924] text-[#8FA2B7] hover:text-[#DFC07A]"
            aria-label="Refresh cloud"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Live Decontrol Cloud Net Telemetry Strip */}
      {overview && (
        <div className="grid gap-3 grid-cols-2 lg:grid-cols-5">
          <div className="rounded-2xl border border-[#223042] bg-[#111924] p-4">
            <div className="text-[11px] text-[#7E92A8]">Mesh Nodes</div>
            <div className="mt-1 font-mono text-lg font-bold text-[#F3F7FC] tabular-nums">
              {overview.onlineNodes} / {overview.totalNodes}
            </div>
            <div className="text-[10.5px] text-[#8FA2B7] tabular-nums">
              {overview.clusterCounts.datacenter} DC · {overview.clusterCounts.dgroup} DG · {overview.clusterCounts.center} Ctr
            </div>
          </div>
          <div className="rounded-2xl border border-[#223042] bg-[#111924] p-4">
            <div className="text-[11px] text-[#7E92A8]">Aggregate Compute</div>
            <div className="mt-1 font-mono text-lg font-bold text-[#F3F7FC] tabular-nums">
              {overview.totalCpuCores} vCPU
            </div>
            <div className="text-[10.5px] text-[#8FA2B7] tabular-nums">
              {overview.totalRamGb} GB RAM · GPU {overview.avgGpuPercent}%
            </div>
          </div>
          <div className="rounded-2xl border border-[#223042] bg-[#111924] p-4">
            <div className="text-[11px] text-[#7E92A8]">Storage &amp; Bandwidth</div>
            <div className="mt-1 font-mono text-lg font-bold text-[#F3F7FC] tabular-nums">
              {overview.totalStorageGb} GB
            </div>
            <div className="text-[10.5px] text-[#8FA2B7] tabular-nums">
              {overview.totalBandwidthMbps} Mbps mesh BW
            </div>
          </div>
          <div className="rounded-2xl border border-[#223042] bg-[#111924] p-4">
            <div className="text-[11px] text-[#7E92A8]">CID Survival</div>
            <div className="mt-1 font-mono text-lg font-bold text-[#4EC49F] tabular-nums">
              {overview.survivalPercent}%
            </div>
            <div className="text-[10.5px] text-[#8FA2B7] tabular-nums">
              {overview.totalObjects} obj · {overview.totalChunks} chunks · {overview.healthyReplicas} rep
            </div>
          </div>
          <div className="rounded-2xl border border-[#223042] bg-[#111924] p-4 col-span-2 lg:col-span-1">
            <div className="text-[11px] text-[#7E92A8]">Active Workloads</div>
            <div className="mt-1 font-mono text-lg font-bold text-[#DFC07A] tabular-nums">
              {overview.runningInstances} / {overview.totalInstances}
            </div>
            <div className="text-[10.5px] text-[#8FA2B7] tabular-nums">
              {(overview.totalMeteredMinor / 1000).toFixed(2)} ONE volume
            </div>
          </div>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 rounded-2xl border border-[#223042] bg-[#0D141D] p-1.5 text-xs">
        {[
          { id: "services" as const, label: "Services", icon: Cloud },
          { id: "buckets" as const, label: "Buckets & Files", icon: HardDrive },
          { id: "templates" as const, label: "1-Click Templates", icon: Sparkles },
          { id: "earnings" as const, label: "Earnings & Billing", icon: Coins }
        ].map(t => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 font-medium transition-colors whitespace-nowrap ${
                tab === t.id ? "bg-[#192434] text-[#DFC07A]" : "text-[#8FA2B7] hover:text-[#ECF1F7]"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB: SERVICES */}
      {tab === "services" && (
        <div className="grid gap-6 lg:grid-cols-5">
          <form onSubmit={handleDeployForm} className="rounded-2xl border border-[#223042] bg-[#111924] p-5 space-y-3.5 lg:col-span-2 h-fit">
            <h2 className="font-display text-sm font-semibold text-[#F3F7FC] flex items-center gap-2">
              <Plus className="h-4 w-4 text-[#DFC07A]" />
              Provision Cloud Resource
            </h2>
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
            <div className="grid grid-cols-2 gap-2">
              <input
                value={region}
                onChange={e => setRegion(e.target.value)}
                placeholder="Region (e.g. Yerevan)"
                className="rounded-xl border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
              />
              <input
                value={customDomain}
                onChange={e => setCustomDomain(e.target.value)}
                placeholder="Custom .cloudx/.awe (opt)"
                className="rounded-xl border border-[#223042] bg-[#0A0F16] px-3 py-2 font-mono text-xs text-[#ECF1F7]"
              />
            </div>
            <select
              value={targetHost}
              onChange={e => setTargetHost(e.target.value)}
              className="w-full rounded-xl border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
            >
              <option value="">Auto-select highest reputation node</option>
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
            <label className="flex items-center gap-2 text-xs text-[#9EB0C3]">
              <input
                type="checkbox"
                checked={autoscale}
                onChange={e => setAutoscale(e.target.checked)}
                className="rounded"
              />
              Enable autoscaling &amp; failover readiness
            </label>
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
              <span>Deployed Resources ({instances.length})</span>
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
                No cloud resources deployed yet. Launch a service on the left or pick a 1-Click Template.
              </div>
            ) : (
              instances.map(inst => {
                const isExpanded = expandedId === inst.id;
                const events = eventsMap[inst.id] || [];
                return (
                  <div key={inst.id} className="rounded-2xl border border-[#223042] bg-[#111924] p-5 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#7E92A8]">
                          <span className="uppercase font-semibold">{inst.kind}</span>
                          <span aria-hidden="true">·</span>
                          <span className={inst.status === "running" ? "text-[#4EC49F]" : ""}>{inst.status}</span>
                          <span aria-hidden="true">·</span>
                          <span>Host: {inst.hostClusterName || inst.hostNodeName || inst.providerAlias}</span>
                          {inst.autoscaleEnabled && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[#DFC07A]">Autoscale</span>
                            </>
                          )}
                        </div>
                        <h3 className="font-display text-base font-semibold text-[#F3F7FC]">{inst.name}</h3>
                        <div className="font-mono text-[11px] text-[#4EC49F]">{inst.endpointUrl}</div>
                      </div>
                      <div className="text-right font-mono text-xs tabular-nums">
                        <div className="text-[#DFC07A]">{(inst.ratePerUnitMinor / 1000).toFixed(3)} ONE / u</div>
                        <div className="text-[#7E92A8]">
                          {inst.usageUnits}u · {(inst.totalPaidMinor / 1000).toFixed(3)} ONE
                        </div>
                      </div>
                    </div>

                    <div className="text-[11px] text-[#8FA2B7] tabular-nums">
                      {inst.plan.toUpperCase()} · {inst.cpuCores} vCPU · {inst.ramGb} GB RAM · {inst.storageGb} GB SSD · {inst.bandwidthGb} GB BW · {inst.region}
                      {inst.bucketObjectCount > 0 ? ` · ${inst.bucketObjectCount} file(s)` : ""}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {inst.isOwner && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleMeter(inst)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#DFC07A] px-3 py-1.5 text-xs font-semibold text-[#0B1017]"
                          >
                            <Coins className="h-3.5 w-3.5" />
                            Bill {meterUnits || 1}u
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleStatus(inst.id, inst.status === "running" ? "stopped" : "running")}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#2B3C52] px-3 py-1.5 text-xs text-[#ECF1F7]"
                          >
                            {inst.status === "running" ? <Square className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                            {inst.status === "running" ? "Stop" : "Start"}
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setActiveBucketId(inst.id);
                          setTab("buckets");
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#2B3C52] px-3 py-1.5 text-xs text-[#ECF1F7]"
                      >
                        <HardDrive className="h-3 w-3" />
                        Files
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (isExpanded) {
                            setExpandedId(null);
                          } else {
                            setExpandedId(inst.id);
                            void loadInspector(inst);
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#2B3C52] px-3 py-1.5 text-xs text-[#8FA2B7] hover:text-[#DFC07A]"
                      >
                        {isExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                        Manage
                      </button>
                      {inst.isOwner && (
                        <button
                          type="button"
                          onClick={() => void handleDelete(inst.id)}
                          className="ml-auto inline-flex items-center gap-1 rounded-lg border border-[#2B3C52] px-2.5 py-1.5 text-xs text-[#8FA2B7] hover:text-rose-400"
                          aria-label="Terminate instance"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    {isExpanded && (
                      <div className="mt-3 space-y-4 border-t border-[#1B2838] pt-4 text-xs">
                        {inst.isOwner && (
                          <div className="grid gap-3 sm:grid-cols-2">
                            {/* Resize */}
                            <div className="rounded-xl border border-[#223042] bg-[#0D141D] p-3 space-y-2">
                              <div className="font-semibold text-[#F3F7FC]">Resize Plan</div>
                              <div className="flex gap-2">
                                <select
                                  value={resizePlan}
                                  onChange={e => setResizePlan(e.target.value as typeof resizePlan)}
                                  className="flex-1 rounded-lg border border-[#223042] bg-[#0A0F16] px-2 py-1.5 text-xs text-[#ECF1F7]"
                                >
                                  <option value="micro">Micro (1c / 1GB)</option>
                                  <option value="standard">Standard (2c / 4GB)</option>
                                  <option value="pro">Pro (4c / 16GB)</option>
                                  <option value="cluster">Cluster (8c / 32GB)</option>
                                </select>
                                <button
                                  type="button"
                                  onClick={() => void handleResize(inst)}
                                  className="rounded-lg bg-[#DFC07A] px-3 py-1.5 text-xs font-semibold text-[#0B1017]"
                                >
                                  Apply
                                </button>
                              </div>
                            </div>

                            {/* Failover Migrate */}
                            <div className="rounded-xl border border-[#223042] bg-[#0D141D] p-3 space-y-2">
                              <div className="font-semibold text-[#F3F7FC] flex items-center gap-1.5">
                                <ArrowRightLeft className="h-3.5 w-3.5 text-[#DFC07A]" />
                                Failover / Migrate
                              </div>
                              <div className="flex gap-2">
                                <select
                                  value={migrateTarget}
                                  onChange={e => setMigrateTarget(e.target.value)}
                                  className="flex-1 min-w-0 rounded-lg border border-[#223042] bg-[#0A0F16] px-2 py-1.5 text-xs text-[#ECF1F7]"
                                >
                                  <option value="">Auto-pick healthy alt node</option>
                                  {clusters.map(c => (
                                    <option key={c.id} value={`cluster:${c.id}`}>
                                      [{c.kind.toUpperCase()}] {c.name}
                                    </option>
                                  ))}
                                  {nodes.map(n => (
                                    <option key={n.nodeId} value={`node:${n.nodeId}`}>
                                      [NODE] {n.clusterName} ({n.status})
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  onClick={() => void handleMigrate(inst)}
                                  className="rounded-lg border border-[#2B3C52] bg-[#192434] px-3 py-1.5 text-xs font-medium text-[#ECF1F7]"
                                >
                                  Move
                                </button>
                              </div>
                            </div>
                          </div>
                        )}

                        {inst.isOwner && (
                          <div className="rounded-xl border border-[#223042] bg-[#0D141D] p-3.5 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-[#F3F7FC] flex items-center gap-1.5">
                                <KeyRound className="h-3.5 w-3.5 text-[#4EC49F]" />
                                Domain &amp; Encrypted Env Vault (AES-256-GCM)
                              </span>
                              <button
                                type="button"
                                onClick={() => void handleToggleAutoscale(inst)}
                                className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold ${
                                  inst.autoscaleEnabled
                                    ? "bg-[#4EC49F]/20 text-[#4EC49F]"
                                    : "border border-[#2B3C52] text-[#7E92A8]"
                                }`}
                              >
                                Autoscale: {inst.autoscaleEnabled ? "ON" : "OFF"}
                              </button>
                            </div>
                            <input
                              value={domainDraft}
                              onChange={e => setDomainDraft(e.target.value)}
                              placeholder="Custom AWENET domain (e.g. app.cloudx or shop.awe)"
                              className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-1.5 font-mono text-xs text-[#ECF1F7]"
                            />
                            <textarea
                              rows={3}
                              value={envDraft}
                              onChange={e => setEnvDraft(e.target.value)}
                              placeholder={"KEY=VALUE\nAPI_MODE=production"}
                              className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] p-2.5 font-mono text-[11px] text-[#ECF1F7]"
                            />
                            <button
                              type="button"
                              onClick={() => void handleSaveConfig(inst)}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-[#DFC07A] px-3.5 py-1.5 text-xs font-semibold text-[#0B1017]"
                            >
                              <ShieldCheck className="h-3.5 w-3.5" />
                              Save Encrypted Config
                            </button>
                          </div>
                        )}

                        <div className="rounded-xl border border-[#223042] bg-[#0D141D] p-3.5 space-y-2">
                          <div className="flex items-center gap-1.5 font-semibold text-[#F3F7FC]">
                            <Activity className="h-3.5 w-3.5 text-[#DFC07A]" />
                            Activity Timeline
                          </div>
                          {events.length === 0 ? (
                            <p className="text-[11px] text-[#7E92A8]">No events recorded yet.</p>
                          ) : (
                            <div className="max-h-36 overflow-y-auto divide-y divide-[#1B2838] text-[11px]">
                              {events.map(ev => (
                                <div key={ev.id} className="flex items-center justify-between gap-3 py-1.5">
                                  <span className="text-[#ECF1F7]">{ev.summary}</span>
                                  <span className="shrink-0 font-mono text-[#7E92A8]">
                                    {new Date(ev.createdAt).toLocaleTimeString()}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* TAB: BUCKETS & FILES */}
      {tab === "buckets" && (
        <div className="rounded-2xl border border-[#223042] bg-[#111924] p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-[#F3F7FC]">Decontrol Object Buckets</h2>
              <p className="text-xs text-[#8FA2B7]">
                Every uploaded object is split into 64 KB SHA-256 chunks, replicated across active nodes + durable vault mirror.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={activeBucketId}
                onChange={e => setActiveBucketId(e.target.value)}
                className="rounded-xl border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
              >
                <option value="">Select instance / bucket…</option>
                {instances.map(i => (
                  <option key={i.id} value={i.id}>
                    [{i.kind.toUpperCase()}] {i.name} ({i.bucketObjectCount})
                  </option>
                ))}
              </select>
              <input ref={bucketFileRef} type="file" hidden onChange={e => void handleBucketUpload(e)} />
              <button
                type="button"
                disabled={!activeBucketId || uploadingObj}
                onClick={() => bucketFileRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#DFC07A] px-4 py-2 text-xs font-semibold text-[#0B1017] disabled:opacity-50"
              >
                <FileUp className="h-3.5 w-3.5" />
                {uploadingObj ? "Replicating…" : "Upload Object"}
              </button>
            </div>
          </div>

          {!activeBucketId ? (
            <div className="rounded-xl border border-dashed border-[#243347] p-8 text-center text-xs text-[#7E92A8]">
              Deploy an Object Bucket (or any cloud service) first to store replicated files.
            </div>
          ) : bucketObjects.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#243347] p-8 text-center text-xs text-[#7E92A8]">
              No objects in this bucket yet. Click Upload Object to replicate a file across the mesh.
            </div>
          ) : (
            <div className="divide-y divide-[#1B2838] text-xs">
              {bucketObjects.map(obj => (
                <div key={obj.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <div className="font-semibold text-[#ECF1F7] truncate">{obj.name}</div>
                    <div className="font-mono text-[11px] text-[#7E92A8]">
                      {shortId(obj.cid, 14, 6)} · {(obj.sizeBytes / 1024).toFixed(1)} KB · {obj.survivingReplicas} replica(s)
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleBucketDownload(obj)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#2B3C52] px-3 py-1.5 text-xs text-[#ECF1F7]"
                    >
                      <Download className="h-3 w-3" />
                      Download
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleBucketDelete(obj.id)}
                      className="rounded-lg border border-[#2B3C52] p-1.5 text-[#8FA2B7] hover:text-rose-400"
                      aria-label="Delete object"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB: 1-CLICK TEMPLATES */}
      {tab === "templates" && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {TEMPLATES.map(tpl => (
            <div key={tpl.name} className="flex flex-col justify-between rounded-2xl border border-[#223042] bg-[#111924] p-5 space-y-4">
              <div className="space-y-1.5">
                <div className="text-[10.5px] font-semibold uppercase tracking-wide text-[#DFC07A]">
                  {tpl.kind} · {tpl.plan}
                </div>
                <h3 className="font-display text-base font-semibold text-[#F3F7FC]">{tpl.title}</h3>
                <p className="text-xs leading-relaxed text-[#8FA2B7]">{tpl.desc}</p>
              </div>
              <button
                type="button"
                disabled={creating}
                onClick={() =>
                  void deployService({
                    name: `${tpl.name}-${Math.floor(100 + Math.random() * 899)}`,
                    kind: tpl.kind,
                    plan: tpl.plan,
                    autoscaleEnabled: tpl.autoscale
                  })
                }
                className="w-full rounded-xl bg-[#DFC07A] py-2 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296] disabled:opacity-50"
              >
                Launch Template
              </button>
            </div>
          ))}
        </div>
      )}

      {/* TAB: EARNINGS & BILLING */}
      {tab === "earnings" && (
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

          <div className="rounded-2xl border border-[#223042] bg-[#111924] p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">Usage Payout History</h2>
              <button
                type="button"
                onClick={() => void handleExportBilling()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#2B3C52] bg-[#0D141D] px-3 py-1.5 text-xs font-medium text-[#ECF1F7] hover:border-[#DFC07A]/60"
              >
                <Download className="h-3.5 w-3.5" />
                Export CSV
              </button>
            </div>
            {!earnings || earnings.recent.length === 0 ? (
              <p className="text-xs text-[#7E92A8]">
                Serve compute, DB, or bucket workloads on your hosted nodes &amp; clusters to earn real ONECOIN directly via metered billing.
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
