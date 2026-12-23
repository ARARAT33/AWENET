import React, { useCallback, useEffect, useState } from "react";
import {
  Ban,
  Check,
  Copy,
  Database,
  Link2,
  Phone,
  RefreshCw,
  Shield,
  Users,
  VolumeX,
  X
} from "lucide-react";
import { apiRequest } from "../../core/api";
import { shortId } from "../../core/crypto";

export interface ChannelMeta {
  channelId: string;
  visibility: "public" | "private";
  channelType: "dm" | "group" | "channel" | "community";
  topic: string;
  rulesText?: string;
  readOnly?: boolean;
  bannedWords?: string[];
  allowBots?: boolean;
  welcomeMessage?: string;
  inviteCode: string | null;
  slowModeSec: number;
  archived: boolean;
  myRole: string;
  pinnedMessage: { id: string; body: string; senderAlias: string; createdAt: number } | null;
}

interface MemberItem {
  aweId: string;
  alias: string;
  uid: string;
  role: string;
  muted: boolean;
  online: boolean;
}

interface ReplicationInfo {
  channelId: string;
  messageCount: number;
  digestSha256: string;
  replicationMode: string;
  honestNotice: string;
  replicas: Array<{
    nodeId: string;
    clusterName: string;
    region: string;
    role: string;
    status: string;
    nodeStatus: string;
    digestSha256: string;
    inSync: boolean;
  }>;
}

interface CallHistoryItem {
  id: string;
  joinCode: string;
  joinUrl: string;
  callType: string;
  starterAlias: string;
  status: string;
  startedAt: number;
  participants: Array<{ aweId: string; alias: string }>;
}

interface MessengerInfoDrawerProps {
  channelId: string;
  channelName: string;
  myAweId: string;
  meta: ChannelMeta | null;
  onRefreshMeta: () => void;
  onClose: () => void;
  onJoinCall: (call: CallHistoryItem) => void;
  notify: (msg: string) => void;
}

