import React, { useState } from "react";
import { ArrowRightLeft, RefreshCw, ShieldAlert, ShieldCheck } from "lucide-react";
import { useAwenet } from "../../context/AwenetContext";
import { shortId } from "../../core/crypto";

export function OnebankModule() {
  const {
    identity,
    accountId,
    balance,
    ledgerEntries,
    ledgerIntegrity,
    directory,
    nodes,
    transferOnecoin,
    verifyLedger,
    purchaseResource,
    refreshWallet,
    notify
  } = useAwenet();

  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("1");
  const [memo, setMemo] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [verifying, setVerifying] = useState(false);

  const [selectedNodeId, setSelectedNodeId] = useState("");
  const [resourceType, setResourceType] = useState<"cpu" | "gpu" | "ram" | "storage" | "bandwidth">("cpu");
  const [units, setUnits] = useState("1");

  const peerDirectory = directory.filter(d => d.aweId !== identity?.aweId);
  const providerNodes = nodes.filter(n => n.status === "online" && !n.isMine);

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    const numeric = Number(amount);
    if (!recipient.trim()) return notify("Select or enter a recipient AWE-ID.");
    if (!Number.isFinite(numeric) || numeric <= 0) return notify("Enter a valid positive ONECOIN amount.");
    setSubmitting(true);
    try {
      await transferOnecoin(recipient.trim(), numeric, memo.trim() || "Peer transfer");
      setMemo("");
      setAmount("1");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Transfer failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerify = async () => {
    setVerifying(true);
    try {
      const res = await verifyLedger();
      notify(
        res.valid
          ? `Ledger hash chain verified (${res.checkedEntries} balanced entries).`
          : "Ledger integrity check detected an anomaly."
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : "Verification failed.");
    } finally {
      setVerifying(false);
    }
  };

  const handlePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    const node = selectedNodeId || providerNodes[0]?.nodeId;
    if (!node) return notify("No online provider nodes available.");
    const u = Math.max(1, Math.floor(Number(units) || 1));
    setSubmitting(true);
    try {
      await purchaseResource(node, resourceType, u);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Resource purchase failed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F3F7FC]">ONEBANK &amp; ONECOIN Ledger</h1>
          <p className="mt-1 text-sm text-[#8FA2B7]">
            Atomic double-entry accounting stored in SQLite with SHA-256 hash chaining and overdraft protection.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleVerify()}
          disabled={verifying}
          className="inline-flex items-center gap-2 rounded-lg border border-[#2B3C52] bg-[#111924] px-3.5 py-2 text-xs font-medium text-[#ECF1F7] hover:border-[#DFC07A]/60"
        >
          {ledgerIntegrity.valid ? (
            <ShieldCheck className="h-4 w-4 text-[#4EC49F]" />
          ) : (
            <ShieldAlert className="h-4 w-4 text-rose-400" />
          )}
          <span>{verifying ? "Auditing…" : "Verify Ledger Chain"}</span>
        </button>
      </div>

      <section className="grid gap-4 md:grid-cols-3">
        <div className="rounded-xl border border-[#223042] bg-[#111924] p-5 md:col-span-2">
          <div className="text-xs font-medium text-[#8FA2B7]">Available Balance</div>
          <div className="mt-2 font-display text-4xl font-bold tabular-nums text-[#F3F7FC]">
            {balance.toFixed(3)} <span className="text-lg font-medium text-[#DFC07A]">ONECOIN</span>
          </div>
          <div className="mt-2 font-mono text-xs text-[#7E92A8]">
            Account ID: {accountId || "—"} · Internal precision: 1,000 minor units per ONECOIN
          </div>
        </div>
        <div className="rounded-xl border border-[#223042] bg-[#111924] p-5 flex flex-col justify-between">
          <div>
            <div className="text-xs font-medium text-[#8FA2B7]">Integrity Status</div>
            <div className={`mt-2 font-display text-xl font-semibold ${ledgerIntegrity.valid ? "text-[#4EC49F]" : "text-rose-400"}`}>
              {ledgerIntegrity.valid ? "Chain Verified" : "Mismatch Detected"}
            </div>
          </div>
          <div className="text-xs text-[#8FA2B7] tabular-nums">
            {ledgerIntegrity.checkedEntries} journal entries checked
          </div>
        </div>
      </section>

      <section className="grid gap-6 lg:grid-cols-2">
        <form onSubmit={handleTransfer} className="rounded-xl border border-[#223042] bg-[#111924] p-6 space-y-4">
          <div className="flex items-center gap-2">
            <ArrowRightLeft className="h-4 w-4 text-[#DFC07A]" />
            <h2 className="font-display text-base font-semibold text-[#F3F7FC]">Send ONECOIN</h2>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs text-[#A7B7C8]">Recipient AWE-ID</label>
            <input
              value={recipient}
              onChange={e => setRecipient(e.target.value)}
              placeholder="awe_..."
              className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 font-mono text-xs text-[#ECF1F7] focus:border-[#DFC07A] focus:outline-none"
            />
            {peerDirectory.length > 0 && (
              <select
                value=""
                onChange={e => {
                  if (e.target.value) setRecipient(e.target.value);
                }}
                className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#A7B7C8]"
              >
                <option value="">Or pick a registered identity…</option>
                {peerDirectory.map(p => (
                  <option key={p.aweId} value={p.aweId}>
                    {p.alias} ({shortId(p.aweId, 8, 5)})
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-xs text-[#A7B7C8]">Amount (ONECOIN)</label>
              <input
                type="number"
                step="0.001"
                min="0.001"
                value={amount}
                onChange={e => setAmount(e.target.value)}
                className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 font-mono text-sm tabular-nums text-[#ECF1F7] focus:border-[#DFC07A] focus:outline-none"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs text-[#A7B7C8]">Memo</label>
              <input
                value={memo}
                onChange={e => setMemo(e.target.value)}
                placeholder="Payment reference"
                className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-sm text-[#ECF1F7] focus:border-[#DFC07A] focus:outline-none"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-[#DFC07A] py-2.5 text-xs font-semibold text-[#0B1017] hover:bg-[#ECD294] disabled:opacity-60"
          >
            {submitting ? "Posting Atomic Entry…" : "Submit Double-Entry Transfer"}
          </button>
          <p className="text-[11px] text-[#7E92A8]">
            Earn ONECOIN honestly by registering a node in 2NODE and completing server-verified compute proofs.
          </p>
        </form>

        <form onSubmit={handlePurchase} className="rounded-xl border border-[#223042] bg-[#111924] p-6 space-y-4">
          <h2 className="font-display text-base font-semibold text-[#F3F7FC]">Compute Resource Marketplace</h2>
          {providerNodes.length === 0 ? (
            <p className="rounded-lg border border-dashed border-[#2A3A4F] p-5 text-xs text-[#8FA2B7]">
              No external online provider nodes are registered yet. Prices are set directly by node operators once they
              bring real nodes online.
            </p>
          ) : (
            <>
              <div className="space-y-1.5">
                <label className="text-xs text-[#A7B7C8]">Provider Node</label>
                <select
                  value={selectedNodeId || providerNodes[0]?.nodeId || ""}
                  onChange={e => setSelectedNodeId(e.target.value)}
                  className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
                >
                  {providerNodes.map(n => (
                    <option key={n.nodeId} value={n.nodeId}>
                      {n.nodeId} · {n.clusterName} ({n.cpuCores} CPU, {n.ramGb} GB RAM)
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={resourceType}
                  onChange={e => setResourceType(e.target.value as typeof resourceType)}
                  className="rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
                >
                  <option value="cpu">CPU Units</option>
                  <option value="gpu">GPU Units</option>
                  <option value="ram">RAM GB</option>
                  <option value="storage">Storage GB</option>
                  <option value="bandwidth">Bandwidth Mbps</option>
                </select>
                <input
                  type="number"
                  min="1"
                  value={units}
                  onChange={e => setUnits(e.target.value)}
                  className="rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 font-mono text-sm tabular-nums text-[#ECF1F7]"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-lg border border-[#DFC07A]/60 bg-[#1A2636] py-2.5 text-xs font-semibold text-[#DFC07A] hover:bg-[#223146]"
              >
                Purchase Resource Allocation
              </button>
            </>
          )}
        </form>
      </section>

      <section className="rounded-xl border border-[#223042] bg-[#111924] p-6">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="font-display text-base font-semibold text-[#F3F7FC]">Double-Entry Journal History</h2>
          <button
            type="button"
            onClick={() => void refreshWallet()}
            className="inline-flex items-center gap-1.5 text-xs text-[#8FA2B7] hover:text-[#ECF1F7]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>

        {ledgerEntries.length === 0 ? (
          <p className="text-xs text-[#8FA2B7] py-6 text-center">No journal entries affecting this account yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#1E2C3D] text-[#7E92A8]">
                <tr>
                  <th className="py-2 pr-4 font-medium">#</th>
                  <th className="py-2 pr-4 font-medium">Type</th>
                  <th className="py-2 pr-4 font-medium">Memo</th>
                  <th className="py-2 pr-4 font-medium">Legs</th>
                  <th className="py-2 text-right font-medium">Hash</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2C3D]">
                {ledgerEntries.map(entry => (
                  <tr key={entry.id}>
                    <td className="py-3 pr-4 font-mono text-[#7E92A8]">{entry.entryIndex}</td>
                    <td className="py-3 pr-4 text-[#ECF1F7]">{entry.entryType}</td>
                    <td className="py-3 pr-4 text-[#A7B7C8]">{entry.memo}</td>
                    <td className="py-3 pr-4 font-mono tabular-nums space-y-0.5">
                      {entry.lines.map((line, idx) => (
                        <div key={idx} className={line.direction === "credit" ? "text-[#4EC49F]" : "text-[#E5A996]"}>
                          {line.direction === "credit" ? "+" : "-"}
                          {(line.amountMinor / 1000).toFixed(3)} ({shortId(line.accountId, 8, 4)})
                        </div>
                      ))}
                    </td>
                    <td className="py-3 text-right font-mono text-[#7E92A8]">{shortId(entry.entryHash, 6, 4)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
