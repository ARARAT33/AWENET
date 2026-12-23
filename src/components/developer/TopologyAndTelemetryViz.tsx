import React, { useMemo, useState } from "react";
import { Activity, AlertTriangle, GitBranch, Layers, Server } from "lucide-react";

export interface TelemetryData {
  totalRequests: number;
  avgLatencyMs: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  errorRatePercent: number;
  statusBuckets: { s2xx: number; s3xx: number; s4xx: number; s5xx: number };
  timeline: Array<{ bucket: string; count: number; avgLatencyMs: number; errors: number }>;
  topRoutes: Array<{ route: string; method: string; count: number; avgLatencyMs: number; errorCount: number }>;
}

export interface TopologyGraphData {
  nodes: Array<{
    id: string;
    label: string;
    kind: "node" | "group" | "site" | "service" | "bridge" | "webhook";
    status: string;
    meta: string;
  }>;
  edges: Array<{ from: string; to: string; kind: string }>;
  counts: { nodes: number; edges: number };
}

const KIND_META: Record<
  TopologyGraphData["nodes"][number]["kind"],
  { title: string; color: string; lane: number }
> = {
  node: { title: "Nodes", color: "#4EC49F", lane: 0 },
  group: { title: "Groups", color: "#DFC07A", lane: 1 },
  site: { title: "Sites", color: "#6FA8DC", lane: 2 },
  service: { title: "Backends", color: "#B89AF0", lane: 3 },
  bridge: { title: "Bridges", color: "#F2A65A", lane: 4 },
  webhook: { title: "Webhooks", color: "#E87A90", lane: 5 }
};

