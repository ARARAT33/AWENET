import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowLeft,
  BarChart3,
  Bookmark,
  Bot,
  Check,
  CheckCheck,
  Code,
  Compass,
  Download,
  File as FileIcon,
  Info,
  Mic,
  Monitor,
  Paperclip,
  Pencil,
  Phone,
  Pin,
  PinOff,
  Plus,
  Reply,
  Search,
  Send,
  Share2,
  ShieldCheck,
  Smile,
  Square,
  Trash2,
  UserPlus,
  Users,
  Video,
  X
} from "lucide-react";
import { useAwenet, type ServerChannel, type ServerMessage } from "../../context/AwenetContext";
import { apiRequest, getSessionToken } from "../../core/api";
import { shortId } from "../../core/crypto";
import { MessengerCallOverlay, type ActiveCallSession } from "../messenger/MessengerCallOverlay";
import { MessengerInfoDrawer, type ChannelMeta } from "../messenger/MessengerInfoDrawer";
import { BookmarksModal, BotsModal, DiscoverModal, NewPollModal } from "../messenger/MessengerModals";
import { MessengerManagerPanel, type ManagerSubTab } from "../messenger/MessengerManagerPanel";

const QUICK_EMOJIS = ["👍", "❤️", "🔥", "😂", "👏", "🎉", "🙏", "👀"];
const PICKER_EMOJIS = ["👍", "❤️", "🔥", "😂", "😍", "👏", "🎉", "🙏", "👀", "🤝", "🚀", "✨", "💡", "✅", "🤔", "😎"];
const AVATAR_GRADIENTS = [
  "from-[#2B6CB0] to-[#1E40AF]",
  "from-[#0F766E] to-[#115E59]",
  "from-[#7C3AED] to-[#4C1D95]",
  "from-[#B45309] to-[#78350F]",
  "from-[#BE185D] to-[#831843]",
  "from-[#2563EB] to-[#0E7490]"
];

interface PollItem {
  id: string;
  channelId: string;
  question: string;
  options: string[];
  counts: number[];
  totalVotes: number;
  myVotes: number[];
  multiSelect: boolean;
  closed: boolean;
}

