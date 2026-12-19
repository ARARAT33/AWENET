import React from "react";
import { Network, RefreshCw, ShieldCheck } from "lucide-react";
import { useAwenet } from "../../context/AwenetContext";

export function NodesMapModule() {
  const { nodes, connections, refreshNodes, setActiveModule } = useAwenet();

  const onlineNodes = nodes.filter(n => n.status === "online");
  const pos = (idx: number, total: number) => {
    const cx = 360;
    const cy = 190;
    const r = total === 1 ? 0 : 135;
    const angle = (idx / Math.max(total, 1)) * Math.PI * 2 - Math.PI / 2;
    return { x: cx + Math.cos(angle) * r, y: cy + Math.sin(angle) * r };
  };

  const coordMap = new Map<string, { x: number; y: number }>();
  nodes.forEach((n, idx) => coordMap.set(n.nodeId, pos(idx, nodes.length)));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F3F7FC]">NODESMAP Topology</h1>
          <p className="mt-1 text-sm text-[#8FA2B7]">
            Real registered nodes and recorded links from SQLite. Privacy-filtered: no raw IP addresses, emails, or
            physical coordinates are exposed.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void refreshNodes()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#2B3C52] bg-[#111924] px-3 py-2 text-xs text-[#ECF1F7]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => setActiveModule("twonode")}
            className="rounded-lg bg-[#DFC07A] px-3.5 py-2 text-xs font-semibold text-[#0B1017] hover:bg-[#ECD294]"
          >
            Register Node
          </button>
        </div>
      </div>

      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-[#223042] bg-[#111924] p-4">
          <div className="text-xs text-[#8FA2B7]">Total Nodes</div>
          <div className="mt-1 font-display text-2xl font-semibold tabular-nums text-[#F3F7FC]">{nodes.length}</div>
        </div>
        <div className="rounded-xl border border-[#223042] bg-[#111924] p-4">
          <div className="text-xs text-[#8FA2B7]">Online Nodes</div>
          <div className="mt-1 font-display text-2xl font-semibold tabular-nums text-[#4EC49F]">{onlineNodes.length}</div>
        </div>
        <div className="rounded-xl border border-[#223042] bg-[#111924] p-4">
          <div className="text-xs text-[#8FA2B7]">Recorded Links</div>
          <div className="mt-1 font-display text-2xl font-semibold tabular-nums text-[#F3F7FC]">{connections.length}</div>
        </div>
        <div className="rounded-xl border border-[#223042] bg-[#111924] p-4">
          <div className="text-xs text-[#8FA2B7]">Privacy Filter</div>
          <div className="mt-1 inline-flex items-center gap-1.5 text-sm font-medium text-[#4EC49F]">
            <ShieldCheck className="h-4 w-4" /> Active
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-[#223042] bg-[#111924] p-5">
        {nodes.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <Network className="h-8 w-8 text-[#4B5F77]" />
            <p className="mt-3 text-sm font-medium text-[#ECF1F7]">No nodes registered on NODESMAP yet</p>
            <p className="mt-1 max-w-md text-xs text-[#8FA2B7]">
              No simulated or hardcoded peers are displayed. Register a real node in 2NODE to populate the topology.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <svg viewBox="0 0 720 380" className="w-full max-w-[780px] mx-auto block" role="img" aria-label="Registered AWENET node topology">
              {connections.map(conn => {
                const a = coordMap.get(conn.fromNodeId);
                const b = coordMap.get(conn.toNodeId);
                if (!a || !b) return null;
                return (
                  <line
                    key={conn.id}
                    x1={a.x}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                    stroke="#32455D"
                    strokeWidth="2"
                  />
                );
              })}
              {nodes.map(node => {
                const pt = coordMap.get(node.nodeId) || { x: 360, y: 190 };
                const fill = node.status === "online" ? "#4EC49F" : "#4B5F77";
                return (
                  <g key={node.nodeId}>
                    <circle cx={pt.x} cy={pt.y} r="18" fill="#0E1520" stroke={node.isMine ? "#DFC07A" : fill} strokeWidth="2.5" />
                    <circle cx={pt.x} cy={pt.y} r="6" fill={fill} />
                    <text x={pt.x} y={pt.y + 34} textAnchor="middle" fill="#ECF1F7" fontSize="11" fontFamily="JetBrains Mono, monospace">
                      {node.nodeId.slice(0, 14)}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        )}
      </section>

      {nodes.length > 0 && (
        <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#1E2C3D] text-[#7E92A8]">
              <tr>
                <th className="py-2 pr-4 font-medium">Node ID</th>
                <th className="py-2 pr-4 font-medium">Cluster</th>
                <th className="py-2 pr-4 font-medium">Region Bucket</th>
                <th className="py-2 pr-4 font-medium">Protocol</th>
                <th className="py-2 pr-4 font-medium">Capacity</th>
                <th className="py-2 text-right font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2C3D]">
              {nodes.map(n => (
                <tr key={n.nodeId}>
                  <td className="py-3 pr-4 font-mono text-[#DFC07A]">{n.nodeId}</td>
                  <td className="py-3 pr-4 text-[#ECF1F7]">{n.clusterName}</td>
                  <td className="py-3 pr-4 text-[#A7B7C8]">{n.regionBucket}</td>
                  <td className="py-3 pr-4 text-[#A7B7C8]">{n.protocol}</td>
                  <td className="py-3 pr-4 font-mono tabular-nums text-[#A7B7C8]">
                    {n.cpuCores}c / {n.ramGb}G / {n.storageGb}G
                  </td>
                  <td className={`py-3 text-right font-medium ${n.status === "online" ? "text-[#4EC49F]" : "text-[#7E92A8]"}`}>
                    {n.status}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
