import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowLeft,
  Check,
  CheckCheck,
  Download,
  File as FileIcon,
  Mic,
  Paperclip,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Reply,
  Search,
  Send,
  ShieldCheck,
  Smile,
  Square,
  Trash2,
  UserPlus,
  Users,
  X
} from "lucide-react";
import { useAwenet, type ServerChannel, type ServerMessage } from "../../context/AwenetContext";
import { apiRequest, getSessionToken } from "../../core/api";
import { shortId } from "../../core/crypto";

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
const NAME_COLORS = [
  "text-[#7DD3FC]",
  "text-[#6EE7B7]",
  "text-[#FCD34D]",
  "text-[#C4B5FD]",
  "text-[#FDA4AF]",
  "text-[#FDBA74]"
];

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
        className="mt-1.5 inline-flex items-center gap-2 rounded-full bg-[#0B121B]/70 px-3.5 py-2 text-xs font-medium text-[#DFC07A] hover:bg-[#0B121B]"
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
    uploadFiles,
    uploadVoiceNote,
    onlineUsers,
    wsConnected,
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

  const [newModal, setNewModal] = useState<"none" | "group" | "dm">("none");
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [dmPeer, setDmPeer] = useState("");

  const [recording, setRecording] = useState(false);
  const [recordSec, setRecordSec] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const recordStartRef = useRef<number>(0);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const typingTimerRef = useRef<number | null>(null);

  // Desktop auto-select first channel
  useEffect(() => {
    if (!selectedId && channels.length > 0 && window.innerWidth >= 1024) {
      const first = channels[0].id;
      setSelectedId(first);
      void loadMessages(first);
      void markChannelRead(first);
    }
  }, [channels, selectedId, loadMessages, markChannelRead]);

  // Smooth scroll to latest message
  useEffect(() => {
    if (!msgSearch) bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [activeMessages.length, selectedId, msgSearch]);

  // Mark incoming messages read when channel is open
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
      await loadMessages(id);
      await markChannelRead(id);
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
    typingTimerRef.current = window.setTimeout(() => {
      sendTyping(selectedId, false);
    }, 2200);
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

  const [dmUidInput, setDmUidInput] = useState("");

  const handleCreateChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      let ch: ServerChannel;
      if (newModal === "group") {
        ch = await createChannel(newName.trim(), "group", newDesc.trim());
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

  // Group messages with date dividers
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

  return (
    <div className="flex h-[calc(100vh-64px)] w-full overflow-hidden bg-[#0A0F16] lg:h-screen">
      {/* Left Conversations Pane */}
      <aside
        className={`flex w-full flex-col border-r border-[#182433] bg-[#0D141D] lg:w-[330px] lg:shrink-0 ${
          selectedId ? "hidden lg:flex" : "flex"
        }`}
      >
        <div className="space-y-3 px-3.5 pt-4 pb-2.5">
          <div className="flex items-center justify-between gap-2">
            <h1 className="font-display text-lg font-bold text-[#F3F7FC]">Chats</h1>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setNewModal("dm")}
                title="New direct message"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#162130] text-[#A7B7C8] hover:bg-[#1E2E42] hover:text-[#DFC07A] transition-colors"
              >
                <UserPlus className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setNewModal("group")}
                title="New group"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#162130] text-[#A7B7C8] hover:bg-[#1E2E42] hover:text-[#DFC07A] transition-colors"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 rounded-full bg-[#141E2B] px-3.5 py-2">
            <Search className="h-4 w-4 text-[#6B8098] shrink-0" />
            <input
              value={chatSearch}
              onChange={e => setChatSearch(e.target.value)}
              placeholder="Search chats…"
              className="w-full bg-transparent text-xs text-[#ECF1F7] placeholder:text-[#6B8098] focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1 text-xs font-medium">
            {(["all", "group", "dm"] as const).map(tab => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilterTab(tab)}
                className={`rounded-full px-3 py-1 capitalize transition-colors ${
                  filterTab === tab ? "bg-[#1D2D40] text-[#DFC07A]" : "text-[#7E92A8] hover:text-[#ECF1F7]"
                }`}
              >
                {tab === "all" ? "All" : tab === "group" ? "Groups" : "Direct"}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-2 pb-4 space-y-0.5">
          {filteredChannels.length === 0 ? (
            <div className="px-4 py-12 text-center space-y-2">
              <Users className="mx-auto h-7 w-7 text-[#4B5F77]" />
              <p className="text-xs font-medium text-[#A7B7C8]">No conversations yet</p>
              <p className="text-[11px] text-[#6B8098]">Tap + to create a group or start a private chat.</p>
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
                    active ? "bg-[#1A293B]" : "hover:bg-[#131C28]"
                  }`}
                >
                  <div className={`relative flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-gradient-to-br ${grad} text-sm font-bold text-white shadow-inner`}>
                    {ch.name.slice(0, 1).toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 min-w-0">
                        <span className="truncate text-[13.5px] font-semibold text-[#F3F7FC]">{ch.name}</span>
                        {ch.pinned && <Pin className="h-3 w-3 shrink-0 text-[#DFC07A]" />}
                      </span>
                      <span className="text-[10.5px] text-[#6B8098] shrink-0">
                        {ch.lastMessage ? formatTime(ch.lastMessage.createdAt) : formatTime(ch.createdAt)}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between gap-2">
                      <span className={`truncate text-xs ${typingHere ? "text-[#4EC49F] font-medium" : "text-[#7E92A8]"}`}>
                        {typingHere
                          ? "typing…"
                          : ch.lastMessage
                          ? ch.lastMessage.attachmentMime?.startsWith("audio/")
                            ? `Voice note · ${ch.lastMessage.senderAlias}`
                            : `${ch.lastMessage.body}`
                          : ch.description || "No messages yet"}
                      </span>
                      {(ch.unreadCount || 0) > 0 && (
                        <span className="flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-[#4EC49F] px-1.5 font-mono text-[10px] font-bold text-[#081216]">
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

      {/* Right Chat Canvas */}
      <section
        className={`relative flex flex-1 flex-col min-w-0 bg-[#0A1018] ${
          !selectedId ? "hidden lg:flex" : "flex"
        }`}
        style={{
          backgroundImage: "radial-gradient(rgba(255,255,255,0.035) 1px, transparent 1px)",
          backgroundSize: "22px 22px"
        }}
      >
        {activeChannel ? (
          <>
            {/* Chat Header */}
            <header className="flex h-16 shrink-0 items-center justify-between gap-3 border-b border-[#182433] bg-[#0D141D]/92 px-4 backdrop-blur-md">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full text-[#A7B7C8] hover:bg-[#182433] lg:hidden shrink-0"
                  aria-label="Back to chats"
                >
                  <ArrowLeft className="h-5 w-5" />
                </button>
                <div
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br ${
                    AVATAR_GRADIENTS[hashIndex(activeChannel.id, AVATAR_GRADIENTS.length)]
                  } text-sm font-bold text-white`}
                >
                  {activeChannel.name.slice(0, 1).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="truncate font-display text-sm font-semibold text-[#F3F7FC]">{activeChannel.name}</div>
                  <div className="truncate text-[11px]">
                    {activeTyping.length > 0 ? (
                      <span className="text-[#4EC49F] font-medium">
                        {activeTyping.map(u => u.alias || "Someone").join(", ")} typing…
                      </span>
                    ) : (
                      <span className="text-[#7E92A8]">
                        {wsConnected ? `${onlineUsers.length} online` : "reconnecting…"}
                        {activeChannel.kind === "group" ? " · Group" : " · Private chat"}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setMsgSearchOpen(v => !v);
                    if (msgSearchOpen && msgSearch) void handleMsgSearch("");
                  }}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full text-[#8FA2B7] hover:bg-[#182433] hover:text-white"
                  aria-label="Search messages"
                >
                  <Search className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => void togglePinChannel(activeChannel.id, !activeChannel.pinned)}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full text-[#8FA2B7] hover:bg-[#182433] hover:text-[#DFC07A]"
                  aria-label={activeChannel.pinned ? "Unpin chat" : "Pin chat"}
                >
                  {activeChannel.pinned ? <PinOff className="h-4 w-4 text-[#DFC07A]" /> : <Pin className="h-4 w-4" />}
                </button>
              </div>
            </header>

            {msgSearchOpen && (
              <div className="border-b border-[#182433] bg-[#0D141D] px-4 py-2 flex items-center gap-2">
                <Search className="h-3.5 w-3.5 text-[#7E92A8]" />
                <input
                  autoFocus
                  value={msgSearch}
                  onChange={e => void handleMsgSearch(e.target.value)}
                  placeholder="Search inside this chat…"
                  className="w-full bg-transparent text-xs text-[#ECF1F7] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    setMsgSearchOpen(false);
                    void handleMsgSearch("");
                  }}
                  className="text-[#7E92A8] hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* Message Stream */}
            <div className="flex-1 overflow-y-auto px-3 py-5 sm:px-6 space-y-1.5" onClick={() => setActiveMenuMsgId(null)}>
              {timelineItems.length === 0 ? (
                <div className="mx-auto mt-16 max-w-xs rounded-2xl border border-[#1E2C3D] bg-[#0E1621]/90 px-5 py-6 text-center">
                  <p className="text-xs font-medium text-[#ECF1F7]">Say hello in {activeChannel.name}</p>
                  <p className="mt-1 text-[11px] text-[#7E92A8]">
                    Messages are cryptographically signed with your AWE-ID key.
                  </p>
                </div>
              ) : (
                timelineItems.map(item => {
                  if (item.kind === "date") {
                    return (
                      <div key={item.key} className="flex justify-center py-2.5">
                        <span className="rounded-full bg-[#131E2B]/90 px-3 py-1 text-[10.5px] font-medium text-[#8FA2B7]">
                          {item.label}
                        </span>
                      </div>
                    );
                  }

                  const { msg, showSender } = item;
                  const isMine = msg.senderId === identity?.aweId;
                  const nameColor = NAME_COLORS[hashIndex(msg.senderId, NAME_COLORS.length)];
                  const isAudio = msg.attachment?.mimeType?.startsWith("audio/");

                  return (
                    <div
                      key={msg.id}
                      className={`group flex flex-col ${isMine ? "items-end" : "items-start"} ${showSender ? "mt-2.5" : "mt-0.5"}`}
                    >
                      <div className="relative max-w-[85%] sm:max-w-[68%]">
                        <div
                          onClick={e => {
                            e.stopPropagation();
                            if (!msg.deleted) setActiveMenuMsgId(activeMenuMsgId === msg.id ? null : msg.id);
                          }}
                          className={`cursor-pointer rounded-2xl px-3.5 py-2 text-[13.5px] leading-relaxed shadow-sm ${
                            isMine
                              ? "rounded-br-md bg-[#1D3247] text-[#F3F7FC]"
                              : "rounded-bl-md bg-[#141E2B] text-[#ECF1F7]"
                          } ${msg.deleted ? "italic text-[#6B8098]" : ""}`}
                        >
                          {!isMine && activeChannel.kind === "group" && showSender && !msg.deleted && (
                            <div className={`mb-0.5 text-[11px] font-semibold ${nameColor}`}>{msg.senderAlias}</div>
                          )}

                          {msg.replyTo && !msg.deleted && (
                            <div className="mb-1.5 rounded-lg border-l-2 border-[#DFC07A] bg-black/20 px-2.5 py-1 text-[11px]">
                              <div className="font-semibold text-[#DFC07A]">{msg.replyTo.senderAlias}</div>
                              <div className="truncate text-[#A7B7C8]">{msg.replyTo.body}</div>
                            </div>
                          )}

                          {msg.deleted ? (
                            <span>Message deleted</span>
                          ) : (
                            <>
                              <div>{msg.body}</div>
                              {msg.attachment &&
                                (isAudio ? (
                                  <VoiceNotePlayer fileId={msg.attachment.fileId} name={msg.attachment.name} />
                                ) : (
                                  <button
                                    type="button"
                                    onClick={e => {
                                      e.stopPropagation();
                                      void downloadFile(msg.attachment!.fileId, msg.attachment!.name);
                                    }}
                                    className="mt-2 flex items-center gap-2 rounded-xl bg-black/25 px-3 py-2 text-left text-xs text-[#DFC07A] hover:bg-black/40"
                                  >
                                    <FileIcon className="h-4 w-4 shrink-0" />
                                    <span className="truncate max-w-[190px]">{msg.attachment.name}</span>
                                    <Download className="h-3.5 w-3.5 shrink-0 opacity-75" />
                                  </button>
                                ))}
                            </>
                          )}

                          <div className={`mt-1 flex items-center justify-end gap-1 text-[10px] ${isMine ? "text-[#9AB4CE]" : "text-[#6B8098]"}`}>
                            {msg.verified && !msg.deleted && <ShieldCheck className="h-2.5 w-2.5 text-[#4EC49F]" />}
                            {msg.editedAt && !msg.deleted && <span>edited</span>}
                            <span>{formatTime(msg.createdAt)}</span>
                            {isMine && !msg.deleted &&
                              (msg.seenByOthers ? (
                                <CheckCheck className="h-3.5 w-3.5 text-[#4EC49F]" />
                              ) : (
                                <Check className="h-3 w-3" />
                              ))}
                          </div>
                        </div>

                        {/* Real Reactions Bar */}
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
                                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] transition-colors ${
                                  r.mine
                                    ? "bg-[#DFC07A]/25 text-[#F6E4B4] border border-[#DFC07A]/40"
                                    : "bg-[#141E2B] text-[#A7B7C8] border border-[#223042] hover:bg-[#1B2838]"
                                }`}
                              >
                                <span>{r.emoji}</span>
                                <span className="font-mono text-[10px]">{r.count}</span>
                              </button>
                            ))}
                          </div>
                        )}

                        {/* Quick Action Popover */}
                        <AnimatePresence>
                          {activeMenuMsgId === msg.id && !msg.deleted && (
                            <motion.div
                              initial={{ opacity: 0, scale: 0.94, y: 4 }}
                              animate={{ opacity: 1, scale: 1, y: 0 }}
                              exit={{ opacity: 0, scale: 0.94 }}
                              transition={{ duration: 0.12 }}
                              onClick={e => e.stopPropagation()}
                              className={`absolute z-20 mt-1 rounded-2xl border border-[#2B3C52] bg-[#121C29] p-2 shadow-xl ${
                                isMine ? "right-0" : "left-0"
                              }`}
                            >
                              <div className="flex items-center gap-1 border-b border-[#1E2C3D] pb-1.5 mb-1.5">
                                {QUICK_EMOJIS.map(em => (
                                  <button
                                    key={em}
                                    type="button"
                                    onClick={() => {
                                      void toggleReaction(activeChannel.id, msg.id, em);
                                      setActiveMenuMsgId(null);
                                    }}
                                    className="rounded-lg p-1 text-base hover:bg-[#1D2B3D] transition-transform hover:scale-110"
                                  >
                                    {em}
                                  </button>
                                ))}
                              </div>
                              <div className="flex items-center gap-1 text-xs">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReplyTo(msg);
                                    setEditingMsg(null);
                                    setActiveMenuMsgId(null);
                                  }}
                                  className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[#ECF1F7] hover:bg-[#1D2B3D]"
                                >
                                  <Reply className="h-3.5 w-3.5" /> Reply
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
                                    className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[#ECF1F7] hover:bg-[#1D2B3D]"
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
                                    className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-rose-400 hover:bg-[#1D2B3D]"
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

            {/* Reply / Edit Banner */}
            {(replyTo || editingMsg) && (
              <div className="flex items-center justify-between gap-3 border-t border-[#182433] bg-[#0F1722] px-4 py-2 text-xs">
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
                  className="text-[#7E92A8] hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* Emoji Picker */}
            <AnimatePresence>
              {emojiOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 6 }}
                  className="mx-4 mb-2 flex flex-wrap gap-1.5 rounded-2xl border border-[#243448] bg-[#111B27] p-2.5 max-w-sm shadow-lg"
                >
                  {PICKER_EMOJIS.map(em => (
                    <button
                      key={em}
                      type="button"
                      onClick={() => setDraft(d => d + em)}
                      className="rounded-lg p-1.5 text-lg hover:bg-[#1C2B3D]"
                    >
                      {em}
                    </button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>

            {/* Floating Composer */}
            <form onSubmit={handleSubmit} className="shrink-0 bg-transparent px-3 pb-3 pt-1 sm:px-5 sm:pb-4">
              <div className="flex items-center gap-2 rounded-full border border-[#223042] bg-[#101822] px-2 py-1.5 shadow-lg shadow-black/25">
                <input ref={fileInputRef} type="file" className="hidden" onChange={e => void handleFilePick(e.target.files)} />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#8FA2B7] hover:bg-[#1A2636] hover:text-white"
                  aria-label="Attach file"
                >
                  <Paperclip className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setEmojiOpen(v => !v)}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#8FA2B7] hover:bg-[#1A2636] hover:text-[#DFC07A]"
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
                    className="flex-1 min-w-0 bg-transparent py-1.5 text-sm text-[#ECF1F7] placeholder:text-[#6B8098] focus:outline-none"
                  />
                )}

                {draft.trim() || editingMsg ? (
                  <button
                    type="submit"
                    disabled={sending}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#DFC07A] text-[#0B1017] hover:bg-[#ECD294] disabled:opacity-50"
                    aria-label="Send"
                  >
                    <Send className="h-4 w-4" />
                  </button>
                ) : recording ? (
                  <button
                    type="button"
                    onClick={stopVoiceRecord}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-rose-500 text-white hover:bg-rose-400"
                    aria-label="Stop and send voice note"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void startVoiceRecord()}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#8FA2B7] hover:bg-[#1A2636] hover:text-[#4EC49F]"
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
            <div className="rounded-full bg-[#111B27]/90 px-4 py-1.5 text-xs text-[#8FA2B7]">
              Select a chat to start messaging
            </div>
          </div>
        )}
      </section>

      {/* Create Group / DM Modal */}
      <AnimatePresence>
        {newModal !== "none" && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4" onClick={() => setNewModal("none")}>
            <motion.form
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              onSubmit={handleCreateChannel}
              onClick={e => e.stopPropagation()}
              className="w-full max-w-sm rounded-2xl border border-[#2B3C52] bg-[#111924] p-6 space-y-4 shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-semibold text-[#F3F7FC]">
                  {newModal === "group" ? "New Group" : "New Private Chat"}
                </h2>
                <button type="button" onClick={() => setNewModal("none")} className="text-[#8FA2B7] hover:text-white">
                  <X className="h-4 w-4" />
                </button>
              </div>
              {newModal === "group" ? (
                <>
                  <input
                    required
                    value={newName}
                    onChange={e => setNewName(e.target.value)}
                    placeholder="Group name"
                    className="w-full rounded-xl border border-[#223042] bg-[#0A0F16] px-3.5 py-2.5 text-sm text-[#ECF1F7] focus:border-[#DFC07A] focus:outline-none"
                  />
                  <input
                    value={newDesc}
                    onChange={e => setNewDesc(e.target.value)}
                    placeholder="Description (optional)"
                    className="w-full rounded-xl border border-[#223042] bg-[#0A0F16] px-3.5 py-2.5 text-sm text-[#ECF1F7] focus:border-[#DFC07A] focus:outline-none"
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
                      className="w-full rounded-xl border border-[#223042] bg-[#0A0F16] px-3.5 py-2.5 font-mono text-sm text-[#ECF1F7] focus:border-[#DFC07A] focus:outline-none"
                    />
                  </div>
                  <div className="text-center text-[10px] text-[#7E92A8]">or pick from directory</div>
                  <select
                    value={dmPeer}
                    onChange={e => setDmPeer(e.target.value)}
                    className="w-full rounded-xl border border-[#223042] bg-[#0A0F16] px-3.5 py-2.5 text-sm text-[#ECF1F7]"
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
              <button
                type="submit"
                className="w-full rounded-xl bg-[#DFC07A] py-2.5 text-xs font-semibold text-[#0B1017] hover:bg-[#ECD294]"
              >
                Create
              </button>
            </motion.form>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