function hashIndex(seed: string, len: number): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return h % len;
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatChatDate(ts: number): string {
  const d = new Date(ts);
  const today = new Date();
  const yest = new Date();
  yest.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yest.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

function renderMessageText(body: string) {
  if (body.includes("```")) {
    const parts = body.split("```");
    return parts.map((part, idx) =>
      idx % 2 === 1 ? (
        <pre key={idx} className="my-1.5 overflow-x-auto rounded-lg border border-[#223042] bg-[#0D141D] p-2.5 font-mono text-[11px] text-[#ECF1F7]">
          <code>{part.trim()}</code>
        </pre>
      ) : (
        <span key={idx}>{part}</span>
      )
    );
  }
  const tokens = body.split(/(@[a-zA-Z0-9_]+)/g);
  return tokens.map((tok, i) =>
    tok.startsWith("@") && tok.length > 1 ? (
      <span key={i} className="font-semibold text-[#DFC07A]">
        {tok}
      </span>
    ) : (
      <React.Fragment key={i}>{tok}</React.Fragment>
    )
  );
}

function VoiceNotePlayer({ fileId, name }: { fileId: string; name: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const loadAudio = async () => {
    if (src || loading) return;
    setLoading(true);
    try {
      const token = getSessionToken();
      const res = await fetch(`/api/files/${encodeURIComponent(fileId)}/download`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!res.ok) return;
      const blob = await res.blob();
      setSrc(URL.createObjectURL(blob));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    return () => {
      if (src) URL.revokeObjectURL(src);
    };
  }, [src]);

  if (!src) {
    return (
      <button
        type="button"
        onClick={() => void loadAudio()}
        className="mt-1.5 inline-flex items-center gap-2 rounded-full border border-[#2A3A4F] bg-[#0D141D] px-3.5 py-1.5 text-xs font-medium text-[#DFC07A]"
      >
        <Mic className="h-3.5 w-3.5" />
        <span>{loading ? "Loading audio…" : `Play voice note (${name.replace(/^voice-note-/, "").replace(/\.[^.]+$/, "")})`}</span>
      </button>
    );
  }
  return <audio controls src={src} className="mt-2 h-9 w-60 max-w-full rounded-lg" />;
}

export function MessengerModule() {
  const {
    identity,
    channels,
    activeMessages,
    typingUsers,
    loadMessages,
    createChannel,
    sendMessage,
    editMessage,
    deleteMessage,
    toggleReaction,
    togglePinChannel,
    markChannelRead,
    sendTyping,
    sendWsFrame,
    uploadFiles,
    uploadVoiceNote,
    onlineUsers,
    wsConnected,
    networkOffline,
    pendingSyncCount,
    syncOfflineQueue,
    messengerSyncNonce,
    directory,
    downloadFile,
    notify
  } = useAwenet();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filterTab, setFilterTab] = useState<"all" | "group" | "dm">("all");
  const [chatSearch, setChatSearch] = useState("");
  const [msgSearchOpen, setMsgSearchOpen] = useState(false);
  const [msgSearch, setMsgSearch] = useState("");

  const [draft, setDraft] = useState("");
  const [replyTo, setReplyTo] = useState<ServerMessage | null>(null);
  const [editingMsg, setEditingMsg] = useState<ServerMessage | null>(null);
  const [activeMenuMsgId, setActiveMenuMsgId] = useState<string | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [sending, setSending] = useState(false);

  const [newModal, setNewModal] = useState<"none" | "group" | "channel" | "dm">("none");
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [dmPeer, setDmPeer] = useState("");
  const [dmUidInput, setDmUidInput] = useState("");

  // v11 Messenger Extensions
  const [infoOpen, setInfoOpen] = useState(false);
  const [discoverOpen, setDiscoverOpen] = useState(false);
  const [bookmarksOpen, setBookmarksOpen] = useState(false);
  const [botsOpen, setBotsOpen] = useState(false);
  const [viewMode, setViewMode] = useState<"chats" | "bots" | "manager">("chats");
  const [managerInitialTab, setManagerInitialTab] = useState<ManagerSubTab>("channels");
  const [channelBots, setChannelBots] = useState<
    Array<{ id: string; name: string; handle: string; commands: string[]; activeNodeId: string; status: string; enabled: boolean }>
  >([]);
  const [pollOpen, setPollOpen] = useState(false);
  const [channelMeta, setChannelMeta] = useState<ChannelMeta | null>(null);
  const [polls, setPolls] = useState<PollItem[]>([]);
  const [activeCall, setActiveCall] = useState<ActiveCallSession | null>(null);
  const [incomingCall, setIncomingCall] = useState<{
    callId: string;
    channelId: string;
    callType: "audio" | "video" | "room" | "screen";
    fromAweId: string;
    alias: string;
    sdp?: RTCSessionDescriptionInit;
  } | null>(null);

  const [recording, setRecording] = useState(false);
  const [recordSec, setRecordSec] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const recordStartRef = useRef<number>(0);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const typingTimerRef = useRef<number | null>(null);

  const loadChannelExtras = useCallback(async (id: string) => {
    try {
      const [metaRes, pollRes, botRes] = await Promise.all([
        apiRequest<ChannelMeta>("GET", `/api/messenger/channels/${encodeURIComponent(id)}/meta`),
        apiRequest<{ polls: PollItem[] }>("GET", `/api/messenger/channels/${encodeURIComponent(id)}/polls`),
        apiRequest<{
          bots: Array<{ id: string; name: string; handle: string; commands: string[]; activeNodeId: string; status: string; enabled: boolean }>;
        }>("GET", `/api/messenger/channels/${encodeURIComponent(id)}/bots`)
      ]);
      setChannelMeta(metaRes);
      setPolls(pollRes.polls || []);
      setChannelBots((botRes.bots || []).filter(b => b.enabled && b.status === "running"));
    } catch {
      setChannelMeta(null);
      setPolls([]);
      setChannelBots([]);
    }
  }, []);

  useEffect(() => {
    if (selectedId && messengerSyncNonce > 0) {
      void loadChannelExtras(selectedId);
    }
  }, [messengerSyncNonce, selectedId, loadChannelExtras]);

  // Desktop auto-select first channel
  useEffect(() => {
    if (!selectedId && channels.length > 0 && window.innerWidth >= 1024) {
      const first = channels[0].id;
      setSelectedId(first);
      void loadMessages(first);
      void markChannelRead(first);
      void loadChannelExtras(first);
    }
  }, [channels, selectedId, loadMessages, markChannelRead, loadChannelExtras]);

  // Listen to real-time WS events (polls, pins, bots, WebRTC incoming calls)
  useEffect(() => {
    const onReloadChannel = (ev: Event) => {
      const chId = (ev as CustomEvent<string>).detail;
      if (chId && chId === selectedId) {
        void loadMessages(chId);
      }
    };
    const onWs = (ev: Event) => {
      const packet = (ev as CustomEvent<{ event: string; data: Record<string, unknown> }>).detail;
      if (!packet) return;
      if (packet.event === "messenger:poll" && packet.data.channelId === selectedId && packet.data.poll) {
        const updated = packet.data.poll as PollItem;
        setPolls(prev => (prev.some(p => p.id === updated.id) ? prev.map(p => (p.id === updated.id ? updated : p)) : [updated, ...prev]));
      } else if (packet.event === "messenger:pinned" && selectedId && packet.data.channelId === selectedId) {
        void loadChannelExtras(selectedId);
      } else if (packet.event === "webrtc:offer" && packet.data.callId && !activeCall) {
        setIncomingCall({
          callId: String(packet.data.callId),
          channelId: String(packet.data.channelId || ""),
          callType: (String(packet.data.callType || "audio") as "audio" | "video" | "room" | "screen"),
          fromAweId: String(packet.data.fromAweId || ""),
          alias: String(packet.data.alias || "Peer"),
          sdp: packet.data.sdp as RTCSessionDescriptionInit | undefined
        });
      }
    };
    window.addEventListener("awenet:reload-channel", onReloadChannel);
    window.addEventListener("awenet:ws", onWs);
    return () => {
      window.removeEventListener("awenet:reload-channel", onReloadChannel);
      window.removeEventListener("awenet:ws", onWs);
    };
  }, [selectedId, activeCall, loadMessages, loadChannelExtras]);

  useEffect(() => {
    if (!msgSearch) bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [activeMessages.length, selectedId, msgSearch]);

  useEffect(() => {
    if (selectedId && activeMessages.length > 0) {
      const latest = activeMessages[activeMessages.length - 1];
      if (latest.senderId !== identity?.aweId) {
        void markChannelRead(selectedId);
      }
    }
  }, [activeMessages.length, selectedId, identity?.aweId, markChannelRead]);

  const activeChannel: ServerChannel | null = channels.find(c => c.id === selectedId) || null;
  const peerOptions = directory.filter(d => d.aweId !== identity?.aweId);
  const activeTyping = (selectedId ? typingUsers[selectedId] : [])?.filter(u => u.aweId !== identity?.aweId) || [];

  const filteredChannels = useMemo(() => {
    const q = chatSearch.trim().toLowerCase();
    return channels.filter(c => {
      if (filterTab !== "all" && c.kind !== filterTab) return false;
      if (!q) return true;
      return c.name.toLowerCase().includes(q) || (c.lastMessage?.body || "").toLowerCase().includes(q);
    });
  }, [channels, filterTab, chatSearch]);

  const openChannel = async (id: string) => {
    setSelectedId(id);
    setReplyTo(null);
    setEditingMsg(null);
    setMsgSearch("");
    setMsgSearchOpen(false);
    setActiveMenuMsgId(null);
    try {
      await Promise.all([loadMessages(id), markChannelRead(id), loadChannelExtras(id)]);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not load chat.");
    }
  };

  const handleMsgSearch = async (val: string) => {
    setMsgSearch(val);
    if (!selectedId) return;
    await loadMessages(selectedId, val);
  };

  const handleDraftChange = (val: string) => {
    setDraft(val);
    if (!selectedId) return;
    sendTyping(selectedId, val.trim().length > 0);
    if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => sendTyping(selectedId, false), 2200);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId || !draft.trim()) return;
    setSending(true);
    try {
      sendTyping(selectedId, false);
      if (editingMsg) {
        await editMessage(selectedId, editingMsg.id, draft);
        setEditingMsg(null);
      } else {
        await sendMessage(selectedId, draft, { replyToId: replyTo?.id });
        setReplyTo(null);
      }
      setDraft("");
      setEmojiOpen(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Message failed.");
    } finally {
      setSending(false);
    }
  };

  const handleFilePick = async (list: FileList | null) => {
    if (!list || !list.length || !selectedId) return;
    setSending(true);
    try {
      const uploaded = await uploadFiles(list);
      for (const file of uploaded) {
        await sendMessage(selectedId, file.name, { attachmentFileId: file.id, replyToId: replyTo?.id });
      }
      setReplyTo(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Attachment failed.");
    } finally {
      setSending(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleShareFileLink = async (fileId: string) => {
    try {
      const res = await apiRequest<{ sharePath: string }>("POST", `/api/files/${encodeURIComponent(fileId)}/share-link`, {
        ttlHours: 24,
        maxDownloads: 25
      });
      const fullUrl = `${window.location.origin}${res.sharePath}`;
      void navigator.clipboard?.writeText(fullUrl);
      notify("24h expiring share link copied.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not create share link.");
    }
  };

  const startVoiceRecord = async () => {
    if (!selectedId || recording) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      audioChunksRef.current = [];
      rec.ondataavailable = ev => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach(t => t.stop());
        const duration = Math.max(1, (Date.now() - recordStartRef.current) / 1000);
        const blob = new Blob(audioChunksRef.current, { type: rec.mimeType || "audio/webm" });
        if (blob.size > 0 && selectedId) {
          setSending(true);
          try {
            const f = await uploadVoiceNote(blob, duration);
            await sendMessage(selectedId, `Voice message (${Math.round(duration)}s)`, {
              attachmentFileId: f.id,
              replyToId: replyTo?.id
            });
            setReplyTo(null);
          } catch (err) {
            notify(err instanceof Error ? err.message : "Voice upload failed.");
          } finally {
            setSending(false);
          }
        }
      };
      rec.start();
      mediaRecorderRef.current = rec;
      recordStartRef.current = Date.now();
      setRecordSec(0);
      setRecording(true);
      recordTimerRef.current = window.setInterval(() => {
        setRecordSec(Math.floor((Date.now() - recordStartRef.current) / 1000));
      }, 500);
    } catch {
      notify("Microphone access denied or unavailable.");
    }
  };

  const stopVoiceRecord = () => {
    if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
    mediaRecorderRef.current?.stop();
    setRecording(false);
  };

  const startCall = async (callType: "audio" | "video" | "screen") => {
    if (!activeChannel) return;
    try {
      const res = await apiRequest<{ id: string; joinCode: string; joinUrl: string }>(
        "POST",
        `/api/messenger/channels/${encodeURIComponent(activeChannel.id)}/calls`,
        { callType }
      );
      setActiveCall({
        id: res.id,
        channelId: activeChannel.id,
        channelName: activeChannel.name,
        joinCode: res.joinCode,
        joinUrl: res.joinUrl,
        callType,
        isCaller: true
      });
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not start call.");
    }
  };

  const endCallSession = async () => {
    const id = activeCall?.id;
    setActiveCall(null);
    if (id) {
      try {
        await apiRequest("POST", `/api/messenger/calls/${encodeURIComponent(id)}/end`, {});
      } catch {
        // ignore
      }
    }
  };

  const pinMessage = async (messageId: string) => {
    if (!selectedId) return;
    try {
      await apiRequest("POST", `/api/messenger/channels/${encodeURIComponent(selectedId)}/pin-message`, { messageId });
      await loadChannelExtras(selectedId);
      notify("Message pinned.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not pin message.");
    }
  };

  const unpinMessage = async () => {
    if (!selectedId) return;
    try {
      await apiRequest("DELETE", `/api/messenger/channels/${encodeURIComponent(selectedId)}/pin-message`);
      await loadChannelExtras(selectedId);
      notify("Message unpinned.");
    } catch {
      // ignore
    }
  };

  const bookmarkMessage = async (messageId: string) => {
    try {
      await apiRequest("POST", "/api/messenger/bookmarks", { messageId });
      notify("Saved to bookmarks.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not bookmark message.");
    }
  };

  const votePoll = async (pollId: string, optionIndex: number) => {
    try {
      const res = await apiRequest<{ poll: PollItem }>("POST", `/api/messenger/polls/${encodeURIComponent(pollId)}/vote`, {
        optionIndex
      });
      setPolls(prev => prev.map(p => (p.id === pollId ? res.poll : p)));
    } catch (err) {
      notify(err instanceof Error ? err.message : "Vote failed.");
    }
  };

  const handleCreateChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      let ch: ServerChannel;
      if (newModal === "group" || newModal === "channel") {
        ch = await createChannel(newName.trim(), "group", newDesc.trim());
        if (newModal === "channel") {
          await apiRequest("PATCH", `/api/messenger/channels/${encodeURIComponent(ch.id)}/settings`, {
            channelType: "channel",
            visibility: "public",
            topic: newDesc.trim()
          });
        }
      } else {
        let targetAweId = dmPeer;
        let targetAlias = peerOptions.find(p => p.aweId === dmPeer)?.alias || "";
        const typedUid = dmUidInput.trim().toLowerCase();
        if (typedUid) {
          const found = await apiRequest<{ identity: { aweId: string; uid: string; alias: string } }>(
            "GET",
            `/api/identities/by-uid/${encodeURIComponent(typedUid)}`
          );
          if (found.identity.aweId === identity?.aweId) {
            throw new Error("That is your own UID.");
          }
          targetAweId = found.identity.aweId;
          targetAlias = found.identity.alias || found.identity.uid;
        }
        if (!targetAweId) throw new Error("Enter a UID (8–10 chars) or choose a contact.");
        ch = await createChannel(targetAlias || shortId(targetAweId, 6, 4), "dm", "Direct conversation", targetAweId);
      }
      setNewName("");
      setNewDesc("");
      setDmUidInput("");
      setNewModal("none");
      await openChannel(ch.id);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not create chat.");
    }
  };

  const timelineItems = useMemo(() => {
    const items: Array<{ kind: "date"; key: string; label: string } | { kind: "msg"; msg: ServerMessage; showSender: boolean }> = [];
    let lastDate = "";
    let lastSender = "";
    for (const m of activeMessages) {
      const label = formatChatDate(m.createdAt);
      if (label !== lastDate) {
        items.push({ kind: "date", key: `d_${label}_${m.id}`, label });
        lastDate = label;
        lastSender = "";
      }
      items.push({ kind: "msg", msg: m, showSender: m.senderId !== lastSender });
      lastSender = m.senderId;
    }
    return items;
  }, [activeMessages]);

  if (viewMode !== "chats") {
    return (
      <div className="flex h-[calc(100vh-64px)] w-full overflow-hidden bg-[#0D141D] lg:h-screen">
        <MessengerManagerPanel
          initialTab={viewMode === "bots" ? "bots" : managerInitialTab}
          onClose={() => {
            setViewMode("chats");
            if (selectedId) void loadChannelExtras(selectedId);
          }}
          onChannelUpdated={() => {
            if (selectedId) void loadChannelExtras(selectedId);
          }}
        />
      </div>
    );
  }

  return (
    <div className="flex h-[calc(100vh-64px)] w-full overflow-hidden bg-[#0D141D] lg:h-screen">
      {/* Left Conversations Pane */}
      <aside
        className={`flex w-full flex-col border-r border-[#223042] bg-[#0D141D] lg:w-[320px] lg:shrink-0 ${
          selectedId ? "hidden lg:flex" : "flex"
        }`}
      >
        <div className="space-y-3 px-3.5 pt-4 pb-2.5">
          <div className="flex items-center justify-between gap-2">
            <h1 className="font-display text-lg font-bold text-[#F3F7FC]">Messenger</h1>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setDiscoverOpen(true)}
                title="Discover communities & channels"
                aria-label="Discover channels"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#223042] bg-[#111924] text-[#8FA2B7] hover:text-[#DFC07A]"
              >
                <Compass className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setBookmarksOpen(true)}
                title="Saved messages"
                aria-label="Saved messages"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#223042] bg-[#111924] text-[#8FA2B7] hover:text-[#DFC07A]"
              >
                <Bookmark className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setManagerInitialTab("bots");
                  setViewMode("bots");
                }}
                title="Bots & Server Fleet Studio"
                aria-label="Bots manager"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#223042] bg-[#111924] text-[#DFC07A] hover:border-[#DFC07A]"
              >
                <Bot className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setNewModal("dm")}
                title="New direct message"
                aria-label="New direct message"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#223042] bg-[#111924] text-[#8FA2B7] hover:text-[#DFC07A]"
              >
                <UserPlus className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setNewModal("group")}
                title="New group or channel"
                aria-label="New group"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#DFC07A] text-[#0D141D]"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Dedicated Mode Switcher: Chats | Bots & Servers | Manager */}
          <div className="grid grid-cols-3 gap-1 rounded-lg border border-[#223042] bg-[#0A0F16] p-0.5 text-[10px] font-semibold">
            <button
              type="button"
              onClick={() => setViewMode("chats")}
              className="rounded-md bg-[#DFC07A] py-1.5 text-[#0D141D]"
            >
              Chats
            </button>
            <button
              type="button"
              onClick={() => setViewMode("bots")}
              className="rounded-md py-1.5 text-[#A7B2C3] hover:text-[#F3F7FC]"
            >
              Bots & Servers
            </button>
            <button
              type="button"
              onClick={() => {
                setManagerInitialTab("channels");
                setViewMode("manager");
              }}
              className="rounded-md py-1.5 text-[#A7B2C3] hover:text-[#F3F7FC]"
            >
              Manager
            </button>
          </div>

          {/* Always-Available Sync Status */}
          <button
            type="button"
            onClick={() => void syncOfflineQueue()}
            className={`w-full flex items-center justify-between rounded-lg border px-2.5 py-1 text-[10px] transition ${
              networkOffline || pendingSyncCount > 0
                ? "border-[#DFC07A]/40 bg-[#DFC07A]/10 text-[#DFC07A]"
                : "border-[#223042] bg-[#111924] text-[#4EC49F]"
            }`}
          >
            <span>
              {networkOffline
                ? `Offline · Cached${pendingSyncCount > 0 ? ` · ${pendingSyncCount} queued` : ""}`
                : pendingSyncCount > 0
                ? `Syncing · ${pendingSyncCount} queued`
                : "Synced · Offline vault ready"}
            </span>
            <span className="text-[#8FA2B7]">Sync</span>
          </button>

          <div className="flex items-center gap-2 rounded-full border border-[#223042] bg-[#111924] px-3.5 py-2">
            <Search className="h-4 w-4 text-[#7E92A8] shrink-0" />
            <input
              value={chatSearch}
              onChange={e => setChatSearch(e.target.value)}
              placeholder="Search conversations…"
              className="w-full bg-transparent text-xs text-[#ECF1F7] placeholder:text-[#7E92A8] focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1 text-xs font-medium">
            {(["all", "group", "dm"] as const).map(tab => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilterTab(tab)}
                className={`rounded-full px-3 py-1 transition-colors ${
                  filterTab === tab ? "bg-[#182433] text-[#DFC07A]" : "text-[#7E92A8] hover:text-[#ECF1F7]"
                }`}
              >
                {tab === "all" ? "All" : tab === "group" ? "Groups & Channels" : "Direct"}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-2 pb-4 space-y-0.5">
          {filteredChannels.length === 0 ? (
            <div className="px-4 py-12 text-center space-y-2">
              <Users className="mx-auto h-7 w-7 text-[#7E92A8]" />
              <p className="text-xs font-medium text-[#ECF1F7]">No conversations yet</p>
              <p className="text-[11px] text-[#7E92A8]">Tap + to start a group, channel, or private chat.</p>
            </div>
          ) : (
            filteredChannels.map(ch => {
              const active = ch.id === selectedId;
              const grad = AVATAR_GRADIENTS[hashIndex(ch.id, AVATAR_GRADIENTS.length)];
              const typingHere = (typingUsers[ch.id] || []).some(u => u.aweId !== identity?.aweId);
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => void openChannel(ch.id)}
                  className={`flex w-full items-center gap-3 rounded-2xl px-2.5 py-2.5 text-left transition-colors ${
                    active ? "bg-[#182433]" : "hover:bg-[#111924]"
                  }`}
                >
                  <div className={`relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-br ${grad} text-sm font-bold text-white`}>
                    {ch.name.slice(0, 1).toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 min-w-0">
                        <span className="truncate text-[13px] font-semibold text-[#F3F7FC]">{ch.name}</span>
                        {ch.pinned && <Pin className="h-3 w-3 shrink-0 text-[#DFC07A]" />}
                      </span>
                      <span className="text-[10.5px] text-[#7E92A8] shrink-0">
                        {ch.lastMessage ? formatTime(ch.lastMessage.createdAt) : formatTime(ch.createdAt)}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between gap-2">
                      <span className={`truncate text-xs ${typingHere ? "text-[#4EC49F] font-medium" : "text-[#8FA2B7]"}`}>
                        {typingHere
                          ? "typing…"
                          : ch.lastMessage
                            ? ch.lastMessage.attachmentMime?.startsWith("audio/")
                              ? `Voice note · ${ch.lastMessage.senderAlias}`
                              : ch.lastMessage.body
                            : ch.description || "No messages yet"}
                      </span>
                      {(ch.unreadCount || 0) > 0 && (
                        <span className="flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-[#4EC49F] px-1.5 font-mono text-[10px] font-bold text-[#0D141D]">
                          {ch.unreadCount! > 99 ? "99+" : ch.unreadCount}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Center Chat Pane */}
      <section className={`relative flex flex-1 flex-col min-w-0 bg-[#111924] ${!selectedId ? "hidden lg:flex" : "flex"}`}>
        {activeChannel ? (
          <>
            <header className="flex h-16 shrink-0 items-center justify-between gap-2 border-b border-[#223042] bg-[#0D141D] px-3 sm:px-4">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full text-[#8FA2B7] hover:bg-[#182433] lg:hidden shrink-0"
                  aria-label="Back to chats"
                >
                  <ArrowLeft className="h-5 w-5" />
                </button>
                <div
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br ${
                    AVATAR_GRADIENTS[hashIndex(activeChannel.id, AVATAR_GRADIENTS.length)]
                  } text-xs font-bold text-white`}
                >
                  {activeChannel.name.slice(0, 1).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="truncate font-display text-sm font-semibold text-[#F3F7FC]">{activeChannel.name}</div>
                  <div className="truncate text-[11px]">
                    {activeTyping.length > 0 ? (
                      <span className="font-medium text-[#4EC49F]">
                        {activeTyping.map(u => u.alias || "Someone").join(", ")} typing…
                      </span>
                    ) : (
                      <span className="text-[#8FA2B7]">
                        {wsConnected ? `${onlineUsers.length} online` : "reconnecting…"} ·{" "}
                        <span className="capitalize">{channelMeta?.channelType || activeChannel.kind}</span>
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => void startCall("audio")}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[#8FA2B7] hover:bg-[#182433] hover:text-[#4EC49F]"
                  aria-label="Start audio call"
                  title="Audio call"
                >
                  <Phone className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => void startCall("video")}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[#8FA2B7] hover:bg-[#182433] hover:text-[#4EC49F]"
                  aria-label="Start video call"
                  title="Video call"
                >
                  <Video className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => void startCall("screen")}
                  className="hidden sm:inline-flex h-8 w-8 items-center justify-center rounded-full text-[#8FA2B7] hover:bg-[#182433] hover:text-[#DFC07A]"
                  aria-label="Share screen"
                  title="Screen share"
                >
                  <Monitor className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMsgSearchOpen(v => !v);
                    if (msgSearchOpen && msgSearch) void handleMsgSearch("");
                  }}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[#8FA2B7] hover:bg-[#182433] hover:text-[#F3F7FC]"
                  aria-label="Search messages"
                >
                  <Search className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => void togglePinChannel(activeChannel.id, !activeChannel.pinned)}
                  className="hidden sm:inline-flex h-8 w-8 items-center justify-center rounded-full text-[#8FA2B7] hover:bg-[#182433] hover:text-[#DFC07A]"
                  aria-label={activeChannel.pinned ? "Unpin chat" : "Pin chat"}
                >
                  {activeChannel.pinned ? <PinOff className="h-4 w-4 text-[#DFC07A]" /> : <Pin className="h-4 w-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => setInfoOpen(v => !v)}
                  className={`inline-flex h-8 w-8 items-center justify-center rounded-full ${
                    infoOpen ? "bg-[#182433] text-[#DFC07A]" : "text-[#8FA2B7] hover:bg-[#182433] hover:text-[#F3F7FC]"
                  }`}
                  aria-label="Channel info"
                  title="Info, members & replication"
                >
                  <Info className="h-4 w-4" />
                </button>
              </div>
            </header>

            {/* Incoming WebRTC Call Banner */}
            {incomingCall && !activeCall && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#4EC49F]/40 bg-[#182433] px-4 py-2 text-xs">
                <span className="font-medium text-[#F3F7FC]">
                  Incoming {incomingCall.callType} call from <strong className="text-[#4EC49F]">{incomingCall.alias}</strong>
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const inc = incomingCall;
                      setIncomingCall(null);
                      setActiveCall({
                        id: inc.callId,
                        channelId: inc.channelId || activeChannel.id,
                        channelName: activeChannel.name,
                        joinCode: inc.callId,
                        joinUrl: `awenet://call/${inc.callId}`,
                        callType: inc.callType,
                        isCaller: false,
                        remoteAweId: inc.fromAweId,
                        remoteAlias: inc.alias,
                        incomingOffer: inc.sdp
                      });
                    }}
                    className="rounded-lg bg-[#4EC49F] px-3 py-1 text-[11px] font-semibold text-[#0D141D]"
                  >
                    Accept
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      sendWsFrame({ type: "webrtc:reject", callId: incomingCall.callId, targetAweId: incomingCall.fromAweId });
                      setIncomingCall(null);
                    }}
                    className="rounded-lg border border-[#2A3A4F] bg-[#0D141D] px-3 py-1 text-[11px] text-[#ECF1F7]"
                  >
                    Decline
                  </button>
                </div>
              </div>
            )}

            {/* Pinned Message Banner */}
            {channelMeta?.pinnedMessage && (
              <div className="flex items-center justify-between gap-2 border-b border-[#223042] bg-[#14202F] px-4 py-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <Pin className="h-3.5 w-3.5 shrink-0 text-[#DFC07A]" />
                  <span className="truncate text-[#ECF1F7]">
                    <strong className="text-[#DFC07A]">{channelMeta.pinnedMessage.senderAlias}:</strong>{" "}
                    {channelMeta.pinnedMessage.body}
                  </span>
                </div>
                <button type="button" onClick={() => void unpinMessage()} className="text-[#7E92A8] hover:text-[#F3F7FC]" aria-label="Unpin message">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {msgSearchOpen && (
              <div className="flex items-center gap-2 border-b border-[#223042] bg-[#0D141D] px-4 py-2">
                <Search className="h-3.5 w-3.5 text-[#7E92A8]" />
                <input
                  autoFocus
                  value={msgSearch}
                  onChange={e => void handleMsgSearch(e.target.value)}
                  placeholder="Search inside this conversation…"
                  className="w-full bg-transparent text-xs text-[#ECF1F7] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    setMsgSearchOpen(false);
                    void handleMsgSearch("");
                  }}
                  className="text-[#7E92A8] hover:text-[#F3F7FC]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* Message Stream + Active Polls */}
            <div className="flex-1 overflow-y-auto px-3 py-4 sm:px-5 space-y-2" onClick={() => setActiveMenuMsgId(null)}>
              {polls.length > 0 && (
                <div className="space-y-2 pb-2">
                  {polls.slice(0, 3).map(poll => (
                    <div key={poll.id} className="mx-auto max-w-md rounded-xl border border-[#2A3A4F] bg-[#0D141D] p-3.5 space-y-2">
                      <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[#F3F7FC]">
                        <span className="flex items-center gap-1.5">
                          <BarChart3 className="h-3.5 w-3.5 text-[#DFC07A]" /> {poll.question}
                        </span>
                        <span className="font-mono text-[10px] text-[#7E92A8]">{poll.totalVotes} vote(s)</span>
                      </div>
                      <div className="space-y-1.5">
                        {poll.options.map((opt, idx) => {
                          const cnt = poll.counts[idx] || 0;
                          const pct = poll.totalVotes > 0 ? Math.round((cnt / poll.totalVotes) * 100) : 0;
                          const picked = poll.myVotes.includes(idx);
                          return (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => void votePoll(poll.id, idx)}
                              className={`relative w-full overflow-hidden rounded-lg border px-3 py-1.5 text-left text-xs ${
                                picked ? "border-[#DFC07A] text-[#F3F7FC]" : "border-[#223042] text-[#8FA2B7] hover:text-[#ECF1F7]"
                              }`}
                            >
                              <div className="absolute inset-y-0 left-0 bg-[#DFC07A]/15" style={{ width: `${pct}%` }} />
                              <div className="relative flex items-center justify-between gap-2">
                                <span>{opt}</span>
                                <span className="font-mono text-[10px]">{pct}%</span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {timelineItems.length === 0 ? (
                <div className="mx-auto mt-14 max-w-xs rounded-2xl border border-[#223042] bg-[#0D141D] px-5 py-6 text-center">
                  <p className="text-xs font-medium text-[#ECF1F7]">Start chatting in {activeChannel.name}</p>
                  <p className="mt-1 text-[11px] text-[#8FA2B7]">
                    Every message is cryptographically signed with your AWE-ID key.
                  </p>
                </div>
              ) : (
                timelineItems.map(item => {
                  if (item.kind === "date") {
                    return (
                      <div key={item.key} className="flex justify-center py-2">
                        <span className="rounded-full border border-[#223042] bg-[#0D141D] px-3 py-0.5 text-[10.5px] font-medium text-[#8FA2B7]">
                          {item.label}
                        </span>
                      </div>
                    );
                  }
                  const { msg, showSender } = item;
                  const isMine = msg.senderId === identity?.aweId;
                  const isAudio = msg.attachment?.mimeType?.startsWith("audio/");

                  return (
                    <div key={msg.id} className={`flex flex-col ${isMine ? "items-end" : "items-start"} ${showSender ? "mt-2.5" : "mt-0.5"}`}>
                      <div className="relative max-w-[88%] sm:max-w-[70%]">
                        <div
                          onClick={e => {
                            e.stopPropagation();
                            if (!msg.deleted) setActiveMenuMsgId(activeMenuMsgId === msg.id ? null : msg.id);
                          }}
                          className={`cursor-pointer rounded-2xl border px-3.5 py-2 text-[13px] leading-relaxed ${
                            isMine
                              ? "rounded-br-md border-[#2A3A4F] bg-[#182433] text-[#F3F7FC]"
                              : "rounded-bl-md border-[#223042] bg-[#0D141D] text-[#ECF1F7]"
                          } ${msg.deleted ? "italic text-[#7E92A8]" : ""}`}
                        >
                          {!isMine && activeChannel.kind === "group" && showSender && !msg.deleted && (
                            <div className="mb-0.5 text-[11px] font-semibold text-[#DFC07A]">{msg.senderAlias}</div>
                          )}

                          {msg.replyTo && !msg.deleted && (
                            <div className="mb-1.5 rounded-lg border-l-2 border-[#DFC07A] bg-[#14202F] px-2.5 py-1 text-[11px]">
                              <div className="font-semibold text-[#DFC07A]">{msg.replyTo.senderAlias}</div>
                              <div className="truncate text-[#8FA2B7]">{msg.replyTo.body}</div>
                            </div>
                          )}

                          {msg.deleted ? (
                            <span>Message deleted</span>
                          ) : (
                            <>
                              {(msg.isBot || msg.body.startsWith("[BOT @")) && (
                                <div className="mb-1 flex items-center gap-1.5 text-[10px] font-mono">
                                  <span className="inline-flex items-center gap-1 rounded border border-[#4EC49F]/40 bg-[#4EC49F]/15 px-1.5 py-0.5 font-semibold text-[#4EC49F]">
                                    <Bot className="h-2.5 w-2.5" /> BOT
                                  </span>
                                  {msg.botNodeId && <span className="text-[#8FA2B7]">node {msg.botNodeId.slice(-6)}</span>}
                                </div>
                              )}
                              <div className="break-words">{renderMessageText(msg.body)}</div>
                              {msg.attachment &&
                                (isAudio ? (
                                  <VoiceNotePlayer fileId={msg.attachment.fileId} name={msg.attachment.name} />
                                ) : (
                                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={e => {
                                        e.stopPropagation();
                                        void downloadFile(msg.attachment!.fileId, msg.attachment!.name);
                                      }}
                                      className="flex items-center gap-2 rounded-xl border border-[#223042] bg-[#14202F] px-3 py-1.5 text-left text-xs text-[#DFC07A]"
                                    >
                                      <FileIcon className="h-3.5 w-3.5 shrink-0" />
                                      <span className="max-w-[160px] truncate">{msg.attachment.name}</span>
                                      <Download className="h-3.5 w-3.5 shrink-0" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={e => {
                                        e.stopPropagation();
                                        void handleShareFileLink(msg.attachment!.fileId);
                                      }}
                                      title="Copy 24h share link"
                                      className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#223042] bg-[#14202F] text-[#8FA2B7] hover:text-[#4EC49F]"
                                    >
                                      <Share2 className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                ))}
                            </>
                          )}

                          <div className="mt-1 flex items-center justify-end gap-1 text-[10px] text-[#7E92A8]">
                            {msg.queuedOffline && <span className="text-[#DFC07A]">Queued offline</span>}
                            {msg.verified && !msg.deleted && !msg.queuedOffline && <ShieldCheck className="h-2.5 w-2.5 text-[#4EC49F]" />}
                            {msg.editedAt && !msg.deleted && <span>edited</span>}
                            <span>{formatTime(msg.createdAt)}</span>
                            {isMine && !msg.deleted && (msg.seenByOthers ? <CheckCheck className="h-3 w-3 text-[#4EC49F]" /> : <Check className="h-3 w-3" />)}
                          </div>
                        </div>

                        {msg.reactions && msg.reactions.length > 0 && !msg.deleted && (
                          <div className={`mt-1 flex flex-wrap gap-1 ${isMine ? "justify-end" : "justify-start"}`}>
                            {msg.reactions.map(r => (
                              <button
                                key={r.emoji}
                                type="button"
                                onClick={e => {
                                  e.stopPropagation();
                                  void toggleReaction(activeChannel.id, msg.id, r.emoji);
                                }}
                                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] ${
                                  r.mine ? "border-[#DFC07A] bg-[#182433] text-[#DFC07A]" : "border-[#223042] bg-[#0D141D] text-[#8FA2B7]"
                                }`}
                              >
                                <span>{r.emoji}</span>
                                <span className="font-mono text-[10px]">{r.count}</span>
                              </button>
                            ))}
                          </div>
                        )}

                        <AnimatePresence>
                          {activeMenuMsgId === msg.id && !msg.deleted && (
                            <motion.div
                              initial={{ opacity: 0, scale: 0.95, y: 4 }}
                              animate={{ opacity: 1, scale: 1, y: 0 }}
                              exit={{ opacity: 0, scale: 0.95 }}
                              onClick={e => e.stopPropagation()}
                              className={`absolute z-20 mt-1 rounded-2xl border border-[#2A3A4F] bg-[#0D141D] p-2 shadow-xl ${
                                isMine ? "right-0" : "left-0"
                              }`}
                            >
                              <div className="mb-1.5 flex items-center gap-1 border-b border-[#223042] pb-1.5">
                                {QUICK_EMOJIS.map(em => (
                                  <button
                                    key={em}
                                    type="button"
                                    onClick={() => {
                                      void toggleReaction(activeChannel.id, msg.id, em);
                                      setActiveMenuMsgId(null);
                                    }}
                                    className="rounded-lg p-1 text-base hover:bg-[#182433]"
                                  >
                                    {em}
                                  </button>
                                ))}
                              </div>
                              <div className="flex flex-wrap items-center gap-1 text-xs">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReplyTo(msg);
                                    setEditingMsg(null);
                                    setActiveMenuMsgId(null);
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[#ECF1F7] hover:bg-[#182433]"
                                >
                                  <Reply className="h-3.5 w-3.5" /> Reply
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    void pinMessage(msg.id);
                                    setActiveMenuMsgId(null);
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[#ECF1F7] hover:bg-[#182433]"
                                >
                                  <Pin className="h-3.5 w-3.5" /> Pin
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    void bookmarkMessage(msg.id);
                                    setActiveMenuMsgId(null);
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[#ECF1F7] hover:bg-[#182433]"
                                >
                                  <Bookmark className="h-3.5 w-3.5" /> Save
                                </button>
                                {isMine && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingMsg(msg);
                                      setDraft(msg.body);
                                      setReplyTo(null);
                                      setActiveMenuMsgId(null);
                                    }}
                                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[#ECF1F7] hover:bg-[#182433]"
                                  >
                                    <Pencil className="h-3.5 w-3.5" /> Edit
                                  </button>
                                )}
                                {(isMine || identity?.role === "founder") && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      void deleteMessage(activeChannel.id, msg.id);
                                      setActiveMenuMsgId(null);
                                    }}
                                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-rose-400 hover:bg-[#182433]"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" /> Delete
                                  </button>
                                )}
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={bottomRef} />
            </div>

            {(replyTo || editingMsg) && (
              <div className="flex items-center justify-between gap-3 border-t border-[#223042] bg-[#0D141D] px-4 py-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  {editingMsg ? <Pencil className="h-3.5 w-3.5 text-[#DFC07A]" /> : <Reply className="h-3.5 w-3.5 text-[#4EC49F]" />}
                  <div className="min-w-0">
                    <div className="font-semibold text-[#DFC07A]">
                      {editingMsg ? "Editing message" : `Replying to ${replyTo?.senderAlias}`}
                    </div>
                    <div className="truncate text-[#8FA2B7]">{(editingMsg || replyTo)?.body}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setReplyTo(null);
                    setEditingMsg(null);
                    setDraft("");
                  }}
                  className="text-[#7E92A8] hover:text-[#F3F7FC]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            <AnimatePresence>
              {emojiOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 4 }}
                  className="mx-4 mb-2 flex max-w-sm flex-wrap gap-1 rounded-2xl border border-[#2A3A4F] bg-[#0D141D] p-2 shadow-lg"
                >
                  {PICKER_EMOJIS.map(em => (
                    <button key={em} type="button" onClick={() => setDraft(d => d + em)} className="rounded-lg p-1.5 text-lg hover:bg-[#182433]">
                      {em}
                    </button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>

            {/* Live Bot Slash-Command Bar when bots are installed in this channel */}
            {channelBots.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto border-t border-[#223042] bg-[#0A0F16] px-4 py-1.5 text-[10px]">
                <span className="inline-flex shrink-0 items-center gap-1 font-semibold text-[#4EC49F]">
                  <Bot className="h-3 w-3" /> Bots:
                </span>
                {channelBots.flatMap(b =>
                  (b.commands.length > 0 ? b.commands : ["/status"]).map(cmd => (
                    <button
                      key={`${b.id}-${cmd}`}
                      type="button"
                      onClick={() => setDraft(d => (d.trim() ? `${cmd} ${d.trim()}` : `${cmd} `))}
                      title={`@${b.handle} on node ${b.activeNodeId || "mesh"}`}
                      className="shrink-0 rounded border border-[#2C394B] bg-[#111924] px-2 py-0.5 font-mono text-[#DFC07A] hover:border-[#DFC07A]"
                    >
                      {cmd}
                    </button>
                  ))
                )}
              </div>
            )}

            {/* Read-only indicator */}
            {channelMeta?.readOnly && !["owner", "admin", "moderator"].includes(channelMeta.myRole) && (
              <div className="border-t border-[#223042] bg-[#DFC07A]/10 px-4 py-1.5 text-[11px] text-[#DFC07A]">
                Read-only announcement channel — only admins and moderators can post.
              </div>
            )}

            {/* Composer */}
            <form onSubmit={handleSubmit} className="shrink-0 border-t border-[#223042] bg-[#0D141D] px-3 py-2.5 sm:px-4">
              <div className="flex items-center gap-1.5 rounded-full border border-[#223042] bg-[#111924] px-2 py-1">
                <input ref={fileInputRef} type="file" className="hidden" onChange={e => void handleFilePick(e.target.files)} />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#8FA2B7] hover:bg-[#182433] hover:text-[#F3F7FC]"
                  aria-label="Attach file"
                >
                  <Paperclip className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setPollOpen(true)}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#8FA2B7] hover:bg-[#182433] hover:text-[#DFC07A]"
                  aria-label="Create poll"
                  title="Create poll"
                >
                  <BarChart3 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setDraft(d => (d ? `${d} \`\`\`code\`\`\`` : "```code```"))}
                  className="hidden sm:inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#8FA2B7] hover:bg-[#182433] hover:text-[#DFC07A]"
                  aria-label="Insert code block"
                  title="Insert code block"
                >
                  <Code className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setEmojiOpen(v => !v)}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#8FA2B7] hover:bg-[#182433] hover:text-[#DFC07A]"
                  aria-label="Emoji picker"
                >
                  <Smile className="h-4 w-4" />
                </button>

                {recording ? (
                  <div className="flex flex-1 items-center gap-2 px-2 text-xs font-medium text-rose-400">
                    <span className="h-2 w-2 rounded-full bg-rose-500 animate-pulse" />
                    <span>Recording {recordSec}s…</span>
                  </div>
                ) : (
                  <input
                    value={draft}
                    onChange={e => handleDraftChange(e.target.value)}
                    placeholder="Write a message…"
                    className="min-w-0 flex-1 bg-transparent py-1.5 text-sm text-[#ECF1F7] placeholder:text-[#7E92A8] focus:outline-none"
                  />
                )}

                {draft.trim() || editingMsg ? (
                  <button
                    type="submit"
                    disabled={sending}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#DFC07A] text-[#0D141D] disabled:opacity-50"
                    aria-label="Send"
                  >
                    <Send className="h-4 w-4" />
                  </button>
                ) : recording ? (
                  <button
                    type="button"
                    onClick={stopVoiceRecord}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-rose-500 text-white"
                    aria-label="Stop and send voice note"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void startVoiceRecord()}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#8FA2B7] hover:bg-[#182433] hover:text-[#4EC49F]"
                    aria-label="Record voice note"
                  >
                    <Mic className="h-4 w-4" />
                  </button>
                )}
              </div>
            </form>
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
            <div className="rounded-full border border-[#223042] bg-[#0D141D] px-4 py-1.5 text-xs text-[#8FA2B7]">
              Select a conversation to start messaging
            </div>
          </div>
        )}
      </section>

      {/* Right Info Drawer */}
      {infoOpen && activeChannel && (
        <MessengerInfoDrawer
          channelId={activeChannel.id}
          channelName={activeChannel.name}
          myAweId={identity?.aweId || ""}
          meta={channelMeta}
          onRefreshMeta={() => void loadChannelExtras(activeChannel.id)}
          onClose={() => setInfoOpen(false)}
          onJoinCall={async c => {
            await apiRequest("POST", `/api/messenger/calls/${encodeURIComponent(c.id)}/join`, {});
            setActiveCall({
              id: c.id,
              channelId: activeChannel.id,
              channelName: activeChannel.name,
              joinCode: c.joinCode,
              joinUrl: c.joinUrl,
              callType: (c.callType as "audio" | "video" | "room" | "screen") || "audio",
              isCaller: false
            });
          }}
          notify={notify}
        />
      )}

      {/* Modals */}
      {discoverOpen && (
        <DiscoverModal onClose={() => setDiscoverOpen(false)} onJoined={id => void openChannel(id)} notify={notify} />
      )}
      {bookmarksOpen && (
        <BookmarksModal onClose={() => setBookmarksOpen(false)} onOpenChannel={id => void openChannel(id)} notify={notify} />
      )}
      {botsOpen && (
        <BotsModal activeChannelId={activeChannel?.id || null} onClose={() => setBotsOpen(false)} notify={notify} />
      )}
      {pollOpen && activeChannel && (
        <NewPollModal
          channelId={activeChannel.id}
          onClose={() => setPollOpen(false)}
          onCreated={() => void loadChannelExtras(activeChannel.id)}
          notify={notify}
        />
      )}
      {activeCall && (
        <MessengerCallOverlay
          call={activeCall}
          myAlias={identity?.alias || "Me"}
          sendWsFrame={sendWsFrame}
          onEnd={() => void endCallSession()}
          notify={notify}
        />
      )}

      {/* Create Group / Channel / DM Modal */}
      <AnimatePresence>
        {newModal !== "none" && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4" onClick={() => setNewModal("none")}>
            <motion.form
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              onSubmit={handleCreateChannel}
              onClick={e => e.stopPropagation()}
              className="w-full max-w-sm rounded-2xl border border-[#2A3A4F] bg-[#111924] p-6 space-y-4 shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-semibold text-[#F3F7FC]">
                  {newModal === "dm" ? "New Private Chat" : "Create Group or Channel"}
                </h2>
                <button type="button" onClick={() => setNewModal("none")} className="text-[#8FA2B7] hover:text-[#F3F7FC]">
                  <X className="h-4 w-4" />
                </button>
              </div>
              {newModal !== "dm" ? (
                <>
                  <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-[#223042] bg-[#0D141D] p-1 text-xs">
                    <button
                      type="button"
                      onClick={() => setNewModal("group")}
                      className={`rounded-md py-1.5 font-medium ${newModal === "group" ? "bg-[#182433] text-[#DFC07A]" : "text-[#8FA2B7]"}`}
                    >
                      Group
                    </button>
                    <button
                      type="button"
                      onClick={() => setNewModal("channel")}
                      className={`rounded-md py-1.5 font-medium ${newModal === "channel" ? "bg-[#182433] text-[#DFC07A]" : "text-[#8FA2B7]"}`}
                    >
                      Public Channel
                    </button>
                  </div>
                  <input
                    required
                    value={newName}
                    onChange={e => setNewName(e.target.value)}
                    placeholder={newModal === "channel" ? "Channel name" : "Group name"}
                    className="w-full rounded-xl border border-[#223042] bg-[#0D141D] px-3.5 py-2.5 text-sm text-[#ECF1F7]"
                  />
                  <input
                    value={newDesc}
                    onChange={e => setNewDesc(e.target.value)}
                    placeholder="Topic or description (optional)"
                    className="w-full rounded-xl border border-[#223042] bg-[#0D141D] px-3.5 py-2.5 text-sm text-[#ECF1F7]"
                  />
                </>
              ) : (
                <div className="space-y-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#8FA2B7]">Find by UID (8–10 characters)</label>
                    <input
                      value={dmUidInput}
                      onChange={e => setDmUidInput(e.target.value.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 10))}
                      placeholder="e.g. ararat2026"
                      className="w-full rounded-xl border border-[#223042] bg-[#0D141D] px-3.5 py-2.5 font-mono text-sm text-[#ECF1F7]"
                    />
                  </div>
                  <div className="text-center text-[10px] text-[#7E92A8]">or pick from directory</div>
                  <select
                    value={dmPeer}
                    onChange={e => setDmPeer(e.target.value)}
                    className="w-full rounded-xl border border-[#223042] bg-[#0D141D] px-3.5 py-2.5 text-sm text-[#ECF1F7]"
                  >
                    <option value="">Choose contact…</option>
                    {peerOptions.map(p => (
                      <option key={p.aweId} value={p.aweId}>
                        {p.alias} {p.uid ? `(@${p.uid})` : `(${shortId(p.aweId, 6, 4)})`}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <button type="submit" className="w-full rounded-xl bg-[#DFC07A] py-2.5 text-xs font-semibold text-[#0D141D]">
                Create
              </button>
            </motion.form>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
