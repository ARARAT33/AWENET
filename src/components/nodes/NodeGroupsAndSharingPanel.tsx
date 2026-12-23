import React, { useCallback, useEffect, useState } from "react";
import { Layers, Plus, RefreshCw, ShieldCheck, Sliders, Trash2 } from "lucide-react";
import { apiRequest } from "../../core/api";
import { useAwenet } from "../../context/AwenetContext";

interface Entitlements {
  networkSharePercent: number;
  privateReservePercent: number;
  accessMode: "public" | "hybrid" | "private";
  networkAccessAllowed: boolean;
  selfHostedOnly: boolean;
  autoDns: boolean;
  autoDnsTier: string;
  edgeCachePercent: number;
  securityShieldPercent: number;
  replicationPercent: number;
  signWithAweId: boolean;
  summary: string;
}

interface NodeGroupItem {
  id: string;
  name: string;
  description: string;
  parentGroupId: string | null;
  depth: number;
  directNodeIds: string[];
  childGroupIds: string[];
  recursiveGroupCount: number;
  totalNodes: number;
  onlineNodes: number;
  totalCpu: number;
  totalRamGb: number;
  totalStorageGb: number;
  totalBandwidthMbps: number;
  avgSharePercent: number;
  entitlements: Entitlements;
}

export function NodeGroupsAndSharingPanel() {
  const { nodes, refreshNodes, notify } = useAwenet();
  const [groups, setGroups] = useState<NodeGroupItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [newGroupName, setNewGroupName] = useState("");
  const [newGroupDesc, setNewGroupDesc] = useState("");
  const [parentGroupId, setParentGroupId] = useState("");
  const [shareDrafts, setShareDrafts] = useState<Record<string, number>>({});

  const loadGroups = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ groups: NodeGroupItem[] }>("GET", "/api/nodes/groups");
      setGroups(res.groups);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadGroups();
  }, [loadGroups]);

  const myNodes = nodes.filter(n => n.isMine);

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newGroupName.trim().length < 2) return;
    try {
      await apiRequest("POST", "/api/nodes/groups", {
        name: newGroupName.trim(),
        description: newGroupDesc.trim(),
        parentGroupId: parentGroupId || null
      });
      setNewGroupName("");
      setNewGroupDesc("");
      setParentGroupId("");
      notify("Hierarchical node group created.");
      await loadGroups();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not create group.");
    }
  };

  const handleToggleMember = async (group: NodeGroupItem, nodeId: string) => {
    const inside = group.directNodeIds.includes(nodeId);
    try {
      if (inside) {
        await apiRequest("DELETE", `/api/nodes/groups/${encodeURIComponent(group.id)}/members/${encodeURIComponent(nodeId)}`);
      } else {
        await apiRequest("POST", `/api/nodes/groups/${encodeURIComponent(group.id)}/members`, { nodeId });
      }
      await loadGroups();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to update group members.");
    }
  };

  const handleNestGroup = async (groupId: string, nextParent: string) => {
    try {
      await apiRequest("PATCH", `/api/nodes/groups/${encodeURIComponent(groupId)}`, {
        parentGroupId: nextParent || null
      });
      notify("Group hierarchy updated.");
      await loadGroups();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not nest group (cycle protection).");
    }
  };

  const handleSaveSharing = async (nodeId: string, percent: number, mode?: "public" | "hybrid" | "private") => {
    try {
      const res = await apiRequest<{ entitlements: Entitlements }>("PATCH", `/api/nodes/${encodeURIComponent(nodeId)}/sharing`, {
        networkSharePercent: percent,
        ...(mode ? { accessMode: mode } : {})
      });
      notify(`Node sharing updated: ${res.entitlements.accessMode.toUpperCase()} (${res.entitlements.networkSharePercent}%)`);
      await refreshNodes();
      await loadGroups();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not update sharing mode.");
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
      {/* Left: Hierarchical Node Groups */}
      <div className="xl:col-span-7 space-y-4">
        <div className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#F3F7FC]">
              <Layers className="h-4 w-4 text-[#DFC07A]" /> Hierarchical Node Groups
            </div>
            <button onClick={() => void loadGroups()} className="text-[#8FA2B7] hover:text-[#DFC07A]">
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
          <p className="text-[11px] text-[#8FA2B7]">
            Connect multiple nodes into groups, then combine groups inside larger parent super-groups recursively. Sites and backend services can bind directly to any group.
          </p>

          <form onSubmit={handleCreateGroup} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <input
              required
              value={newGroupName}
              onChange={e => setNewGroupName(e.target.value)}
              placeholder="Group name"
              className="rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-2 text-xs text-[#F3F7FC]"
            />
            <input
              value={newGroupDesc}
              onChange={e => setNewGroupDesc(e.target.value)}
              placeholder="Description"
              className="rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-2 text-xs text-[#F3F7FC]"
            />
            <select
              value={parentGroupId}
              onChange={e => setParentGroupId(e.target.value)}
              className="rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-2 text-xs text-[#F3F7FC]"
            >
              <option value="">Top-level group</option>
              {groups.map(g => (
                <option key={g.id} value={g.id}>Inside: {g.name}</option>
              ))}
            </select>
            <button type="submit" className="rounded-lg bg-[#DFC07A] px-3 py-2 text-xs font-semibold text-[#0A0F16] flex items-center justify-center gap-1">
              <Plus className="h-3.5 w-3.5" /> Create
            </button>
          </form>

          {groups.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#8FA2B7] border border-dashed border-[#223042] rounded-lg">
              No node groups yet. Create your first group to combine servers and build nested clusters.
            </div>
          ) : (
            <div className="space-y-2.5">
              {[...groups]
                .sort((a, b) => a.depth - b.depth)
                .map(g => (
                  <div
                    key={g.id}
                    style={{ marginLeft: `${Math.min(g.depth, 4) * 16}px` }}
                    className="rounded-lg border border-[#223042] bg-[#0A0F16] p-3 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-[#F3F7FC]">{g.name}</span>
                          <span className="text-[10px] font-mono text-[#DFC07A]">depth {g.depth}</span>
                          <span className="text-[10px] text-[#4EC49F]">
                            {g.onlineNodes}/{g.totalNodes} online
                          </span>
                        </div>
                        <div className="text-[10px] text-[#8FA2B7]">
                          {g.totalCpu} CPU · {g.totalRamGb} GB RAM · {g.totalStorageGb} GB Disk · Avg share {g.avgSharePercent}% · Auto DNS: {g.entitlements.autoDns ? "ON" : "OFF"}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <select
                          value={g.parentGroupId || ""}
                          onChange={e => void handleNestGroup(g.id, e.target.value)}
                          className="rounded border border-[#223042] bg-[#111924] px-2 py-1 text-[10px] text-[#D7DFEC]"
                        >
                          <option value="">Top-level</option>
                          {groups
                            .filter(other => other.id !== g.id)
                            .map(other => (
                              <option key={other.id} value={other.id}>Parent: {other.name}</option>
                            ))}
                        </select>
                        <button
                          onClick={async () => {
                            await apiRequest("DELETE", `/api/nodes/groups/${encodeURIComponent(g.id)}`);
                            await loadGroups();
                          }}
                          className="p-1 rounded border border-[#223042] text-rose-400"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1 pt-1 border-t border-[#223042]/70">
                      <span className="text-[10px] text-[#8FA2B7] mr-1">Nodes:</span>
                      {nodes.map(n => {
                        const inside = g.directNodeIds.includes(n.nodeId);
                        return (
                          <button
                            key={n.nodeId}
                            onClick={() => void handleToggleMember(g, n.nodeId)}
                            className={`rounded border px-2 py-0.5 text-[10px] ${
                              inside
                                ? "border-[#4EC49F] bg-[#4EC49F]/15 text-[#4EC49F]"
                                : "border-[#223042] bg-[#111924] text-[#8FA2B7]"
                            }`}
                          >
                            {n.clusterName}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
            </div>
          )}
        </div>
      </div>

      {/* Right: Node Sharing Split (Public / Hybrid / Private) */}
      <div className="xl:col-span-5 space-y-4">
        <div className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#F3F7FC]">
              <Sliders className="h-4 w-4 text-[#DFC07A]" /> Resource Sharing & Privacy Split
            </div>
            <span className="inline-flex items-center gap-1 rounded border border-[#4EC49F]/40 bg-[#4EC49F]/10 px-2 py-0.5 text-[10px] font-semibold text-[#4EC49F]">
              <ShieldCheck className="h-3 w-3" /> Sign with AWE-ID ALWAYS 100%
            </span>
          </div>
          <p className="text-[11px] text-[#8FA2B7]">
            Give 100% to the network, split 50/50 with your own projects (proportional DNS/cache/security), or set 0% private to block network access completely. Sign with AWE-ID always works.
          </p>

          {myNodes.length === 0 ? (
            <div className="py-6 text-center text-xs text-[#8FA2B7]">Register a node above to configure its sharing split.</div>
          ) : (
            <div className="space-y-3">
              {myNodes.map(node => {
                const raw = node as unknown as {
                  networkSharePercent?: number;
                  accessMode?: "public" | "hybrid" | "private";
                };
                const pct = shareDrafts[node.nodeId] ?? raw.networkSharePercent ?? 100;
                const mode = pct === 0 ? "private" : pct === 100 ? "public" : "hybrid";
                return (
                  <div key={node.nodeId} className="rounded-lg border border-[#223042] bg-[#0A0F16] p-3 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-xs font-semibold text-[#F3F7FC]">{node.clusterName}</div>
                        <div className="font-mono text-[10px] text-[#8FA2B7]">{node.nodeId.slice(-10)} · {node.regionBucket}</div>
                      </div>
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-semibold uppercase ${
                          mode === "public"
                            ? "bg-[#4EC49F]/15 text-[#4EC49F]"
                            : mode === "hybrid"
                            ? "bg-[#DFC07A]/20 text-[#DFC07A]"
                            : "bg-rose-500/20 text-rose-300"
                        }`}
                      >
                        {mode} · {pct}%
                      </span>
                    </div>

                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={pct}
                      onChange={e => setShareDrafts(prev => ({ ...prev, [node.nodeId]: Number(e.target.value) }))}
                      className="w-full accent-[#DFC07A]"
                    />

                    <div className="grid grid-cols-3 gap-1.5 text-[10px]">
                      <button
                        onClick={() => {
                          setShareDrafts(prev => ({ ...prev, [node.nodeId]: 100 }));
                          void handleSaveSharing(node.nodeId, 100, "public");
                        }}
                        className="rounded border border-[#223042] bg-[#111924] py-1 text-[#4EC49F]"
                      >
                        100% Public
                      </button>
                      <button
                        onClick={() => {
                          setShareDrafts(prev => ({ ...prev, [node.nodeId]: 50 }));
                          void handleSaveSharing(node.nodeId, 50, "hybrid");
                        }}
                        className="rounded border border-[#223042] bg-[#111924] py-1 text-[#DFC07A]"
                      >
                        50/50 Hybrid
                      </button>
                      <button
                        onClick={() => {
                          setShareDrafts(prev => ({ ...prev, [node.nodeId]: 0 }));
                          void handleSaveSharing(node.nodeId, 0, "private");
                        }}
                        className="rounded border border-[#223042] bg-[#111924] py-1 text-rose-300"
                      >
                        0% Private
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-1 text-[10px] text-[#A7B2C3] font-mono pt-1 border-t border-[#223042]/70">
                      <span>Auto DNS: {pct > 0 ? (pct === 100 ? "Full" : `${pct}%`) : "OFF"}</span>
                      <span>Cache: {pct}%</span>
                      <span>Security: {pct}%</span>
                      <span className="text-[#4EC49F]">AWE-ID Sign: ON</span>
                    </div>

                    <button
                      onClick={() => void handleSaveSharing(node.nodeId, pct, mode)}
                      className="w-full rounded-lg bg-[#DFC07A] py-1.5 text-[11px] font-semibold text-[#0A0F16]"
                    >
                      Apply {pct}% Network / {100 - pct}% Private
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