export function MessengerInfoDrawer({
  channelId,
  channelName,
  myAweId,
  meta,
  onRefreshMeta,
  onClose,
  onJoinCall,
  notify
}: MessengerInfoDrawerProps) {
  const [members, setMembers] = useState<MemberItem[]>([]);
  const [replication, setReplication] = useState<ReplicationInfo | null>(null);
  const [calls, setCalls] = useState<CallHistoryItem[]>([]);
  const [topicDraft, setTopicDraft] = useState(meta?.topic || "");
  const [visibilityDraft, setVisibilityDraft] = useState<"public" | "private">(meta?.visibility || "public");
  const [typeDraft, setTypeDraft] = useState<"dm" | "group" | "channel" | "community">(meta?.channelType || "group");
  const [slowModeDraft, setSlowModeDraft] = useState(String(meta?.slowModeSec || 0));
  const [rulesDraft, setRulesDraft] = useState(meta?.rulesText || "");
  const [welcomeDraft, setWelcomeDraft] = useState(meta?.welcomeMessage || "");
  const [readOnlyDraft, setReadOnlyDraft] = useState(Boolean(meta?.readOnly));
  const [allowBotsDraft, setAllowBotsDraft] = useState(meta?.allowBots ?? true);
  const [bannedWordsDraft, setBannedWordsDraft] = useState((meta?.bannedWords || []).join(", "));
  const [replicating, setReplicating] = useState(false);

  const canMod = meta ? ["owner", "admin", "moderator"].includes(meta.myRole) : false;

  useEffect(() => {
    setTopicDraft(meta?.topic || "");
    setVisibilityDraft(meta?.visibility || "public");
    setTypeDraft(meta?.channelType || "group");
    setSlowModeDraft(String(meta?.slowModeSec || 0));
    setRulesDraft(meta?.rulesText || "");
    setWelcomeDraft(meta?.welcomeMessage || "");
    setReadOnlyDraft(Boolean(meta?.readOnly));
    setAllowBotsDraft(meta?.allowBots ?? true);
    setBannedWordsDraft((meta?.bannedWords || []).join(", "));
  }, [meta]);

  const loadDrawerData = useCallback(async () => {
    try {
      const [mRes, rRes, cRes] = await Promise.all([
        apiRequest<{ members: MemberItem[] }>("GET", `/api/messenger/channels/${encodeURIComponent(channelId)}/members`),
        apiRequest<ReplicationInfo>("GET", `/api/messenger/channels/${encodeURIComponent(channelId)}/replication`),
        apiRequest<{ calls: CallHistoryItem[] }>("GET", `/api/messenger/channels/${encodeURIComponent(channelId)}/calls`)
      ]);
      setMembers(mRes.members || []);
      setReplication(rRes);
      setCalls(cRes.calls || []);
    } catch {
      // ignore transient load failure
    }
  }, [channelId]);

  useEffect(() => {
    void loadDrawerData();
  }, [loadDrawerData]);

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest("PATCH", `/api/messenger/channels/${encodeURIComponent(channelId)}/settings`, {
        topic: topicDraft.trim(),
        visibility: visibilityDraft,
        channelType: typeDraft,
        slowModeSec: Math.max(0, Math.min(300, Number(slowModeDraft) || 0)),
        rulesText: rulesDraft.trim(),
        welcomeMessage: welcomeDraft.trim(),
        readOnly: readOnlyDraft,
        allowBots: allowBotsDraft,
        bannedWords: bannedWordsDraft
          .split(",")
          .map(w => w.trim().toLowerCase())
          .filter(Boolean)
      });
      notify("Channel settings updated.");
      onRefreshMeta();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not update settings.");
    }
  };

  const generateInvite = async () => {
    try {
      const res = await apiRequest<{ inviteCode: string; inviteUri: string }>(
        "POST",
        `/api/messenger/channels/${encodeURIComponent(channelId)}/invite`,
        {}
      );
      void navigator.clipboard?.writeText(res.inviteUri);
      notify(`Invite copied: ${res.inviteCode}`);
      onRefreshMeta();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not generate invite.");
    }
  };

  const updateMember = async (aweId: string, patch: { role?: string; muted?: boolean }) => {
    try {
      await apiRequest("PATCH", `/api/messenger/channels/${encodeURIComponent(channelId)}/members/${encodeURIComponent(aweId)}`, patch);
      await loadDrawerData();
      notify("Member updated.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Permission denied.");
    }
  };

  const blockUser = async (aweId: string) => {
    try {
      await apiRequest("POST", "/api/messenger/blocks", { aweId, reason: "Blocked from Messenger drawer" });
      notify("User blocked.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not block user.");
    }
  };

  const triggerReplicate = async () => {
    setReplicating(true);
    try {
      const res = await apiRequest<{ replicatedCount: number }>(
        "POST",
        `/api/messenger/channels/${encodeURIComponent(channelId)}/replicate`,
        {}
      );
      notify(`Anchored history SHA-256 across ${res.replicatedCount} node(s).`);
      await loadDrawerData();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Replication requires an online node.");
    } finally {
      setReplicating(false);
    }
  };

  return (
    <aside className="flex w-full shrink-0 flex-col overflow-y-auto border-l border-[#223042] bg-[#0D141D] p-4 space-y-5 lg:w-[300px]">
      <div className="flex items-center justify-between border-b border-[#223042] pb-3">
        <div className="min-w-0">
          <h3 className="truncate font-display text-sm font-semibold text-[#F3F7FC]">{channelName}</h3>
          <p className="text-[11px] capitalize text-[#8FA2B7]">
            {meta?.channelType || "group"} · Role: <span className="text-[#DFC07A]">{meta?.myRole || "member"}</span>
          </p>
        </div>
        <button type="button" onClick={onClose} className="text-[#8FA2B7] hover:text-[#F3F7FC]" aria-label="Close info drawer">
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Invite Link */}
      <section className="space-y-2">
        <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[#7E92A8]">
          <span className="flex items-center gap-1.5">
            <Link2 className="h-3.5 w-3.5 text-[#DFC07A]" /> Invite Link
          </span>
          {canMod && (
            <button type="button" onClick={() => void generateInvite()} className="text-[#DFC07A] hover:underline normal-case">
              Generate
            </button>
          )}
        </div>
        {meta?.inviteCode ? (
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(`awenet://join/${meta.inviteCode}`);
              notify("Invite link copied.");
            }}
            className="flex w-full items-center justify-between gap-2 rounded-lg border border-[#223042] bg-[#111924] px-3 py-2 font-mono text-[11px] text-[#4EC49F]"
          >
            <span className="truncate">awenet://join/{meta.inviteCode}</span>
            <Copy className="h-3.5 w-3.5 shrink-0" />
          </button>
        ) : (
          <p className="text-[11px] text-[#7E92A8]">No invite link generated yet.</p>
        )}
      </section>

      {/* Channel Settings (Moderators+) */}
      {canMod && meta?.channelType !== "dm" && (
        <form onSubmit={saveSettings} className="space-y-2.5 rounded-xl border border-[#223042] bg-[#111924] p-3">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#7E92A8]">
            <Shield className="h-3.5 w-3.5 text-[#DFC07A]" /> Channel Settings
          </div>
          <input
            value={topicDraft}
            onChange={e => setTopicDraft(e.target.value)}
            placeholder="Channel topic"
            className="w-full rounded-lg border border-[#223042] bg-[#0D141D] px-2.5 py-1.5 text-xs text-[#ECF1F7]"
          />
          <div className="grid grid-cols-2 gap-2">
            <select
              value={visibilityDraft}
              onChange={e => setVisibilityDraft(e.target.value as "public" | "private")}
              className="rounded-lg border border-[#223042] bg-[#0D141D] px-2 py-1.5 text-xs text-[#ECF1F7]"
            >
              <option value="public">Public</option>
              <option value="private">Private</option>
            </select>
            <select
              value={typeDraft}
              onChange={e => setTypeDraft(e.target.value as "group" | "channel" | "community")}
              className="rounded-lg border border-[#223042] bg-[#0D141D] px-2 py-1.5 text-xs text-[#ECF1F7]"
            >
              <option value="group">Group</option>
              <option value="channel">Channel</option>
              <option value="community">Community</option>
            </select>
          </div>
          <div className="flex items-center justify-between gap-2">
            <label className="text-[11px] text-[#8FA2B7]">Slow mode (s)</label>
            <input
              type="number"
              min={0}
              max={300}
              value={slowModeDraft}
              onChange={e => setSlowModeDraft(e.target.value)}
              className="w-20 rounded-lg border border-[#223042] bg-[#0D141D] px-2 py-1 text-right font-mono text-xs text-[#ECF1F7]"
            />
          </div>
          <textarea
            rows={2}
            value={rulesDraft}
            onChange={e => setRulesDraft(e.target.value)}
            placeholder="Channel rules..."
            className="w-full rounded-lg border border-[#223042] bg-[#0D141D] px-2.5 py-1.5 text-xs text-[#ECF1F7]"
          />
          <input
            value={welcomeDraft}
            onChange={e => setWelcomeDraft(e.target.value)}
            placeholder="Welcome message..."
            className="w-full rounded-lg border border-[#223042] bg-[#0D141D] px-2.5 py-1.5 text-xs text-[#ECF1F7]"
          />
          <input
            value={bannedWordsDraft}
            onChange={e => setBannedWordsDraft(e.target.value)}
            placeholder="Blocked words (comma-separated)"
            className="w-full rounded-lg border border-[#223042] bg-[#0D141D] px-2.5 py-1.5 text-xs text-[#ECF1F7]"
          />
          <label className="flex items-center gap-2 text-[11px] text-[#ECF1F7]">
            <input type="checkbox" checked={readOnlyDraft} onChange={e => setReadOnlyDraft(e.target.checked)} />
            Read-only announcement mode
          </label>
          <label className="flex items-center gap-2 text-[11px] text-[#ECF1F7]">
            <input type="checkbox" checked={allowBotsDraft} onChange={e => setAllowBotsDraft(e.target.checked)} />
            Allow server-hosted bots
          </label>
          <button type="submit" className="w-full rounded-lg bg-[#DFC07A] py-1.5 text-[11px] font-semibold text-[#0D141D]">
            Save Settings
          </button>
        </form>
      )}

      {/* Node Replication Integrity */}
      <section className="space-y-2 rounded-xl border border-[#223042] bg-[#111924] p-3">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#7E92A8]">
            <Database className="h-3.5 w-3.5 text-[#4EC49F]" /> Node Replication
          </span>
          <button
            type="button"
            disabled={replicating}
            onClick={() => void triggerReplicate()}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4EC49F] hover:underline disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${replicating ? "animate-spin" : ""}`} />
            Replicate
          </button>
        </div>
        {replication && (
          <div className="space-y-1.5 text-[11px]">
            <div className="flex items-center justify-between text-[#8FA2B7]">
              <span>Mode</span>
              <span className="font-mono text-[#ECF1F7]">{replication.replicationMode}</span>
            </div>
            <div className="truncate font-mono text-[10px] text-[#7E92A8]" title={replication.digestSha256}>
              SHA-256: {shortId(replication.digestSha256, 12, 8)}
            </div>
            <p className="text-[10px] leading-snug text-[#7E92A8]">{replication.honestNotice}</p>
            {replication.replicas.map(r => (
              <div key={r.nodeId} className="flex items-center justify-between rounded-lg border border-[#223042] bg-[#0D141D] px-2.5 py-1.5 text-[10px]">
                <span className="truncate font-mono text-[#ECF1F7]">{r.clusterName}</span>
                <span className={r.inSync ? "text-[#4EC49F] inline-flex items-center gap-1" : "text-[#DFC07A]"}>
                  {r.inSync && <Check className="h-3 w-3" />} {r.role}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Call History */}
      <section className="space-y-2">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#7E92A8]">
          <Phone className="h-3.5 w-3.5 text-[#DFC07A]" /> Call History ({calls.length})
        </div>
        {calls.length === 0 ? (
          <p className="text-[11px] text-[#7E92A8]">No calls started in this channel yet.</p>
        ) : (
          <div className="space-y-1.5">
            {calls.slice(0, 6).map(c => (
              <div key={c.id} className="flex items-center justify-between gap-2 rounded-lg border border-[#223042] bg-[#111924] px-2.5 py-2 text-[11px]">
                <div className="min-w-0">
                  <div className="truncate font-medium capitalize text-[#ECF1F7]">
                    {c.callType} · {c.status}
                  </div>
                  <div className="font-mono text-[10px] text-[#7E92A8]">{c.joinCode}</div>
                </div>
                {c.status === "active" && (
                  <button
                    type="button"
                    onClick={() => onJoinCall(c)}
                    className="rounded-md bg-[#4EC49F] px-2.5 py-1 text-[10px] font-semibold text-[#0D141D]"
                  >
                    Join
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Members & Roles */}
      <section className="space-y-2">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#7E92A8]">
          <Users className="h-3.5 w-3.5 text-[#DFC07A]" /> Members ({members.length})
        </div>
        <div className="space-y-1.5">
          {members.map(m => (
            <div key={m.aweId} className="rounded-lg border border-[#223042] bg-[#111924] p-2.5 space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className={`h-2 w-2 rounded-full shrink-0 ${m.online ? "bg-[#4EC49F]" : "bg-[#7E92A8]"}`} />
                  <span className="truncate font-medium text-[#ECF1F7]">{m.alias}</span>
                </div>
                <span className="capitalize font-mono text-[10px] text-[#DFC07A]">{m.role}</span>
              </div>
              {m.aweId !== myAweId && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {canMod && m.role !== "owner" && (
                    <>
                      <select
                        value={m.role}
                        onChange={e => void updateMember(m.aweId, { role: e.target.value })}
                        className="rounded border border-[#223042] bg-[#0D141D] px-1.5 py-0.5 text-[10px] text-[#ECF1F7]"
                      >
                        <option value="member">member</option>
                        <option value="moderator">moderator</option>
                        <option value="admin">admin</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => void updateMember(m.aweId, { muted: !m.muted })}
                        className={`inline-flex items-center gap-1 rounded border border-[#223042] px-1.5 py-0.5 text-[10px] ${
                          m.muted ? "text-[#DFC07A]" : "text-[#8FA2B7]"
                        }`}
                      >
                        <VolumeX className="h-3 w-3" /> {m.muted ? "Unmute" : "Mute"}
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => void blockUser(m.aweId)}
                    className="inline-flex items-center gap-1 rounded border border-[#223042] px-1.5 py-0.5 text-[10px] text-[#8FA2B7] hover:text-rose-400"
                  >
                    <Ban className="h-3 w-3" /> Block
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </section>
    </aside>
  );
}
