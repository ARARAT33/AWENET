import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Layers, Network, RefreshCw, ShieldCheck, Trash2, Upload } from "lucide-react";
import { useAwenet } from "../../context/AwenetContext";
import { apiRequest } from "../../core/api";
import { fileToBase64, shortId } from "../../core/crypto";

interface ProtocolCard {
  id: string;
  label: string;
  description: string;
  activeCount: number;
  metricLabel: string;
  nativeSocketRequired: boolean;
}

interface DistributedObject {
  cid: string;
  name: string;
  sizeBytes: number;
  totalChunks: number;
  replicationFactor: number;
  magnetUri: string;
  available: boolean;
  survivesNodeLoss: boolean;
  survivingReplicas: number;
  onlineNodeReplicas: number;
  totalNodeReplicas: number;
}

interface InfraCluster {
  id: string;
  name: string;
  kind: "datacenter" | "dgroup" | "center";
  region: string;
  cpuCores: number;
  gpuPercent: number;
  ramGb: number;
  storageGb: number;
  bandwidthMbps: number;
  nodeCount: number;
  isMine: boolean;
  members: Array<{ id: string; kind: string; label: string; status: string }>;
}

export function MeshNetworkModule() {
  const { nodes, notify } = useAwenet();
  const [tab, setTab] = useState<"replication" | "hierarchy">("replication");
  const [protocols, setProtocols] = useState<ProtocolCard[]>([]);
  const [objects, setObjects] = useState<DistributedObject[]>([]);
  const [clusters, setClusters] = useState<InfraCluster[]>([]);
  const [uploading, setUploading] = useState(false);

  const [clusterName, setClusterName] = useState("");
  const [clusterKind, setClusterKind] = useState<"datacenter" | "dgroup" | "center">("datacenter");
  const [clusterRegion, setClusterRegion] = useState("Global Mesh");
  const [selectedMembers, setSelectedMembers] = useState<string[]>([]);

  const loadMesh = useCallback(async () => {
    try {
      const [pRes, oRes, cRes] = await Promise.all([
        apiRequest<{ protocols: ProtocolCard[] }>("GET", "/api/network/protocols"),
        apiRequest<{ objects: DistributedObject[] }>("GET", "/api/network/objects"),
        apiRequest<{ clusters: InfraCluster[] }>("GET", "/api/infra/clusters")
      ]);
      setProtocols(pRes.protocols);
      setObjects(oRes.objects);
      setClusters(cRes.clusters);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not load network state.");
    }
  }, [notify]);

  useEffect(() => {
    void loadMesh();
  }, [loadMesh]);

  const handleUploadObject = async (list: FileList | null) => {
    if (!list || !list.length) return;
    setUploading(true);
    try {
      for (const f of Array.from(list)) {
        const contentBase64 = await fileToBase64(f);
        await apiRequest("POST", "/api/network/objects", {
          name: f.name,
          mimeType: f.type || "application/octet-stream",
          contentBase64,
          replicationFactor: 3
        });
      }
      await loadMesh();
      notify("File chunked into SHA-256 CIDs & replicated across active nodes.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploading(false);
    }
  };

  const handleHeal = async (cid: string) => {
    try {
      const res = await apiRequest<{ survivingReplicas: number; onlineNodeReplicas: number }>(
        "POST",
        `/api/network/objects/${encodeURIComponent(cid)}/heal`,
        {}
      );
      await loadMesh();
      notify(`Healed! ${res.survivingReplicas} surviving replica(s) (${res.onlineNodeReplicas} online node(s)).`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Healing failed.");
    }
  };

  const toggleMember = (id: string) => {
    setSelectedMembers(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };

  const handleCreateCluster = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest("POST", "/api/infra/clusters", {
        name: clusterName.trim(),
        kind: clusterKind,
        region: clusterRegion.trim() || "Global Mesh",
        memberIds: selectedMembers
      });
      setClusterName("");
      setSelectedMembers([]);
      await loadMesh();
      notify(`Created ${clusterKind.toUpperCase()} hierarchy tier.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not create cluster.");
    }
  };

  const handleDeleteCluster = async (id: string) => {
    try {
      await apiRequest("DELETE", `/api/infra/clusters/${encodeURIComponent(id)}`);
      await loadMesh();
      notify("Cluster removed.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not remove cluster.");
    }
  };

  const eligibleMembers =
    clusterKind === "datacenter"
      ? nodes.map(n => ({ id: n.nodeId, label: `${n.clusterName} (${n.cpuCores}c / ${n.ramGb}GB)` }))
      : clusterKind === "dgroup"
        ? clusters
            .filter(c => c.kind === "datacenter")
            .map(c => ({ id: c.id, label: `DC: ${c.name} (${c.nodeCount} nodes)` }))
        : clusters
            .filter(c => c.kind === "dgroup")
            .map(c => ({ id: c.id, label: `DGroup: ${c.name} (${c.nodeCount} nodes)` }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F3F7FC]">Mesh, IPFS &amp; Infrastructure</h1>
          <p className="mt-1 text-sm text-[#8FA2B7]">
            Content-addressed replication (P2P / P3P / U2U / CID / Torrent manifests) plus Node → Data Center → DGroup → Center hierarchy.
          </p>
        </div>
        <div className="flex rounded-xl border border-[#223042] bg-[#111924] p-1 text-xs">
          <button
            type="button"
            onClick={() => setTab("replication")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium ${
              tab === "replication" ? "bg-[#192434] text-[#DFC07A]" : "text-[#8FA2B7]"
            }`}
          >
            <Network className="h-3.5 w-3.5" />
            Replication &amp; CIDs
          </button>
          <button
            type="button"
            onClick={() => setTab("hierarchy")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium ${
              tab === "hierarchy" ? "bg-[#192434] text-[#DFC07A]" : "text-[#8FA2B7]"
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            DC / DGroup / Center
          </button>
        </div>
      </div>

      {/* Live Protocol Counts */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {protocols.map(p => (
          <div key={p.id} className="rounded-2xl border border-[#223042] bg-[#111924] p-4 space-y-1">
            <div className="text-[11px] font-medium text-[#7E92A8]">{p.id}</div>
            <div className="font-mono text-xl font-bold text-[#F3F7FC] tabular-nums">{p.activeCount}</div>
            <div className="text-[11px] text-[#8FA2B7]">{p.metricLabel}</div>
          </div>
        ))}
      </div>

      {tab === "replication" ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#223042] bg-[#111924] p-4">
            <div className="text-xs text-[#9EB0C3]">
              Uploaded objects are split into 64 KB SHA-256 chunks, assigned <span className="font-mono">magnet:?xt=urn:awe:</span> manifests, and replicated across online nodes plus the durable mirror so files stay reachable even if a host node drops offline.
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-[#DFC07A] px-4 py-2 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296] shrink-0">
              <Upload className="h-3.5 w-3.5" />
              {uploading ? "Replicating…" : "Upload & Replicate"}
              <input
                type="file"
                multiple
                className="hidden"
                onChange={e => void handleUploadObject(e.target.files)}
              />
            </label>
          </div>

          {objects.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#243347] bg-[#111924] p-10 text-center text-xs text-[#7E92A8]">
              No replicated objects yet. Upload a file above or publish a site bundle in Developer Dash.
            </div>
          ) : (
            <div className="space-y-3">
              {objects.map(obj => (
                <div key={obj.cid} className="rounded-2xl border border-[#223042] bg-[#111924] p-5 space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#7E92A8]">
                        <span>{obj.totalChunks} chunk(s)</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{(obj.sizeBytes / 1024).toFixed(1)} KB</span>
                        <span aria-hidden="true">·</span>
                        <span>{obj.survivingReplicas} surviving replica(s) ({obj.onlineNodeReplicas} node)</span>
                      </div>
                      <h3 className="font-display text-sm font-semibold text-[#F3F7FC] truncate">{obj.name}</h3>
                      <div className="font-mono text-[11px] text-[#DFC07A]">{shortId(obj.cid, 16, 8)}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleHeal(obj.cid)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#2B3C52] px-3 py-1.5 text-xs font-medium text-[#ECF1F7] hover:border-[#4EC49F]"
                    >
                      <RefreshCw className="h-3.5 w-3.5 text-[#4EC49F]" />
                      Verify &amp; Heal
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="inline-flex items-center gap-1.5 text-[#4EC49F]">
                      {obj.available ? <CheckCircle2 className="h-3.5 w-3.5" /> : <ShieldCheck className="h-3.5 w-3.5" />}
                      {obj.survivesNodeLoss
                        ? "Available & survives single-node failure"
                        : obj.available
                          ? "Available (heal recommended for redundancy)"
                          : "Unavailable"}
                    </span>
                    <span className="font-mono text-[#7E92A8] truncate max-w-[360px]">{obj.magnetUri}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-5">
          <form onSubmit={handleCreateCluster} className="rounded-2xl border border-[#223042] bg-[#111924] p-5 space-y-3.5 lg:col-span-2 h-fit">
            <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">Build Hierarchy Tier</h2>
            <p className="text-[11px] text-[#7E92A8]">
              Strict minimums enforced on the server: Data Center (2+ nodes) → DGroup (2+ Data Centers) → Center (2+ DGroups).
            </p>
            <div className="flex rounded-xl bg-[#0D141D] p-1 text-[11px]">
              {(["datacenter", "dgroup", "center"] as const).map(k => (
                <button
                  key={k}
                  type="button"
                  onClick={() => {
                    setClusterKind(k);
                    setSelectedMembers([]);
                  }}
                  className={`flex-1 rounded-lg py-1.5 font-medium ${
                    clusterKind === k ? "bg-[#192434] text-[#DFC07A]" : "text-[#8FA2B7]"
                  }`}
                >
                  {k === "datacenter" ? "Data Center" : k === "dgroup" ? "DGroup" : "Center"}
                </button>
              ))}
            </div>
            <input
              required
              value={clusterName}
              onChange={e => setClusterName(e.target.value)}
              placeholder={`Name for this ${clusterKind}`}
              className="w-full rounded-xl border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
            />
            <input
              value={clusterRegion}
              onChange={e => setClusterRegion(e.target.value)}
              placeholder="Region"
              className="w-full rounded-xl border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
            />
            <div className="space-y-1.5 max-h-44 overflow-y-auto rounded-xl border border-[#223042] bg-[#0D141D] p-2.5">
              {eligibleMembers.length === 0 ? (
                <p className="text-[11px] text-[#7E92A8] p-1">
                  Register at least 2{" "}
                  {clusterKind === "datacenter" ? "nodes in Node Dash" : clusterKind === "dgroup" ? "Data Centers" : "DGroups"} first.
                </p>
              ) : (
                eligibleMembers.map(m => (
                  <label key={m.id} className="flex items-center gap-2 text-xs text-[#ECF1F7] py-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedMembers.includes(m.id)}
                      onChange={() => toggleMember(m.id)}
                    />
                    <span className="truncate">{m.label}</span>
                  </label>
                ))
              )}
            </div>
            <button
              type="submit"
              disabled={selectedMembers.length < 2}
              className="w-full rounded-xl bg-[#DFC07A] py-2.5 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296] disabled:opacity-45"
            >
              Create {clusterKind === "datacenter" ? "Data Center" : clusterKind === "dgroup" ? "DGroup" : "Center"} ({selectedMembers.length} selected)
            </button>
          </form>

          <div className="lg:col-span-3 space-y-3">
            {clusters.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#243347] bg-[#111924] p-10 text-center text-xs text-[#7E92A8]">
                No Data Centers, DGroups, or Centers formed yet.
              </div>
            ) : (
              clusters.map(cl => (
                <div key={cl.id} className="rounded-2xl border border-[#223042] bg-[#111924] p-5 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[11px] uppercase tracking-wide text-[#DFC07A]">
                        {cl.kind} · {cl.region} · {cl.members.length} members ({cl.nodeCount} total nodes)
                      </div>
                      <h3 className="font-display text-base font-semibold text-[#F3F7FC]">{cl.name}</h3>
                    </div>
                    {cl.isMine && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteCluster(cl.id)}
                        className="text-[#7E92A8] hover:text-rose-400"
                        aria-label="Delete cluster"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                  <div className="text-xs text-[#9EB0C3] tabular-nums">
                    {cl.cpuCores} CPU cores · {cl.gpuPercent}% avg GPU · {cl.ramGb} GB RAM · {cl.storageGb} GB SSD · {cl.bandwidthMbps} Mbps
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
