import React, { useCallback, useEffect, useState } from "react";
import { Activity, Cpu, HardDrive, Link2, Power, Radio, Server, Wifi, Zap } from "lucide-react";
import { useAwenet, type ServerNode } from "../../context/AwenetContext";
import { apiRequest } from "../../core/api";
import nodeArtImg from "../../assets/images/awenet_node_art_1797702335195.jpg";
import { NodeGroupsAndSharingPanel } from "../nodes/NodeGroupsAndSharingPanel";

interface NodeStats {
  totalNodes: number;
  onlineNodes: number;
  totalCpu: number;
  onlineCpu: number;
  avgGpu: number;
  totalRamGb: number;
  totalStorageGb: number;
  totalBandwidthMbps: number;
  onlineBandwidthMbps: number;
  verifiedProofs: number;
  totalRewardsOnecoin: number;
  tiers: Record<string, number>;
}

export function TwoNodeModule() {
  const {
    nodes,
    contributions,
    registerNode,
    setNodeStatus,
    connectNodes,
    runVerifiedComputeProof,
    rtcState,
    createRtcOffer,
    acceptRtcOffer,
    acceptRtcAnswer,
    closeRtc,
    notify
  } = useAwenet();

  const [stats, setStats] = useState<NodeStats | null>(null);
  const [clusterName, setClusterName] = useState("Core Cluster");
  const [regionBucket, setRegionBucket] = useState("Global-Anycast");
  const [protocol, setProtocol] = useState<ServerNode["protocol"]>("WebSocket");
  const [multiaddr, setMultiaddr] = useState("/dns4/localhost/tcp/3000/ws");
  const [cpuCores, setCpuCores] = useState(4);
  const [gpuPercent, setGpuPercent] = useState(0);
  const [ramGb, setRamGb] = useState(8);
  const [storageGb, setStorageGb] = useState(100);
  const [bandwidthMbps, setBandwidthMbps] = useState(100);
  const [priceCpu, setPriceCpu] = useState(100);

  const [fromNode, setFromNode] = useState("");
  const [toNode, setToNode] = useState("");
  const [busyNode, setBusyNode] = useState<string | null>(null);
  const [sdpInput, setSdpInput] = useState("");

  const loadStats = useCallback(async () => {
    try {
      const s = await apiRequest<NodeStats>("GET", "/api/nodes/stats");
      setStats(s);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadStats();
  }, [loadStats, nodes.length]);

  const myNodes = nodes.filter(n => n.isMine);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await registerNode({
        clusterName,
        regionBucket,
        multiaddr,
        protocol,
        cpuCores: Number(cpuCores),
        gpuPercent: Number(gpuPercent),
        ramGb: Number(ramGb),
        storageGb: Number(storageGb),
        bandwidthMbps: Number(bandwidthMbps),
        priceCpuMinor: Number(priceCpu),
        priceGpuMinor: 250,
        priceRamMinor: 50,
        priceStorageMinor: 20,
        priceBandwidthMinor: 15
      });
      await loadStats();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Node registration failed.");
    }
  };

  const handleRunProof = async (nodeId: string) => {
    setBusyNode(nodeId);
    try {
      await runVerifiedComputeProof(nodeId);
      await loadStats();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Compute proof failed.");
    } finally {
      setBusyNode(null);
    }
  };

  const handleLink = async (e: React.FormEvent) => {
    e.preventDefault();
    const f = fromNode || myNodes[0]?.nodeId;
    const t = toNode || nodes.find(n => n.nodeId !== f)?.nodeId;
    if (!f || !t || f === t) return notify("Select two distinct nodes to link.");
    try {
      await connectNodes(f, t, "websocket");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to record link.");
    }
  };

  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-2xl border border-[#223042] bg-[#111924] p-6 lg:p-8">
        <img
          src={nodeArtImg}
          alt="Modular aluminum and brass node architecture"
          referrerPolicy="no-referrer"
          className="absolute right-0 top-0 hidden h-full w-1/2 object-cover opacity-20 md:block"
        />
        <div className="relative max-w-2xl space-y-2">
          <h1 className="font-display text-2xl font-bold text-[#F3F7FC]">Node Dash</h1>
          <p className="text-sm text-[#A7B7C8]">
            Contribute CPU, GPU, RAM, SSD, and bandwidth to the global AWENET mesh. Monitor live network-wide capacity, tiers, and verified ONECOIN rewards.
          </p>
        </div>
      </section>

      {/* Network-Wide Aggregate Capacity */}
      {stats && (
        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {[
            { icon: Server, label: "Nodes Online", value: `${stats.onlineNodes} / ${stats.totalNodes}`, sub: `${stats.verifiedProofs} proofs` },
            { icon: Cpu, label: "CPU / GPU", value: `${stats.onlineCpu} / ${stats.totalCpu} cores`, sub: `Avg GPU ${stats.avgGpu}%` },
            { icon: Activity, label: "RAM Pool", value: `${stats.totalRamGb} GB`, sub: "Combined memory" },
            { icon: HardDrive, label: "Storage Pool", value: `${stats.totalStorageGb} GB`, sub: "SSD / HDD" },
            { icon: Wifi, label: "Bandwidth", value: `${stats.onlineBandwidthMbps} Mbps`, sub: `${stats.totalRewardsOnecoin.toFixed(2)} ONE paid` }
          ].map(card => {
            const Icon = card.icon;
            return (
              <div key={card.label} className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-1.5">
                <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-[#7E92A8]">
                  <Icon className="h-3.5 w-3.5 text-[#DFC07A]" />
                  {card.label}
                </div>
                <div className="font-mono text-base font-bold tabular-nums text-[#ECF1F7]">{card.value}</div>
                <div className="text-[11px] text-[#8FA2B7]">{card.sub}</div>
              </div>
            );
          })}
        </section>
      )}

      {stats && Object.keys(stats.tiers).length > 0 && (
        <div className="flex flex-wrap items-center gap-4 rounded-xl border border-[#223042] bg-[#111924] px-5 py-3 text-xs">
          <span className="font-semibold text-[#8FA2B7]">Node Tiers:</span>
          {Object.entries(stats.tiers).map(([tier, count]) => (
            <span key={tier} className="font-mono text-[#ECF1F7]">
              <span className="capitalize text-[#DFC07A]">{tier}</span>: {count}
            </span>
          ))}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <form onSubmit={handleRegister} className="rounded-xl border border-[#223042] bg-[#111924] p-6 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
            <Cpu className="h-4 w-4 text-[#DFC07A]" />
            Contribute a Node
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <input
              value={clusterName}
              onChange={e => setClusterName(e.target.value)}
              placeholder="Cluster name"
              className="rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
            />
            <input
              value={regionBucket}
              onChange={e => setRegionBucket(e.target.value)}
              placeholder="Region bucket"
              className="rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <select
              value={protocol}
              onChange={e => setProtocol(e.target.value as ServerNode["protocol"])}
              className="rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
            >
              <option value="WebSocket">WebSocket</option>
              <option value="WebRTC">WebRTC</option>
              <option value="QUIC">QUIC</option>
              <option value="TCP">TCP</option>
              <option value="Relay">Relay</option>
            </select>
            <input
              value={multiaddr}
              onChange={e => setMultiaddr(e.target.value)}
              placeholder="Multiaddr / endpoint"
              className="sm:col-span-2 rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 font-mono text-xs text-[#ECF1F7]"
            />
          </div>
          <div className="grid grid-cols-3 gap-3 text-xs">
            <label className="space-y-1 text-[#8FA2B7]">
              <span>CPU Cores</span>
              <input type="number" min="1" value={cpuCores} onChange={e => setCpuCores(Number(e.target.value))} className="w-full rounded border border-[#223042] bg-[#0A0F16] px-2.5 py-1.5 text-[#ECF1F7]" />
            </label>
            <label className="space-y-1 text-[#8FA2B7]">
              <span>GPU %</span>
              <input type="number" min="0" max="100" value={gpuPercent} onChange={e => setGpuPercent(Number(e.target.value))} className="w-full rounded border border-[#223042] bg-[#0A0F16] px-2.5 py-1.5 text-[#ECF1F7]" />
            </label>
            <label className="space-y-1 text-[#8FA2B7]">
              <span>RAM (GB)</span>
              <input type="number" min="1" value={ramGb} onChange={e => setRamGb(Number(e.target.value))} className="w-full rounded border border-[#223042] bg-[#0A0F16] px-2.5 py-1.5 text-[#ECF1F7]" />
            </label>
            <label className="space-y-1 text-[#8FA2B7]">
              <span>Disk (GB)</span>
              <input type="number" min="1" value={storageGb} onChange={e => setStorageGb(Number(e.target.value))} className="w-full rounded border border-[#223042] bg-[#0A0F16] px-2.5 py-1.5 text-[#ECF1F7]" />
            </label>
            <label className="space-y-1 text-[#8FA2B7]">
              <span>Mbps</span>
              <input type="number" min="1" value={bandwidthMbps} onChange={e => setBandwidthMbps(Number(e.target.value))} className="w-full rounded border border-[#223042] bg-[#0A0F16] px-2.5 py-1.5 text-[#ECF1F7]" />
            </label>
            <label className="space-y-1 text-[#8FA2B7]">
              <span>CPU Price</span>
              <input type="number" min="1" value={priceCpu} onChange={e => setPriceCpu(Number(e.target.value))} className="w-full rounded border border-[#223042] bg-[#0A0F16] px-2.5 py-1.5 text-[#ECF1F7]" />
            </label>
          </div>
          <button type="submit" className="w-full rounded-lg bg-[#DFC07A] py-2.5 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296]">
            Register Node to Network
          </button>
        </form>

        <div className="space-y-6">
          <div className="rounded-xl border border-[#223042] bg-[#111924] p-6 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
              <Radio className="h-4 w-4 text-[#4EC49F]" />
              Direct Browser WebRTC Pairing ({rtcState.status})
            </div>
            <p className="text-xs text-[#8FA2B7]">
              Exchange SDP offers manually to open a direct peer-to-peer DataChannel between two browsers.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void createRtcOffer().catch(e => notify(String(e)))}
                className="rounded-lg border border-[#2B3C52] bg-[#0D141D] px-3 py-1.5 text-xs text-[#ECF1F7] hover:border-[#DFC07A]"
              >
                Create Offer
              </button>
              <button
                type="button"
                onClick={() => void acceptRtcOffer(sdpInput).catch(e => notify(String(e)))}
                className="rounded-lg border border-[#2B3C52] bg-[#0D141D] px-3 py-1.5 text-xs text-[#ECF1F7]"
              >
                Accept Offer
              </button>
              <button
                type="button"
                onClick={() => void acceptRtcAnswer(sdpInput).catch(e => notify(String(e)))}
                className="rounded-lg border border-[#2B3C52] bg-[#0D141D] px-3 py-1.5 text-xs text-[#ECF1F7]"
              >
                Accept Answer
              </button>
              <button
                type="button"
                onClick={closeRtc}
                className="rounded-lg border border-[#2B3C52] px-3 py-1.5 text-xs text-[#8FA2B7]"
              >
                Close
              </button>
            </div>
            {rtcState.localSdp && (
              <textarea
                readOnly
                value={rtcState.localSdp}
                rows={3}
                className="w-full rounded border border-[#223042] bg-[#0A0F16] p-2 font-mono text-[10px] text-[#4EC49F]"
              />
            )}
            <textarea
              value={sdpInput}
              onChange={e => setSdpInput(e.target.value)}
              rows={2}
              placeholder="Paste remote peer SDP JSON here…"
              className="w-full rounded border border-[#223042] bg-[#0A0F16] p-2 font-mono text-[10px] text-[#ECF1F7]"
            />
          </div>

          {nodes.length >= 2 && (
            <form onSubmit={handleLink} className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
                <Link2 className="h-4 w-4 text-[#DFC07A]" />
                Record Topology Link
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select value={fromNode} onChange={e => setFromNode(e.target.value)} className="rounded border border-[#223042] bg-[#0A0F16] px-2 py-1.5 text-xs text-[#ECF1F7]">
                  <option value="">From node…</option>
                  {nodes.map(n => <option key={n.nodeId} value={n.nodeId}>{n.nodeId}</option>)}
                </select>
                <select value={toNode} onChange={e => setToNode(e.target.value)} className="rounded border border-[#223042] bg-[#0A0F16] px-2 py-1.5 text-xs text-[#ECF1F7]">
                  <option value="">To node…</option>
                  {nodes.map(n => <option key={n.nodeId} value={n.nodeId}>{n.nodeId}</option>)}
                </select>
              </div>
              <button type="submit" className="w-full rounded-lg border border-[#DFC07A]/50 bg-[#1A2636] py-2 text-xs font-medium text-[#DFC07A]">
                Save Link to NODESMAP
              </button>
            </form>
          )}
        </div>
      </div>

      <section className="rounded-xl border border-[#223042] bg-[#111924] p-6 space-y-4">
        <h2 className="font-display text-base font-semibold text-[#F3F7FC]">Your Registered Nodes ({myNodes.length})</h2>
        {myNodes.length === 0 ? (
          <p className="text-xs text-[#8FA2B7]">Register a node above to earn ONECOIN from verified compute proofs.</p>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {myNodes.map(n => (
              <div key={n.nodeId} className="rounded-xl border border-[#1E2C3D] bg-[#0D141D] p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-mono text-xs text-[#DFC07A]">{n.nodeId}</div>
                    <div className="text-sm font-semibold text-[#ECF1F7]">{n.clusterName}</div>
                    <div className="text-[11px] text-[#7E92A8]">
                      {n.protocol} · {n.regionBucket} · Tier <span className="capitalize text-[#DFC07A]">{n.tier || "standard"}</span> · Rep {n.reputationScore}
                    </div>
                  </div>
                  <span className={`text-xs font-medium ${n.status === "online" ? "text-[#4EC49F]" : "text-[#7E92A8]"}`}>
                    {n.status}
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-2 text-[11px] text-[#A7B7C8] tabular-nums">
                  <div>{n.cpuCores} CPU</div>
                  <div>{n.ramGb}G RAM</div>
                  <div>{n.storageGb}G SSD</div>
                  <div>{n.bandwidthMbps} Mbps</div>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busyNode === n.nodeId || n.status !== "online"}
                    onClick={() => void handleRunProof(n.nodeId)}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#DFC07A] py-2 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296] disabled:opacity-50"
                  >
                    <Zap className="h-3.5 w-3.5" />
                    {busyNode === n.nodeId ? "Verifying…" : "Run Compute Proof"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void setNodeStatus(n.nodeId, n.status === "online" ? "offline" : "online").then(loadStats)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#2B3C52] px-3 py-2 text-xs text-[#ECF1F7]"
                  >
                    <Power className="h-3.5 w-3.5" />
                    {n.status === "online" ? "Pause" : "Resume"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <NodeGroupsAndSharingPanel />

      {contributions.length > 0 && (
        <section className="rounded-xl border border-[#223042] bg-[#111924] p-6 space-y-3">
          <h2 className="font-display text-base font-semibold text-[#F3F7FC]">Verified Compute Contributions</h2>
          <div className="divide-y divide-[#1E2C3D] text-xs">
            {contributions.slice(0, 10).map(c => (
              <div key={c.id} className="flex items-center justify-between py-2.5">
                <span className="font-mono text-[#ECF1F7]">{c.nodeId}</span>
                <span className="font-mono text-[#7E92A8]">{c.workRounds} rounds</span>
                <span className="font-mono text-[#4EC49F]">+{(c.rewardMinor / 1000).toFixed(3)} ONE</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
