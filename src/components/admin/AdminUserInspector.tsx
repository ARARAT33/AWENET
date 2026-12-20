import React, { useMemo, useState } from "react";
import { Eye, KeyRound, Lock, Search, ShieldAlert, Smartphone, Trash2, UserCheck, UserX, X } from "lucide-react";
import { apiRequest } from "../../core/api";
import { shortId } from "../../core/crypto";
import type { CommandCenterUser, UserInspectPayload } from "./AdminTypes";

interface AdminUserInspectorProps {
  users: CommandCenterUser[];
  onModerateUser: (aweId: string, status: "active" | "suspended") => Promise<void>;
  onRefresh: () => Promise<void>;
  notify: (msg: string) => void;
}

export function AdminUserInspector({ users, onModerateUser, onRefresh, notify }: AdminUserInspectorProps) {
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "suspended">("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inspectData, setInspectData] = useState<UserInspectPayload | null>(null);
  const [loadingInspect, setLoadingInspect] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return users.filter(u => {
      if (statusFilter !== "all" && u.status !== statusFilter) return false;
      if (!q) return true;
      return (
        u.alias.toLowerCase().includes(q) ||
        u.uid.toLowerCase().includes(q) ||
        u.aweId.toLowerCase().includes(q) ||
        u.fingerprint.toLowerCase().includes(q)
      );
    });
  }, [query, statusFilter, users]);

  const openInspect = async (aweId: string) => {
    setSelectedId(aweId);
    setLoadingInspect(true);
    try {
      const data = await apiRequest<UserInspectPayload>("GET", `/api/admin/users/${encodeURIComponent(aweId)}/inspect`);
      setInspectData(data);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to inspect identity.");
      setSelectedId(null);
    } finally {
      setLoadingInspect(false);
    }
  };

  const handleRevokeSessions = async (aweId: string) => {
    setActionBusy(true);
    try {
      const res = await apiRequest<{ revokedCount: number }>(
        "POST",
        `/api/admin/users/${encodeURIComponent(aweId)}/revoke-sessions`,
        {}
      );
      notify(`Revoked ${res.revokedCount} active session(s).`);
      await Promise.all([onRefresh(), openInspect(aweId)]);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to revoke sessions.");
    } finally {
      setActionBusy(false);
    }
  };

  const handleRevokeDevice = async (aweId: string, deviceId: string) => {
    setActionBusy(true);
    try {
      await apiRequest("DELETE", `/api/admin/users/${encodeURIComponent(aweId)}/devices/${encodeURIComponent(deviceId)}`);
      notify("Device & linked sessions revoked.");
      await Promise.all([onRefresh(), openInspect(aweId)]);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to revoke device.");
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      <section className={`rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-4 ${selectedId ? "lg:col-span-7" : "lg:col-span-12"}`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#F3F7FC]">
              Registered Identities ({filtered.length} / {users.length})
            </h2>
            <p className="text-[11px] text-[#7E92A8]">
              Unique aliases, UIDs, devices, and read-only ONECOIN balances. Founder can never confiscate funds.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#7E92A8]" />
              <input
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Search alias, UID, AWE-ID…"
                className="w-52 rounded-lg border border-[#223042] bg-[#0A0F16] pl-8 pr-3 py-1.5 text-xs text-[#ECF1F7] focus:border-[#DFC07A] focus:outline-none"
              />
            </div>
            <select
              aria-label="Filter identities by status"
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value as "all" | "active" | "suspended")}
              className="rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-1.5 text-xs text-[#ECF1F7]"
            >
              <option value="all">All Status</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#1E2C3D] text-[11px] uppercase tracking-wider text-[#7E92A8]">
                <th className="py-2 pr-3 font-medium">Identity</th>
                <th className="py-2 px-2 font-medium">UID</th>
                <th className="py-2 px-2 font-medium">Security</th>
                <th className="py-2 px-2 font-medium text-right">Balance</th>
                <th className="py-2 px-2 font-medium text-right">Assets</th>
                <th className="py-2 pl-2 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2C3D]">
              {filtered.map(u => (
                <tr
                  key={u.aweId}
                  className={`transition-colors ${selectedId === u.aweId ? "bg-[#182433]" : "hover:bg-[#0D141D]"}`}
                >
                  <td className="py-2.5 pr-3">
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium text-[#ECF1F7]">{u.alias}</span>
                      {u.role === "founder" && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold uppercase text-[#DFC07A]">
                          <Lock className="h-2.5 w-2.5" />
                          Founder
                        </span>
                      )}
                      {u.status === "suspended" && (
                        <span className="text-[10px] font-semibold uppercase text-rose-400">Suspended</span>
                      )}
                    </div>
                    <div className="font-mono text-[10.5px] text-[#7E92A8]">{shortId(u.aweId, 10, 6)}</div>
                  </td>
                  <td className="py-2.5 px-2 font-mono text-[11px] text-[#9EB0C3]">{u.uid || "—"}</td>
                  <td className="py-2.5 px-2 text-[11px] text-[#8FA2B7]">
                    <span className="tabular-nums">{u.activeSessions} sess</span> ·{" "}
                    <span className="tabular-nums">{u.deviceCount} dev</span>
                    <div className="text-[10px] text-[#7E92A8]">
                      {u.hasPasscode ? "Passcode ✓" : "Keyfile"} · {u.netsklIssuedAt ? ".netskl ✓" : "Pending"}
                    </div>
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#DFC07A]">
                    {u.balance.toFixed(2)} ONE
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono text-[11px] tabular-nums text-[#9EB0C3]">
                    {u.nodeCount}N · {u.siteCount}S · {u.appCount}A
                  </td>
                  <td className="py-2.5 pl-2 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void openInspect(u.aweId)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#2B3C52] bg-[#0D141D] px-2.5 py-1 text-[11px] text-[#ECF1F7] hover:border-[#DFC07A]"
                      >
                        <Eye className="h-3 w-3" />
                        Inspect
                      </button>
                      {u.role !== "founder" && (
                        <button
                          type="button"
                          onClick={async () => {
                            await onModerateUser(u.aweId, u.status === "active" ? "suspended" : "active");
                            await onRefresh();
                          }}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] ${
                            u.status === "active"
                              ? "border-rose-500/40 text-rose-300 hover:bg-rose-500/10"
                              : "border-[#4EC49F]/40 text-[#4EC49F] hover:bg-[#4EC49F]/10"
                          }`}
                        >
                          {u.status === "active" ? <UserX className="h-3 w-3" /> : <UserCheck className="h-3 w-3" />}
                          {u.status === "active" ? "Suspend" : "Restore"}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-xs text-[#7E92A8]">
                    No identities match your filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {selectedId && (
        <aside className="rounded-xl border border-[#2B3C52] bg-[#111924] p-5 space-y-4 lg:col-span-5">
          <div className="flex items-start justify-between gap-2 border-b border-[#1E2C3D] pb-3">
            <div>
              <h3 className="font-display text-sm font-semibold text-[#F3F7FC]">
                {inspectData?.identity.alias || "Loading identity…"}
              </h3>
              <p className="font-mono text-[10.5px] text-[#7E92A8] break-all">{selectedId}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedId(null);
                setInspectData(null);
              }}
              aria-label="Close inspector"
              className="rounded-lg p-1 text-[#8FA2B7] hover:bg-[#192434] hover:text-[#ECF1F7]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {loadingInspect || !inspectData ? (
            <p className="py-6 text-center text-xs text-[#7E92A8]">Loading user telemetry…</p>
          ) : (
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-lg border border-[#1E2C3D] bg-[#0D141D] p-2.5">
                  <div className="text-[10.5px] text-[#7E92A8]">Read-Only Balance</div>
                  <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-[#DFC07A]">
                    {inspectData.identity.balance.toFixed(3)} ONE
                  </div>
                </div>
                <div className="rounded-lg border border-[#1E2C3D] bg-[#0D141D] p-2.5">
                  <div className="text-[10.5px] text-[#7E92A8]">UID / Algorithm</div>
                  <div className="mt-0.5 font-mono text-[#ECF1F7] truncate">
                    @{inspectData.identity.uid || "—"} · {inspectData.identity.algorithm}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleRevokeSessions(inspectData.identity.aweId)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-[#0D141D] px-3 py-1.5 text-[11px] font-medium text-amber-300 hover:bg-amber-500/10 disabled:opacity-50"
                >
                  <ShieldAlert className="h-3.5 w-3.5" />
                  Force Revoke Sessions
                </button>
                {inspectData.identity.role !== "founder" && (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={async () => {
                      await onModerateUser(
                        inspectData.identity.aweId,
                        inspectData.identity.status === "active" ? "suspended" : "active"
                      );
                      await Promise.all([onRefresh(), openInspect(inspectData.identity.aweId)]);
                    }}
                    className={`rounded-lg border px-3 py-1.5 text-[11px] font-medium ${
                      inspectData.identity.status === "active"
                        ? "border-rose-500/40 text-rose-300"
                        : "border-[#4EC49F]/40 text-[#4EC49F]"
                    }`}
                  >
                    {inspectData.identity.status === "active" ? "Suspend Account" : "Restore Account"}
                  </button>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5 font-semibold text-[#F3F7FC]">
                  <Smartphone className="h-3.5 w-3.5 text-[#DFC07A]" />
                  Devices ({inspectData.devices.length})
                </div>
                <div className="divide-y divide-[#1E2C3D] rounded-lg border border-[#1E2C3D] bg-[#0D141D] max-h-36 overflow-y-auto">
                  {inspectData.devices.map(d => (
                    <div key={d.id} className="flex items-center justify-between gap-2 px-3 py-2">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-[#ECF1F7]">
                          {d.label} <span className="text-[#7E92A8]">({d.platform})</span>
                        </div>
                        <div className="text-[10px] text-[#7E92A8]">
                          {d.revokedAt ? "Revoked" : `Seen ${new Date(d.lastSeenAt).toLocaleDateString()}`}
                        </div>
                      </div>
                      {!d.revokedAt && (
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => void handleRevokeDevice(inspectData.identity.aweId, d.id)}
                          aria-label={`Revoke device ${d.label}`}
                          className="text-[#8FA2B7] hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                  {inspectData.devices.length === 0 && (
                    <p className="px-3 py-2 text-[11px] text-[#7E92A8]">No registered devices.</p>
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5 font-semibold text-[#F3F7FC]">
                  <KeyRound className="h-3.5 w-3.5 text-[#4EC49F]" />
                  Sessions ({inspectData.sessions.filter(s => s.active).length} active) · {inspectData.nodes.length} Nodes ·{" "}
                  {inspectData.sites.length} Sites
                </div>
                <div className="rounded-lg border border-[#1E2C3D] bg-[#0D141D] p-2.5 space-y-1 text-[11px] text-[#8FA2B7] max-h-32 overflow-y-auto">
                  {inspectData.sessions.slice(0, 6).map(s => (
                    <div key={s.idPrefix + s.createdAt} className="flex justify-between font-mono">
                      <span>{s.idPrefix}…</span>
                      <span className={s.active ? "text-[#4EC49F]" : "text-[#7E92A8]"}>
                        {s.active ? "Active" : s.revokedAt ? "Revoked" : "Expired"}
                      </span>
                    </div>
                  ))}
                  {inspectData.sessions.length === 0 && <span>No sessions logged.</span>}
                </div>
              </div>
            </div>
          )}
        </aside>
      )}
    </div>
  );
}