export function LiveTopologyGraph({
  graph,
  emptyLabel = "No connected nodes, groups, sites, or bridges yet."
}: {
  graph: TopologyGraphData | null;
  emptyLabel?: string;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const layout = useMemo(() => {
    if (!graph || graph.nodes.length === 0) return null;
    const width = 960;
    const lanes: Array<typeof graph.nodes> = [[], [], [], [], [], []];
    for (const n of graph.nodes) {
      lanes[KIND_META[n.kind]?.lane ?? 0].push(n);
    }
    const maxLaneCount = Math.max(1, ...lanes.map(l => l.length));
    const height = Math.max(260, Math.min(480, maxLaneCount * 58 + 76));
    const pos = new Map<string, { x: number; y: number; node: typeof graph.nodes[number] }>();
    const laneX = (idx: number) => 82 + (idx * (width - 164)) / 5;

    lanes.forEach((items, laneIdx) => {
      const gap = (height - 76) / Math.max(1, items.length);
      items.forEach((item, i) => {
        pos.set(item.id, {
          x: laneX(laneIdx),
          y: 52 + gap * i + gap / 2,
          node: item
        });
      });
    });

    const drawnEdges = graph.edges
      .map(e => {
        const a = pos.get(e.from);
        const b = pos.get(e.to);
        if (!a || !b) return null;
        return { ...e, x1: a.x, y1: a.y, x2: b.x, y2: b.y };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    return { width, height, lanes, pos, drawnEdges, laneX };
  }, [graph]);

  if (!layout || !graph) {
    return (
      <div className="flex h-44 items-center justify-center rounded-xl border border-dashed border-[#223042] text-xs text-[#7E92A8]">
        {emptyLabel}
      </div>
    );
  }

  const selected = selectedId ? layout.pos.get(selectedId)?.node : null;

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-xl border border-[#223042] bg-[#0B1119]/70 p-2">
        <svg viewBox={`0 0 ${layout.width} ${layout.height}`} className="w-full min-w-[680px] select-none" role="img" aria-label="Live network and API topology graph">
          <defs>
            <linearGradient id="aw-edge-grad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#4EC49F" stopOpacity="0.65" />
              <stop offset="100%" stopColor="#DFC07A" stopOpacity="0.7" />
            </linearGradient>
          </defs>

          {/* Column headers */}
          {(["node", "group", "site", "service", "bridge", "webhook"] as const).map((k, idx) => (
            <text
              key={k}
              x={layout.laneX(idx)}
              y={24}
              textAnchor="middle"
              fontSize="11"
              fontWeight="600"
              fill="#8FA2B7"
            >
              {KIND_META[k].title} ({layout.lanes[idx].length})
            </text>
          ))}

          {/* Edges */}
          {layout.drawnEdges.map((e, idx) => {
            const active = selectedId === e.from || selectedId === e.to;
            const mx = (e.x1 + e.x2) / 2;
            const d = `M ${e.x1} ${e.y1} C ${mx} ${e.y1}, ${mx} ${e.y2}, ${e.x2} ${e.y2}`;
            return (
              <path
                key={`${e.from}-${e.to}-${idx}`}
                d={d}
                fill="none"
                stroke={active ? "#DFC07A" : "url(#aw-edge-grad)"}
                strokeWidth={active ? 2.4 : 1.4}
                strokeOpacity={selectedId && !active ? 0.16 : 0.72}
                className="aw-flow-line"
              />
            );
          })}

          {/* Nodes */}
          {Array.from(layout.pos.values()).map(({ x, y, node }) => {
            const meta = KIND_META[node.kind];
            const isSel = selectedId === node.id;
            const label = node.label.length > 15 ? `${node.label.slice(0, 14)}…` : node.label;
            return (
              <g
                key={node.id}
                transform={`translate(${x}, ${y})`}
                className="cursor-pointer"
                onClick={() => setSelectedId(isSel ? null : node.id)}
              >
                <rect
                  x={-62}
                  y={-18}
                  width={124}
                  height={36}
                  rx={10}
                  fill="#111924"
                  stroke={isSel ? meta.color : "#2B3C52"}
                  strokeWidth={isSel ? 2 : 1}
                  opacity={selectedId && !isSel ? 0.58 : 1}
                />
                <circle cx={-48} cy={0} r={4.5} fill={meta.color} />
                <text
                  x={-37}
                  y={4}
                  fontSize="11"
                  fontWeight="600"
                  fill="#ECF1F7"
                >
                  {label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#8FA2B7]">
        <div className="flex flex-wrap items-center gap-3">
          <span>{graph.counts.nodes} entities</span>
          <span aria-hidden="true">·</span>
          <span>{graph.counts.edges} live links</span>
          <span aria-hidden="true">·</span>
          <span>Click any entity to trace its connections</span>
        </div>
        {selected && (
          <div className="flex items-center gap-2 font-mono text-[11px] text-[#ECF1F7]">
            <GitBranch className="h-3.5 w-3.5 text-[#DFC07A]" />
            <span>{selected.label}</span>
            <span className="text-[#7E92A8]">({selected.kind} · {selected.status} · {selected.meta})</span>
          </div>
        )}
      </div>
    </div>
  );
}

export function LiveTelemetryBoard({ telemetry }: { telemetry: TelemetryData | null }) {
  if (!telemetry) {
    return (
      <div className="flex h-36 items-center justify-center rounded-xl border border-dashed border-[#223042] text-xs text-[#7E92A8]">
        Loading live API telemetry…
      </div>
    );
  }

  const maxCount = Math.max(1, ...telemetry.timeline.map(t => t.count));
  const totalStatus = Math.max(
    1,
    telemetry.statusBuckets.s2xx +
      telemetry.statusBuckets.s3xx +
      telemetry.statusBuckets.s4xx +
      telemetry.statusBuckets.s5xx
  );

  return (
    <div className="space-y-5">
      {/* KPI Strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-[#223042] bg-[#111924] p-4 aw-panel-lift">
          <div className="flex items-center justify-between text-xs text-[#8FA2B7]">
            <span>Tracked requests</span>
            <Activity className="h-3.5 w-3.5 text-[#4EC49F]" />
          </div>
          <div className="mt-2 font-display text-2xl font-bold tabular-nums text-[#F3F7FC]">
            {telemetry.totalRequests.toLocaleString()}
          </div>
        </div>
        <div className="rounded-xl border border-[#223042] bg-[#111924] p-4 aw-panel-lift">
          <div className="flex items-center justify-between text-xs text-[#8FA2B7]">
            <span>Avg / P50 latency</span>
            <Server className="h-3.5 w-3.5 text-[#DFC07A]" />
          </div>
          <div className="mt-2 font-display text-2xl font-bold tabular-nums text-[#F3F7FC]">
            {telemetry.avgLatencyMs}ms
            <span className="ml-2 font-mono text-xs font-medium text-[#8FA2B7]">p50 {telemetry.p50LatencyMs}ms</span>
          </div>
        </div>
        <div className="rounded-xl border border-[#223042] bg-[#111924] p-4 aw-panel-lift">
          <div className="flex items-center justify-between text-xs text-[#8FA2B7]">
            <span>P95 tail latency</span>
            <Layers className="h-3.5 w-3.5 text-[#6FA8DC]" />
          </div>
          <div className="mt-2 font-display text-2xl font-bold tabular-nums text-[#F3F7FC]">
            {telemetry.p95LatencyMs}ms
          </div>
        </div>
        <div className="rounded-xl border border-[#223042] bg-[#111924] p-4 aw-panel-lift">
          <div className="flex items-center justify-between text-xs text-[#8FA2B7]">
            <span>Error rate (4xx+5xx)</span>
            <AlertTriangle className="h-3.5 w-3.5 text-[#E87A90]" />
          </div>
          <div className="mt-2 font-display text-2xl font-bold tabular-nums text-[#F3F7FC]">
            {telemetry.errorRatePercent}%
          </div>
        </div>
      </div>

      {/* Real SVG Request Volume Chart + Status Bar */}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="rounded-xl border border-[#223042] bg-[#111924] p-4 lg:col-span-2">
          <div className="mb-3 flex items-center justify-between text-xs">
            <span className="font-semibold text-[#ECF1F7]">Request volume per minute</span>
            <span className="font-mono text-[#7E92A8]">Real SQLite rolling window</span>
          </div>
          {telemetry.timeline.length === 0 ? (
            <div className="flex h-36 items-center justify-center text-xs text-[#7E92A8]">
              Waiting for API traffic…
            </div>
          ) : (
            <svg viewBox="0 0 640 160" className="h-40 w-full">
              {telemetry.timeline.map((pt, i) => {
                const bw = 600 / Math.max(1, telemetry.timeline.length);
                const x = 20 + i * bw + 4;
                const h = Math.max(4, Math.round((pt.count / maxCount) * 112));
                const y = 132 - h;
                return (
                  <g key={pt.bucket}>
                    <rect
                      x={x}
                      y={y}
                      width={Math.max(8, bw - 8)}
                      height={h}
                      rx={5}
                      fill={pt.errors > 0 ? "#E87A90" : "#4EC49F"}
                      fillOpacity="0.82"
                    />
                    <text
                      x={x + Math.max(8, bw - 8) / 2}
                      y={150}
                      textAnchor="middle"
                      fontSize="9.5"
                      fill="#7E92A8"
                    >
                      {pt.bucket}
                    </text>
                  </g>
                );
              })}
            </svg>
          )}
        </div>

        <div className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-4">
          <div className="text-xs font-semibold text-[#ECF1F7]">HTTP status distribution</div>
          <div className="flex h-3 w-full overflow-hidden rounded-full bg-[#182433]">
            <div
              className="bg-[#4EC49F] transition-all"
              style={{ width: `${(telemetry.statusBuckets.s2xx / totalStatus) * 100}%` }}
            />
            <div
              className="bg-[#6FA8DC] transition-all"
              style={{ width: `${(telemetry.statusBuckets.s3xx / totalStatus) * 100}%` }}
            />
            <div
              className="bg-[#DFC07A] transition-all"
              style={{ width: `${(telemetry.statusBuckets.s4xx / totalStatus) * 100}%` }}
            />
            <div
              className="bg-[#E87A90] transition-all"
              style={{ width: `${(telemetry.statusBuckets.s5xx / totalStatus) * 100}%` }}
            />
          </div>
          <div className="space-y-2 text-xs tabular-nums">
            <div className="flex justify-between">
              <span className="text-[#4EC49F]">2xx Success</span>
              <span className="font-mono text-[#ECF1F7]">{telemetry.statusBuckets.s2xx}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#6FA8DC]">3xx Redirect</span>
              <span className="font-mono text-[#ECF1F7]">{telemetry.statusBuckets.s3xx}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#DFC07A]">4xx Client</span>
              <span className="font-mono text-[#ECF1F7]">{telemetry.statusBuckets.s4xx}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#E87A90]">5xx Server</span>
              <span className="font-mono text-[#ECF1F7]">{telemetry.statusBuckets.s5xx}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Top Routes */}
      {telemetry.topRoutes.length > 0 && (
        <div className="rounded-xl border border-[#223042] bg-[#111924] p-4 overflow-x-auto">
          <div className="mb-3 text-xs font-semibold text-[#ECF1F7]">Most active API endpoints</div>
          <table className="w-full min-w-[500px] text-left text-xs tabular-nums">
            <thead>
              <tr className="border-b border-[#1E2C3D] text-[#7E92A8]">
                <th className="py-2 pr-3 font-medium">Method</th>
                <th className="py-2 pr-3 font-medium">Route group</th>
                <th className="py-2 pr-3 text-right font-medium">Requests</th>
                <th className="py-2 pr-3 text-right font-medium">Avg latency</th>
                <th className="py-2 text-right font-medium">Errors</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A2636]">
              {telemetry.topRoutes.map(r => (
                <tr key={`${r.method}-${r.route}`} className="hover:bg-[#16202E]/60">
                  <td className="py-2 pr-3 font-mono font-semibold text-[#DFC07A]">{r.method}</td>
                  <td className="py-2 pr-3 font-mono text-[#ECF1F7]">{r.route}</td>
                  <td className="py-2 pr-3 text-right font-mono text-[#ECF1F7]">{r.count}</td>
                  <td className="py-2 pr-3 text-right font-mono text-[#4EC49F]">{r.avgLatencyMs}ms</td>
                  <td className="py-2 text-right font-mono text-[#E87A90]">{r.errorCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
