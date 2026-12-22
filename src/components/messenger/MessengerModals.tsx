import React, { useCallback, useEffect, useState } from "react";
import { Bookmark, Bot, Compass, Copy, Plus, Search, Trash2, Users, X } from "lucide-react";
import { apiRequest } from "../../core/api";

interface DiscoverChannel {
  id: string;
  name: string;
  channelType: string;
  description: string;
  topic: string;
  inviteCode: string | null;
  memberCount: number;
  messageCount: number;
  replicaCount: number;
  isMember: boolean;
}

interface BookmarkItem {
  messageId: string;
  channelId: string;
  channelName: string;
  senderAlias: string;
  body: string;
  note: string;
  remindAt: number | null;
  createdAt: number;
}

export interface ChatBotItem {
  id: string;
  name: string;
  handle: string;
  description: string;
  tokenPrefix: string;
  webhookUrl: string;
  commands: string[];
  enabled: boolean;
  channelIds: string[];
}

export function DiscoverModal({
  onClose,
  onJoined,
  notify
}: {
  onClose: () => void;
  onJoined: (channelId: string) => void;
  notify: (msg: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [inviteCode, setInviteCode] = useState("");
  const [items, setItems] = useState<DiscoverChannel[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (query.trim()) qs.set("q", query.trim());
      if (typeFilter !== "all") qs.set("type", typeFilter);
      const res = await apiRequest<{ channels: DiscoverChannel[] }>("GET", `/api/messenger/discover?${qs.toString()}`);
      setItems(res.channels || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not load directory.");
    } finally {
      setLoading(false);
    }
  }, [query, typeFilter, notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const joinByCode = async (codeOrId: string) => {
    try {
      const clean = codeOrId.replace(/^awenet:\/\/join\//i, "").trim();
      const res = await apiRequest<{ ok: boolean; channelId: string }>(
        "POST",
        `/api/messenger/join/${encodeURIComponent(clean)}`,
        {}
      );
      notify("Joined channel.");
      onJoined(res.channelId);
      onClose();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not join channel.");
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <div
        className="w-full max-w-xl max-h-[85vh] overflow-y-auto rounded-2xl border border-[#2A3A4F] bg-[#111924] p-5 space-y-4 shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 font-display text-base font-semibold text-[#F3F7FC]">
            <Compass className="h-4 w-4 text-[#DFC07A]" />
            Discover Communities &amp; Channels
          </h2>
          <button type="button" onClick={onClose} className="text-[#8FA2B7] hover:text-[#F3F7FC]">
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          onSubmit={e => {
            e.preventDefault();
            if (inviteCode.trim()) void joinByCode(inviteCode);
          }}
          className="flex flex-wrap gap-2"
        >
          <input
            value={inviteCode}
            onChange={e => setInviteCode(e.target.value)}
            placeholder="Paste invite code or awenet://join/awe-…"
            className="min-w-[180px] flex-1 rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-2 font-mono text-xs text-[#ECF1F7]"
          />
          <button
            type="submit"
            disabled={!inviteCode.trim()}
            className="rounded-lg bg-[#DFC07A] px-3.5 py-2 text-xs font-semibold text-[#0D141D] disabled:opacity-50"
          >
            Join by Code
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex min-w-[160px] flex-1 items-center gap-2 rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-1.5">
            <Search className="h-3.5 w-3.5 text-[#7E92A8]" />
            <input
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Search public groups or channels…"
              className="w-full bg-transparent text-xs text-[#ECF1F7] focus:outline-none"
            />
          </div>
          <select
            value={typeFilter}
            onChange={e => setTypeFilter(e.target.value)}
            className="rounded-lg border border-[#223042] bg-[#0D141D] px-2.5 py-1.5 text-xs text-[#ECF1F7]"
          >
            <option value="all">All Types</option>
            <option value="group">Groups</option>
            <option value="channel">Channels</option>
            <option value="community">Communities</option>
          </select>
        </div>

        <div className="space-y-2">
          {loading ? (
            <p className="py-6 text-center text-xs text-[#7E92A8]">Loading directory…</p>
          ) : items.length === 0 ? (
            <p className="py-6 text-center text-xs text-[#7E92A8]">No public channels match your search.</p>
          ) : (
            items.map(ch => (
              <div key={ch.id} className="flex items-center justify-between gap-3 rounded-xl border border-[#223042] bg-[#0D141D] p-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-xs font-semibold text-[#F3F7FC]">{ch.name}</span>
                    <span className="font-mono text-[10px] uppercase text-[#DFC07A]">{ch.channelType}</span>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-[#8FA2B7]">{ch.topic || ch.description || "Public conversation"}</p>
                  <div className="mt-1 flex items-center gap-3 text-[10px] text-[#7E92A8]">
                    <span className="inline-flex items-center gap-1">
                      <Users className="h-3 w-3" /> {ch.memberCount}
                    </span>
                    <span>{ch.messageCount} msgs</span>
                    {ch.replicaCount > 0 && <span className="text-[#4EC49F]">{ch.replicaCount} replicas</span>}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => (ch.isMember ? (onJoined(ch.id), onClose()) : void joinByCode(ch.id))}
                  className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                    ch.isMember
                      ? "border border-[#2A3A4F] bg-[#182433] text-[#4EC49F]"
                      : "bg-[#DFC07A] text-[#0D141D]"
                  }`}
                >
                  {ch.isMember ? "Open" : "Join"}
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

export function BookmarksModal({
  onClose,
  onOpenChannel,
  notify
}: {
  onClose: () => void;
  onOpenChannel: (channelId: string) => void;
  notify: (msg: string) => void;
}) {
  const [items, setItems] = useState<BookmarkItem[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ bookmarks: BookmarkItem[] }>("GET", "/api/messenger/bookmarks");
      setItems(res.bookmarks || []);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const remove = async (messageId: string) => {
    await apiRequest("DELETE", `/api/messenger/bookmarks/${encodeURIComponent(messageId)}`);
    setItems(prev => prev.filter(x => x.messageId !== messageId));
    notify("Removed bookmark.");
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <div
        className="w-full max-w-lg max-h-[82vh] overflow-y-auto rounded-2xl border border-[#2A3A4F] bg-[#111924] p-5 space-y-4 shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 font-display text-base font-semibold text-[#F3F7FC]">
            <Bookmark className="h-4 w-4 text-[#DFC07A]" />
            Saved Messages &amp; Reminders
          </h2>
          <button type="button" onClick={onClose} className="text-[#8FA2B7] hover:text-[#F3F7FC]">
            <X className="h-4 w-4" />
          </button>
        </div>

        {loading ? (
          <p className="py-6 text-center text-xs text-[#7E92A8]">Loading saved messages…</p>
        ) : items.length === 0 ? (
          <p className="py-6 text-center text-xs text-[#7E92A8]">Click any message and choose Save to bookmark it here.</p>
        ) : (
          <div className="space-y-2">
            {items.map(b => (
              <div key={b.messageId} className="rounded-xl border border-[#223042] bg-[#0D141D] p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onOpenChannel(b.channelId);
                      onClose();
                    }}
                    className="text-left text-[11px] font-semibold text-[#DFC07A] hover:underline"
                  >
                    #{b.channelName} · {b.senderAlias}
                  </button>
                  <button type="button" onClick={() => void remove(b.messageId)} className="text-[#7E92A8] hover:text-rose-400">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                <p className="text-xs text-[#ECF1F7]">{b.body}</p>
                {b.note && <p className="text-[11px] text-[#4EC49F]">Note: {b.note}</p>}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function BotsModal({
  activeChannelId,
  onClose,
  notify
}: {
  activeChannelId: string | null;
  onClose: () => void;
  notify: (msg: string) => void;
}) {
  const [bots, setBots] = useState<ChatBotItem[]>([]);
  const [name, setName] = useState("");
  const [handle, setHandle] = useState("");
  const [description, setDescription] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [newToken, setNewToken] = useState<{ token: string; secret: string; handle: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<{ bots: ChatBotItem[] }>("GET", "/api/messenger/bots");
      setBots(res.bots || []);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ oneTimeBotToken: string; oneTimeWebhookSecret: string; handle: string }>(
        "POST",
        "/api/messenger/bots",
        {
          name: name.trim(),
          handle: handle.trim().toLowerCase(),
          description: description.trim(),
          webhookUrl: webhookUrl.trim()
        }
      );
      setNewToken({ token: res.oneTimeBotToken, secret: res.oneTimeWebhookSecret, handle: res.handle });
      setName("");
      setHandle("");
      setDescription("");
      setWebhookUrl("");
      await load();
      notify(`Bot @${res.handle} created.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not create bot.");
    }
  };

  const installInCurrent = async (botId: string) => {
    if (!activeChannelId) return notify("Open a channel first to install this bot.");
    try {
      await apiRequest("POST", `/api/messenger/bots/${encodeURIComponent(botId)}/channels`, { channelId: activeChannelId });
      await load();
      notify("Bot installed into the active channel.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not install bot.");
    }
  };

  const deleteBot = async (botId: string) => {
    await apiRequest("DELETE", `/api/messenger/bots/${encodeURIComponent(botId)}`);
    await load();
    notify("Bot deleted.");
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <div
        className="w-full max-w-xl max-h-[85vh] overflow-y-auto rounded-2xl border border-[#2A3A4F] bg-[#111924] p-5 space-y-4 shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 font-display text-base font-semibold text-[#F3F7FC]">
            <Bot className="h-4 w-4 text-[#DFC07A]" />
            Messenger Bots &amp; Webhooks
          </h2>
          <button type="button" onClick={onClose} className="text-[#8FA2B7] hover:text-[#F3F7FC]">
            <X className="h-4 w-4" />
          </button>
        </div>

        {newToken && (
          <div className="rounded-xl border border-[#4EC49F]/50 bg-[#0D141D] p-3.5 space-y-2 text-xs">
            <div className="font-semibold text-[#4EC49F]">One-Time Token for @{newToken.handle}</div>
            <p className="text-[11px] text-[#8FA2B7]">Copy this now. Only the SHA-256 hash is stored in SQLite.</p>
            <div className="flex items-center justify-between gap-2 rounded-lg border border-[#223042] bg-[#111924] px-2.5 py-1.5 font-mono text-[11px] text-[#DFC07A]">
              <span className="truncate">{newToken.token}</span>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(newToken.token);
                  notify("Bot token copied.");
                }}
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="text-[10px] text-[#7E92A8] font-mono">
              POST /api/bots/messages · Header: X-AWENET-BOT-TOKEN
            </div>
          </div>
        )}

        <form onSubmit={handleCreate} className="space-y-2.5 rounded-xl border border-[#223042] bg-[#0D141D] p-3.5">
          <div className="grid gap-2 sm:grid-cols-2">
            <input
              required
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="Bot display name"
              className="rounded-lg border border-[#223042] bg-[#111924] px-3 py-2 text-xs text-[#ECF1F7]"
            />
            <input
              required
              value={handle}
              onChange={e => setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""))}
              placeholder="handle (e.g. deploy_bot)"
              className="rounded-lg border border-[#223042] bg-[#111924] px-3 py-2 font-mono text-xs text-[#ECF1F7]"
            />
          </div>
          <input
            value={description}
            onChange={e => setDescription(e.target.value)}
            placeholder="Description (optional)"
            className="w-full rounded-lg border border-[#223042] bg-[#111924] px-3 py-2 text-xs text-[#ECF1F7]"
          />
          <input
            value={webhookUrl}
            onChange={e => setWebhookUrl(e.target.value)}
            placeholder="HTTPS webhook URL (optional, private IPs blocked)"
            className="w-full rounded-lg border border-[#223042] bg-[#111924] px-3 py-2 font-mono text-xs text-[#ECF1F7]"
          />
          <button
            type="submit"
            className="w-full rounded-lg bg-[#DFC07A] py-2 text-xs font-semibold text-[#0D141D]"
          >
            Create Bot &amp; Issue Token
          </button>
        </form>

        <div className="space-y-2">
          {bots.map(b => {
            const installedHere = activeChannelId ? b.channelIds.includes(activeChannelId) : false;
            return (
              <div key={b.id} className="flex items-center justify-between gap-2 rounded-xl border border-[#223042] bg-[#0D141D] p-3">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#F3F7FC]">
                    {b.name} <span className="font-mono text-[#DFC07A]">@{b.handle}</span>
                  </div>
                  <div className="mt-0.5 font-mono text-[10px] text-[#7E92A8]">
                    Prefix: {b.tokenPrefix}… · {b.channelIds.length} channel(s)
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {activeChannelId && (
                    <button
                      type="button"
                      disabled={installedHere}
                      onClick={() => void installInCurrent(b.id)}
                      className="rounded-lg border border-[#2A3A4F] bg-[#182433] px-2.5 py-1 text-[11px] font-medium text-[#4EC49F] disabled:opacity-60"
                    >
                      {installedHere ? "Installed" : "Install Here"}
                    </button>
                  )}
                  <button type="button" onClick={() => void deleteBot(b.id)} className="text-[#7E92A8] hover:text-rose-400">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
          {bots.length === 0 && <p className="text-center text-xs text-[#7E92A8]">No bots created yet.</p>}
        </div>
      </div>
    </div>
  );
}

export function NewPollModal({
  channelId,
  onClose,
  onCreated,
  notify
}: {
  channelId: string;
  onClose: () => void;
  onCreated: () => void;
  notify: (msg: string) => void;
}) {
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState<string[]>(["", ""]);
  const [multiSelect, setMultiSelect] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = options.map(o => o.trim()).filter(Boolean);
    if (cleaned.length < 2) return notify("Provide at least 2 options.");
    try {
      await apiRequest("POST", `/api/messenger/channels/${encodeURIComponent(channelId)}/polls`, {
        question: question.trim(),
        options: cleaned,
        multiSelect
      });
      notify("Poll published.");
      onCreated();
      onClose();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not create poll.");
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <form
        onSubmit={submit}
        onClick={e => e.stopPropagation()}
        className="w-full max-w-sm rounded-2xl border border-[#2A3A4F] bg-[#111924] p-5 space-y-3.5 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-semibold text-[#F3F7FC]">Create Poll</h2>
          <button type="button" onClick={onClose} className="text-[#8FA2B7] hover:text-[#F3F7FC]">
            <X className="h-4 w-4" />
          </button>
        </div>
        <input
          required
          value={question}
          onChange={e => setQuestion(e.target.value)}
          placeholder="Ask a question…"
          className="w-full rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-2 text-xs text-[#ECF1F7]"
        />
        <div className="space-y-2">
          {options.map((opt, idx) => (
            <div key={idx} className="flex gap-2">
              <input
                required={idx < 2}
                value={opt}
                onChange={e => setOptions(prev => prev.map((x, i) => (i === idx ? e.target.value : x)))}
                placeholder={`Option ${idx + 1}`}
                className="flex-1 rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-1.5 text-xs text-[#ECF1F7]"
              />
              {options.length > 2 && (
                <button
                  type="button"
                  onClick={() => setOptions(prev => prev.filter((_, i) => i !== idx))}
                  className="text-[#7E92A8] hover:text-rose-400"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
        {options.length < 8 && (
          <button
            type="button"
            onClick={() => setOptions(prev => [...prev, ""])}
            className="inline-flex items-center gap-1 text-[11px] text-[#DFC07A] hover:underline"
          >
            <Plus className="h-3 w-3" /> Add option
          </button>
        )}
        <label className="flex items-center gap-2 text-xs text-[#8FA2B7]">
          <input type="checkbox" checked={multiSelect} onChange={e => setMultiSelect(e.target.checked)} />
          Allow multiple selections
        </label>
        <button type="submit" className="w-full rounded-lg bg-[#DFC07A] py-2 text-xs font-semibold text-[#0D141D]">
          Publish Poll
        </button>
      </form>
    </div>
  );
}
