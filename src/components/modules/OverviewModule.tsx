import React, { useState } from "react";
import { ArrowRight, RefreshCw } from "lucide-react";
import { useAwenet } from "../../context/AwenetContext";
import { shortId } from "../../core/crypto";
import heroMeshImg from "../../assets/images/awenet_hero_mesh_1797702336195.jpg";

export function OverviewModule() {
  const {
    identity,
    health,
    balance,
    ledgerIntegrity,
    nodes,
    sites,
    apps,
    files,
    auditLogs,
    wsConnected,
    onlineUsers,
    setActiveModule,
    runVerifiedComputeProof,
    refreshAll,
    notify
  } = useAwenet();
  const [busy, setBusy] = useState(false);

  const myNode = nodes.find(n => n.isMine && n.status === "online") ?? nodes.find(n => n.isMine);
  const onlineNodeCount = nodes.filter(n => n.status === "online").length;

  const handleRunProof = async () => {
    if (!myNode) {
      setActiveModule("twonode");
      notify("Register a node in 2NODE before running compute proofs.");
      return;
    }
    setBusy(true);
    try {
      await runVerifiedComputeProof(myNode.nodeId);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Compute proof failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-8">
      <section className="relative overflow-hidden rounded-2xl border border-[#223042] bg-[#111924]">
        <img
          src={heroMeshImg}
          alt="Abstract dark slate network mesh"
          referrerPolicy="no-referrer"
          className="absolute inset-0 h-full w-full object-cover opacity-35"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-[#0A0F16]/95 via-[#0A0F16]/80 to-[#0A0F16]/40" />

        <div className="relative flex flex-col justify-between gap-6 p-7 lg:flex-row lg:items-end lg:p-10">
          <div className="max-w-2xl space-y-3">
            <p className="font-mono text-xs tracking-wide text-[#DFC07A]">
              {health ? `SQLite WAL · ${health.runtime}` : "Connecting to backend…"}
            </p>
            <h1 className="font-display text-3xl font-bold tracking-tight text-[#F3F7FC] sm:text-4xl">
              Real Backend. Verifiable Ledger.
            </h1>
            <p className="text-sm leading-relaxed text-[#A7B7C8]">
              Authenticated as <span className="text-[#ECF1F7]">{identity?.alias}</span> (
              <span className="font-mono text-xs">{identity ? shortId(identity.aweId, 10, 6) : "—"}</span>). All
              balances, nodes, sites, files, messages, and governance records persist directly in the SQLite database
              and sync over authenticated WebSockets.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              disabled={busy}
              onClick={handleRunProof}
              className="rounded-lg bg-[#DFC07A] px-5 py-2.5 text-sm font-semibold text-[#0B1017] hover:bg-[#ECD294] disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              {busy ? "Verifying Proof…" : myNode ? "Earn ONECOIN Proof" : "Register First Node"}
            </button>
            <button
              type="button"
              onClick={() => setActiveModule("onebank")}
              className="rounded-lg border border-[#32455D] bg-[#0A0F16]/75 px-4 py-2.5 text-sm font-medium text-[#ECF1F7] hover:border-[#DFC07A]/60 transition-colors whitespace-nowrap"
            >
              Open ONEBANK
            </button>
          </div>
        </div>
      </section>

      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-[#223042] bg-[#111924] p-5">
          <div className="text-xs font-medium text-[#8FA2B7]">ONECOIN Balance</div>
          <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-[#F3F7FC]">
            {balance.toFixed(3)}
          </div>
          <div className="mt-1 text-xs text-[#4EC49F]">
            {ledgerIntegrity.valid ? `Ledger OK (${ledgerIntegrity.checkedEntries} entries)` : "Integrity alert"}
          </div>
        </div>

        <div className="rounded-xl border border-[#223042] bg-[#111924] p-5">
          <div className="text-xs font-medium text-[#8FA2B7]">Registered Nodes</div>
          <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-[#F3F7FC]">
            {nodes.length}
          </div>
          <div className="mt-1 text-xs text-[#8FA2B7]">{onlineNodeCount} currently online</div>
        </div>

        <div className="rounded-xl border border-[#223042] bg-[#111924] p-5">
          <div className="text-xs font-medium text-[#8FA2B7]">Ecosystem Records</div>
          <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-[#F3F7FC]">
            {sites.length + apps.length + files.length}
          </div>
          <div className="mt-1 text-xs text-[#8FA2B7]">
            {sites.length} sites · {apps.length} apps · {files.length} files
          </div>
        </div>

        <div className="rounded-xl border border-[#223042] bg-[#111924] p-5">
          <div className="text-xs font-medium text-[#8FA2B7]">Live Socket</div>
          <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-[#F3F7FC]">
            {wsConnected ? onlineUsers.length : 0}
          </div>
          <div className="mt-1 text-xs text-[#8FA2B7]">
            {wsConnected ? "Authenticated WS online" : "Socket disconnected"}
          </div>
        </div>
      </section>

      <section className="grid gap-6 lg:grid-cols-5">
        <div className="rounded-xl border border-[#223042] bg-[#111924] p-6 lg:col-span-3">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-[#F3F7FC]">Recent Database Audit Trail</h2>
            <button
              type="button"
              onClick={() => void refreshAll()}
              className="inline-flex items-center gap-1.5 text-xs text-[#8FA2B7] hover:text-[#ECF1F7]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
          {auditLogs.length === 0 ? (
            <p className="rounded-lg border border-dashed border-[#2A3A4F] p-5 text-sm text-[#8FA2B7]">
              No audit events recorded yet. Register a node, publish a `.awe` site, upload a file, or submit a compute
              proof to populate real server records.
            </p>
          ) : (
            <div className="divide-y divide-[#1E2C3D]">
              {auditLogs.slice(0, 8).map(log => (
                <div key={log.id} className="flex items-start justify-between gap-4 py-3 text-sm">
                  <div className="min-w-0">
                    <div className="font-medium text-[#ECF1F7]">{log.action}</div>
                    <div className="mt-0.5 truncate font-mono text-xs text-[#7E92A8]">
                      {log.targetType}: {log.targetId}
                    </div>
                  </div>
                  <div className="text-right font-mono text-xs text-[#7E92A8] shrink-0">
                    {new Date(log.createdAt).toLocaleTimeString()}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-[#223042] bg-[#111924] p-6 lg:col-span-2 space-y-4">
          <h2 className="font-display text-base font-semibold text-[#F3F7FC]">Quick Workflows</h2>
          <div className="space-y-2">
            {[
              { id: "twonode" as const, title: "Register & Manage 2NODE", desc: "Declare hardware capacity and run verified proofs." },
              { id: "developer" as const, title: "Publish an AWETLD Site", desc: "Write HTML for a .awe domain persisted in SQLite." },
              { id: "messenger" as const, title: "Signed WebSocket Chat", desc: "Exchange signed messages in real time." },
              { id: "governance" as const, title: "Founder Admin & Voting", desc: "Verify server-enforced Founder access and rules." }
            ].map(item => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveModule(item.id)}
                className="flex w-full items-center justify-between gap-3 rounded-lg border border-[#1E2C3D] bg-[#0E1520] p-3.5 text-left hover:border-[#DFC07A]/50 transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[#ECF1F7]">{item.title}</div>
                  <div className="text-xs text-[#8FA2B7]">{item.desc}</div>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-[#7E92A8]" />
              </button>
            ))}
          </div>

          <div className="rounded-lg border border-[#223042] bg-[#0E1520] p-3.5 text-xs text-[#8FA2B7] leading-relaxed">
            <span className="font-medium text-[#ECF1F7]">Web Container Honesty Note:</span> Native Rust libp2p TCP/Noise
            (`src-tauri/`) is preserved for desktop builds, but unavailable inside this Node.js web container (
            {health?.nativeRustP2P || "unavailable"}).
          </div>
        </div>
      </section>
    </div>
  );
}
