import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  Ban,
  Bot,
  Check,
  Database,
  Download,
  FileCode2,
  HardDriveDownload,
  Play,
  Plus,
  RefreshCw,
  RotateCw,
  Server,
  ShieldCheck,
  Sliders,
  Square,
  Terminal,
  Trash2,
  Upload,
  Wifi,
  WifiOff,
  X
} from "lucide-react";
import { apiRequest } from "../../core/api";
import { useAwenet } from "../../context/AwenetContext";

export type ManagerSubTab = "bots" | "channels" | "vault" | "prefs";

interface ManagedChannel {
  id: string;
  name: string;
  kind: string;
  channelType: string;
  visibility: string;
  topic: string;
  rulesText: string;
  readOnly: boolean;
  bannedWords: string[];
  allowBots: boolean;
  welcomeMessage: string;
  slowModeSec: number;
  archived: boolean;
  memberCount: number;
  messageCount: number;
  botCount: number;
  banCount: number;
  myRole: string;
  canManage: boolean;
}

interface ManagedBot {
  id: string;
  ownerId: string;
  name: string;
  handle: string;
  description: string;
  tokenPrefix: string;
  commands: string[];
  runtimeType: string;
  status: string;
  scriptFilename: string;
  scriptSha256: string;
  targetNodeIds: string[];
  activeNodeId: string;
  onlineReplicaCount: number;
  lastHeartbeatAt: number;
  runsCount: number;
  enabled: boolean;
  channelIds: string[];
  rules: Array<{ triggerType: string; pattern: string; action: string; response: string }>;
  createdAt: number;
}

interface NetworkNodeOption {
  nodeId: string;
  clusterName: string;
  region: string;
  status: string;
  reputationScore: number;
  tier: string;
}

interface BotLogEntry {
  id: string;
  botId: string;
  botHandle?: string;
  channelId: string;
  nodeId: string;
  triggerText: string;
  actionSummary: string;
  status: string;
  latencyMs: number;
  createdAt: number;
}

interface MessengerPrefs {
  readReceipts: boolean;
  typingIndicators: boolean;
  offlineAutoCache: boolean;
  compactMode: boolean;
  soundEnabled: boolean;
  botHints: boolean;
}

interface ChannelBanEntry {
  aweId: string;
  alias: string;
  bannedBy: string;
  reason: string;
  createdAt: number;
}

const BOT_PRESETS: Array<{ label: string; filename: string; content: string }> = [
  {
    label: "Welcome Bot",
    filename: "welcome_guard.awescript",
    content: `// @name Welcome Guard
// @handle welcome_guard
// @description Greets members and shares channel info on AWENET servers
command("/ping", "Pong from {{node}}! Time: {{time}}")
command("/info", "Channel #{{channel}} has {{members}} members and {{messages}} messages. Host: {{node}}")
contains("hello", "Welcome {{user}}! Type /help to see active bot commands.")
`
  },
  {
    label: "Auto-Mod Guard",
    filename: "automod_shield.bot.json",
    content: JSON.stringify(
      {
        name: "AutoMod Shield",
        handle: "automod_shield",
        description: "Declarative spam & link guard running on mesh nodes",
        rules: [
          {
            triggerType: "command",
            pattern: "/ping",
            action: "reply",
            response: "AutoMod active on {{node}} · status: {{status}}"
          },
          {
            triggerType: "contains",
            pattern: "free-crypto-scam",
            action: "warn_delete",
            response: "Suspicious link removed automatically."
          },
          {
            triggerType: "command",
            pattern: "/rules",
            action: "pin_reply",
            response: "Keep #{{channel}} respectful and signed. Moderated by {{bot}}."
          }
        ]
      },
      null,
      2
    )
  },
  {
    label: "Poll Master",
    filename: "poll_master.awescript",
    content: `// @name Poll Master
// @handle poll_master
// @description Launches quick polls inside any channel
poll("/vote", "Should we deploy the next release today?", ["Yes, ship it", "Hold for tests", "Discuss"])
command("/status", "Poll Master ready on {{node}} with {{members}} members watching.")
`
  },
  {
    label: "Mesh Status Bot",
    filename: "mesh_status.bot.json",
    content: JSON.stringify(
      {
        name: "Mesh Status",
        handle: "mesh_status",
        description: "Monitors assigned AWENET server node health",
        rules: [
          {
            triggerType: "command",
            pattern: "/node",
            action: "reply",
            response: "Active server node: {{node}} · UTC {{time}} · channel #{{channel}}"
          },
          {
            triggerType: "command",
            pattern: "/echo",
            action: "reply",
            response: "[Echo via {{node}}] {{args}}"
          }
        ]
      },
      null,
      2
    )
  }
];

interface Props {
  initialTab?: ManagerSubTab;
  onClose?: () => void;
  onChannelUpdated?: () => void;
}

export const MessengerManagerPanel: React.FC<Props> = ({
  initialTab = "bots",
  onClose,
  onChannelUpdated
}) => {
  const {
    notify,
    networkOffline,
    pendingSyncCount,
    lastSyncedAt,
    cachedMessageCount,
    channels: liveChannels,
    docs,
    tasks,
    files,
    syncOfflineQueue,
    messengerSyncNonce
  } = useAwenet();

  const [tab, setTab] = useState<ManagerSubTab>(initialTab);
  const [loading, setLoading] = useState(true);
  const [channels, setChannels] = useState<ManagedChannel[]>([]);
  const [bots, setBots] = useState<ManagedBot[]>([]);
  const [nodes, setNodes] = useState<NetworkNodeOption[]>([]);
  const [recentLogs, setRecentLogs] = useState<BotLogEntry[]>([]);
  const [bookmarkCount, setBookmarkCount] = useState(0);
  const [blockCount, setBlockCount] = useState(0);
  const [prefs, setPrefs] = useState<MessengerPrefs>({
    readReceipts: true,
    typingIndicators: true,
    offlineAutoCache: true,
    compactMode: false,
    soundEnabled: true,
    botHints: true
  });

  // Bot File Deployer state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const reuploadInputRef = useRef<HTMLInputElement | null>(null);
  const [reuploadBotId, setReuploadBotId] = useState<string | null>(null);
  const [botFilename, setBotFilename] = useState("");
  const [botFileContent, setBotFileContent] = useState("");
  const [botName, setBotName] = useState("");
  const [botHandle, setBotHandle] = useState("");
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [selectedChannelIds, setSelectedChannelIds] = useState<string[]>([]);
  const [deploying, setDeploying] = useState(false);
  const [issuedToken, setIssuedToken] = useState<{ handle: string; token: string } | null>(null);

  // Bot Test Console & logs state
  const [testBotId, setTestBotId] = useState<string | null>(null);
  const [testCmd, setTestCmd] = useState("/ping");
  const [testOutput, setTestOutput] = useState<{
    matched: boolean;
    reply: string;
    action: string;
    nodeName: string;
    latencyMs: number;
  } | null>(null);
  const [selectedLogBotId, setSelectedLogBotId] = useState<string | null>(null);
  const [botLogs, setBotLogs] = useState<BotLogEntry[]>([]);

  // Channel Manager state
  const [editingChannelId, setEditingChannelId] = useState<string | null>(null);
  const [chDraft, setChDraft] = useState<{
    topic: string;
    rulesText: string;
    welcomeMessage: string;
    readOnly: boolean;
    allowBots: boolean;
    slowModeSec: number;
    bannedWords: string[];
  } | null>(null);
  const [newBannedWord, setNewBannedWord] = useState("");
  const [chBans, setChBans] = useState<ChannelBanEntry[]>([]);
  const [banInputId, setBanInputId] = useState("");
  const [banReason, setBanReason] = useState("");
  const [savingChannel, setSavingChannel] = useState(false);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{
        channels: ManagedChannel[];
        bots: ManagedBot[];
        nodes: NetworkNodeOption[];
        recentLogs: BotLogEntry[];
        preferences: MessengerPrefs;
        bookmarkCount: number;
        blockCount: number;
      }>("GET", "/api/messenger/manager/overview");
      setChannels(res.channels);
      setBots(res.bots);
      setNodes(res.nodes);
      setRecentLogs(res.recentLogs);
      setPrefs(res.preferences);
      setBookmarkCount(res.bookmarkCount);
      setBlockCount(res.blockCount);
      if (!testBotId && res.bots.length > 0) setTestBotId(res.bots[0].id);
      if (!editingChannelId) {
        const firstManageable = res.channels.find(c => c.canManage) || res.channels[0];
        if (firstManageable) {
          setEditingChannelId(firstManageable.id);
          setChDraft({
            topic: firstManageable.topic,
            rulesText: firstManageable.rulesText,
            welcomeMessage: firstManageable.welcomeMessage,
            readOnly: firstManageable.readOnly,
            allowBots: firstManageable.allowBots,
            slowModeSec: firstManageable.slowModeSec,
            bannedWords: firstManageable.bannedWords
          });
        }
      }
    } catch {
      // Offline fallback: stay usable with cached channels
    } finally {
      setLoading(false);
    }
  }, [editingChannelId, testBotId]);

  useEffect(() => {
    void loadOverview();
  }, [messengerSyncNonce]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!editingChannelId) return;
    const ch = channels.find(c => c.id === editingChannelId);
    if (!ch || !ch.canManage) {
      setChBans([]);
      return;
    }
    apiRequest<{ bans: ChannelBanEntry[] }>("GET", `/api/messenger/channels/${encodeURIComponent(editingChannelId)}/bans`)
      .then(r => setChBans(r.bans))
      .catch(() => setChBans([]));
  }, [editingChannelId, channels]);

  const handleFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 65536) {
      notify("Bot file exceeds 64 KB limit.");
      return;
    }
    const text = await file.text();
    setBotFilename(file.name);
    setBotFileContent(text);
    const cleanHandle = file.name
      .replace(/\.(bot\.json|awe\.bot|json|awescript|js|txt)$/i, "")
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, "_")
      .slice(0, 32);
    if (!botHandle && cleanHandle.length >= 3) setBotHandle(cleanHandle);
    if (!botName) setBotName(cleanHandle.replace(/_/g, " ").replace(/\b\w/g, m => m.toUpperCase()));
    notify(`Loaded bot file "${file.name}" — choose servers & deploy.`);
    e.target.value = "";
  };

  const handleReuploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !reuploadBotId) return;
    const text = await file.text();
    try {
      await apiRequest("POST", `/api/messenger/bots/${encodeURIComponent(reuploadBotId)}/reupload`, {
        filename: file.name,
        content: text
      });
      notify(`Updated bot file from "${file.name}".`);
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to update bot file.");
    } finally {
      setReuploadBotId(null);
      e.target.value = "";
    }
  };

  const handleDeployBot = async () => {
    if (!botFileContent.trim()) {
      notify("Pick a bot file or select a preset template first.");
      return;
    }
    setDeploying(true);
    try {
      const res = await apiRequest<{
        id: string;
        bot: ManagedBot;
        oneTimeBotToken: string;
        activeNode: { nodeName: string };
      }>("POST", "/api/messenger/bots/deploy-file", {
        filename: botFilename || "custom_bot.bot.json",
        content: botFileContent,
        ...(botName.trim().length >= 2 ? { name: botName.trim() } : {}),
        ...(botHandle.trim().length >= 3 ? { handle: botHandle.trim().toLowerCase() } : {}),
        targetNodeIds: selectedNodeIds,
        channelIds: selectedChannelIds
      });
      setIssuedToken({ handle: res.bot.handle, token: res.oneTimeBotToken });
      setTestBotId(res.id);
      setBotFilename("");
      setBotFileContent("");
      setBotName("");
      setBotHandle("");
      setSelectedChannelIds([]);
      notify(`Bot @${res.bot.handle} deployed on ${res.activeNode.nodeName}`);
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not deploy bot file.");
    } finally {
      setDeploying(false);
    }
  };

  const handleBotAction = async (botId: string, action: "start" | "stop" | "restart" | "failover" | "test") => {
    try {
      const res = await apiRequest<{
        testResult?: { matched: boolean; reply: string; action: string; nodeName: string; latencyMs: number };
        failover?: { nodeName: string };
      }>("POST", `/api/messenger/bots/${encodeURIComponent(botId)}/action`, {
        action,
        ...(action === "test" ? { command: testCmd } : {})
      });
      if (action === "test" && res.testResult) {
        setTestOutput(res.testResult);
      } else if (action === "failover" && res.failover) {
        notify(`Failover complete → now running on ${res.failover.nodeName}`);
      } else {
        notify(`Bot action "${action}" applied.`);
      }
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : `Bot action "${action}" failed.`);
    }
  };

  const toggleBotNode = async (bot: ManagedBot, nodeId: string) => {
    const next = bot.targetNodeIds.includes(nodeId)
      ? bot.targetNodeIds.filter(id => id !== nodeId)
      : [...bot.targetNodeIds, nodeId];
    try {
      await apiRequest("PATCH", `/api/messenger/bots/${encodeURIComponent(bot.id)}`, { targetNodeIds: next });
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to update bot servers.");
    }
  };

  const toggleBotChannel = async (bot: ManagedBot, channelId: string) => {
    const attached = bot.channelIds.includes(channelId);
    try {
      if (attached) {
        await apiRequest("DELETE", `/api/messenger/bots/${encodeURIComponent(bot.id)}/channels/${encodeURIComponent(channelId)}`);
      } else {
        await apiRequest("POST", `/api/messenger/bots/${encodeURIComponent(bot.id)}/channels`, { channelId });
      }
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to update bot channels.");
    }
  };

  const handleDeleteBot = async (botId: string, handle: string) => {
    try {
      await apiRequest("DELETE", `/api/messenger/bots/${encodeURIComponent(botId)}`);
      notify(`Removed bot @${handle}`);
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to delete bot.");
    }
  };

  const handleLoadBotLogs = async (botId: string) => {
    setSelectedLogBotId(botId);
    try {
      const res = await apiRequest<{ logs: BotLogEntry[] }>("GET", `/api/messenger/bots/${encodeURIComponent(botId)}/logs`);
      setBotLogs(res.logs);
    } catch {
      setBotLogs([]);
    }
  };

  const selectChannelForEdit = (ch: ManagedChannel) => {
    setEditingChannelId(ch.id);
    setChDraft({
      topic: ch.topic,
      rulesText: ch.rulesText,
      welcomeMessage: ch.welcomeMessage,
      readOnly: ch.readOnly,
      allowBots: ch.allowBots,
      slowModeSec: ch.slowModeSec,
      bannedWords: ch.bannedWords
    });
  };

  const handleSaveChannel = async () => {
    if (!editingChannelId || !chDraft) return;
    setSavingChannel(true);
    try {
      await apiRequest("PATCH", `/api/messenger/channels/${encodeURIComponent(editingChannelId)}/settings`, chDraft);
      notify("Channel settings & moderation rules saved.");
      await loadOverview();
      onChannelUpdated?.();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not save channel settings.");
    } finally {
      setSavingChannel(false);
    }
  };

  const handleBanUser = async () => {
    if (!editingChannelId || !banInputId.trim()) return;
    try {
      await apiRequest("POST", `/api/messenger/channels/${encodeURIComponent(editingChannelId)}/ban`, {
        aweId: banInputId.trim(),
        reason: banReason.trim()
      });
      setBanInputId("");
      setBanReason("");
      notify("User banned from channel.");
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not ban user.");
    }
  };

  const handleUnbanUser = async (aweId: string) => {
    if (!editingChannelId) return;
    try {
      await apiRequest("DELETE", `/api/messenger/channels/${encodeURIComponent(editingChannelId)}/ban/${encodeURIComponent(aweId)}`);
      notify("User unbanned.");
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not unban user.");
    }
  };

  const handleTogglePref = async (key: keyof MessengerPrefs) => {
    const next = { ...prefs, [key]: !prefs[key] };
    setPrefs(next);
    try {
      await apiRequest("PUT", "/api/messenger/preferences", { [key]: next[key] });
      notify("Messenger preference updated.");
    } catch {
      notify("Saved locally — will sync when online.");
    }
  };

  const handleExportBackup = async () => {
    try {
      const data = await apiRequest<Record<string, unknown>>("GET", "/api/messenger/export");
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `awenet-messenger-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      notify("Messenger backup exported safely.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Export failed while offline.");
    }
  };

  const activeEditChannel = channels.find(c => c.id === editingChannelId) || null;
  const onlineNodeCount = nodes.filter(n => n.status === "online").length;

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#0A0F16] text-[#ECE4D3]">
      {/* Top Bar */}
      <div className="px-4 py-3 border-b border-[#243040] bg-[#0D141D] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#DFC07A]/15 border border-[#DFC07A]/40 flex items-center justify-center text-[#DFC07A]">
            <ShieldCheck size={16} />
          </div>
          <div>
            <h2 className="text-sm font-semibold tracking-wide text-[#F3ECE0]">
              Messenger Manager
            </h2>
            <p className="text-[11px] text-[#8E9BAF]">
              Personal controls · Server-hosted bots · Always-available offline vault
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex bg-[#0A0F16] border border-[#243040] rounded-lg p-0.5 text-[11px]">
            {(
              [
                { id: "bots", label: "Bots & Servers", icon: Bot },
                { id: "channels", label: "My Channels", icon: ShieldCheck },
                { id: "vault", label: "Offline Vault", icon: Database },
                { id: "prefs", label: "Preferences", icon: Sliders }
              ] as const
            ).map(item => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setTab(item.id)}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md transition ${
                    active ? "bg-[#DFC07A] text-[#0A0F16] font-semibold" : "text-[#A7B2C3] hover:text-white"
                  }`}
                >
                  <Icon size={12} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
          <button
            onClick={() => void loadOverview()}
            title="Refresh"
            className="p-2 rounded-lg bg-[#111924] border border-[#243040] text-[#A7B2C3] hover:text-[#DFC07A]"
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
          </button>
          {onClose && (
            <button
              onClick={onClose}
              className="px-2.5 py-1.5 rounded-lg bg-[#111924] border border-[#243040] text-[11px] text-[#D7DFEC] hover:border-[#DFC07A]/50"
            >
              Back to Chats
            </button>
          )}
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".json,.bot,.awescript,.js,.txt,.awe"
        className="hidden"
        onChange={e => void handleFilePicked(e)}
      />
      <input
        ref={reuploadInputRef}
        type="file"
        accept=".json,.bot,.awescript,.js,.txt,.awe"
        className="hidden"
        onChange={e => void handleReuploadFile(e)}
      />

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* ======================== BOTS & SERVERS TAB ======================== */}
        {tab === "bots" && (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            {/* Left: Bot File Uploader & Server Fleet Deployment */}
            <div className="xl:col-span-5 space-y-4">
              <div className="rounded-xl border border-[#243040] bg-[#0D141D] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <FileCode2 size={15} className="text-[#DFC07A]" />
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#F3ECE0]">
                      Deploy Bot from File
                    </h3>
                  </div>
                  <span className="text-[10px] text-[#4EC49F] bg-[#4EC49F]/10 border border-[#4EC49F]/30 px-2 py-0.5 rounded">
                    Safe Declarative Engine
                  </span>
                </div>
                <p className="text-[11px] text-[#8E9BAF] leading-relaxed">
                  Select a <code className="text-[#DFC07A]">.bot.json</code>, <code className="text-[#DFC07A]">.awe.bot</code>, <code className="text-[#DFC07A]">.awescript</code>, or <code className="text-[#DFC07A]">.js/.txt</code> rule file to deploy a bot onto AWENET network servers. Files are SHA-256 verified and executed strictly as declarative rules.
                </p>

                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full py-3.5 px-3 rounded-lg border border-dashed border-[#DFC07A]/45 bg-[#111924] hover:border-[#DFC07A] transition flex flex-col items-center justify-center gap-1 text-center"
                >
                  <Upload size={16} className="text-[#DFC07A]" />
                  <span className="text-xs font-medium text-[#F3ECE0]">
                    {botFilename ? `Loaded: ${botFilename}` : "Choose Bot File from Device"}
                  </span>
                  <span className="text-[10px] text-[#8E9BAF]">Max 64 KB · Zero arbitrary code execution</span>
                </button>

                {/* Quick Presets */}
                <div className="space-y-1.5">
                  <div className="text-[10px] uppercase tracking-wider text-[#8E9BAF]">Or load a starter template</div>
                  <div className="flex flex-wrap gap-1.5">
                    {BOT_PRESETS.map(p => (
                      <button
                        key={p.filename}
                        onClick={() => {
                          setBotFilename(p.filename);
                          setBotFileContent(p.content);
                          setBotName(p.label);
                          setBotHandle(p.filename.split(".")[0]);
                        }}
                        className="px-2 py-1 rounded bg-[#111924] border border-[#2C394B] hover:border-[#DFC07A]/60 text-[11px] text-[#D7DFEC]"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Metadata */}
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={botName}
                    onChange={e => setBotName(e.target.value)}
                    placeholder="Bot display name"
                    className="px-2.5 py-2 rounded-lg bg-[#0A0F16] border border-[#243040] text-xs text-[#F3ECE0] focus:border-[#DFC07A] outline-none"
                  />
                  <input
                    value={botHandle}
                    onChange={e => setBotHandle(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""))}
                    placeholder="bot_handle"
                    className="px-2.5 py-2 rounded-lg bg-[#0A0F16] border border-[#243040] text-xs text-[#F3ECE0] font-mono focus:border-[#DFC07A] outline-none"
                  />
                </div>

                {/* Rule file preview/editor */}
                <textarea
                  value={botFileContent}
                  onChange={e => setBotFileContent(e.target.value)}
                  rows={6}
                  placeholder={`command("/ping", "Pong from {{node}}!")\npoll("/vote", "Ship now?", ["Yes", "No"])`}
                  className="w-full p-2.5 rounded-lg bg-[#0A0F16] border border-[#243040] text-[11px] font-mono text-[#D7DFEC] focus:border-[#DFC07A] outline-none resize-y"
                />

                {/* Server node selector */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-[#8E9BAF]">
                    <span>Target Network Servers ({onlineNodeCount} online)</span>
                    <span className="text-[#4EC49F]">Auto-failover enabled</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                    {nodes.length === 0 ? (
                      <span className="text-[11px] text-[#8E9BAF]">No registered nodes — will use Local Mesh Relay automatically.</span>
                    ) : (
                      nodes.map(n => {
                        const selected = selectedNodeIds.includes(n.nodeId);
                        const online = n.status === "online";
                        return (
                          <button
                            key={n.nodeId}
                            type="button"
                            onClick={() =>
                              setSelectedNodeIds(prev =>
                                prev.includes(n.nodeId) ? prev.filter(x => x !== n.nodeId) : [...prev, n.nodeId]
                              )
                            }
                            className={`px-2 py-1 rounded border text-[10px] flex items-center gap-1 transition ${
                              selected
                                ? "bg-[#DFC07A]/20 border-[#DFC07A] text-[#DFC07A]"
                                : "bg-[#111924] border-[#2C394B] text-[#A7B2C3]"
                            }`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full ${online ? "bg-[#4EC49F]" : "bg-[#8E9BAF]"}`} />
                            <span>{n.clusterName}</span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Channel binding selector */}
                <div className="space-y-1.5">
                  <div className="text-[10px] uppercase tracking-wider text-[#8E9BAF]">Install in Channels</div>
                  <div className="flex flex-wrap gap-1.5 max-h-20 overflow-y-auto">
                    {channels.map(ch => {
                      const active = selectedChannelIds.includes(ch.id);
                      return (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() =>
                            setSelectedChannelIds(prev =>
                              prev.includes(ch.id) ? prev.filter(x => x !== ch.id) : [...prev, ch.id]
                            )
                          }
                          className={`px-2 py-1 rounded border text-[10px] transition ${
                            active
                              ? "bg-[#4EC49F]/20 border-[#4EC49F] text-[#4EC49F]"
                              : "bg-[#111924] border-[#2C394B] text-[#A7B2C3]"
                          }`}
                        >
                          #{ch.name}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <button
                  onClick={() => void handleDeployBot()}
                  disabled={deploying || !botFileContent.trim()}
                  className="w-full py-2.5 rounded-lg bg-[#DFC07A] hover:bg-[#E7CC8F] disabled:opacity-50 text-[#0A0F16] font-semibold text-xs flex items-center justify-center gap-1.5 transition"
                >
                  <Server size={14} />
                  <span>{deploying ? "Deploying to Server..." : "Deploy Bot to Network Servers"}</span>
                </button>

                {issuedToken && (
                  <div className="p-2.5 rounded-lg bg-[#4EC49F]/10 border border-[#4EC49F]/40 text-[11px] space-y-1">
                    <div className="flex items-center justify-between font-semibold text-[#4EC49F]">
                      <span>One-time token for @{issuedToken.handle}</span>
                      <button onClick={() => setIssuedToken(null)}><X size={12} /></button>
                    </div>
                    <code className="block break-all text-[10px] bg-[#0A0F16] p-1.5 rounded text-[#F3ECE0]">{issuedToken.token}</code>
                  </div>
                )}
              </div>

              {/* Dry-Run Test Console */}
              <div className="rounded-xl border border-[#243040] bg-[#0D141D] p-4 space-y-2.5">
                <div className="flex items-center gap-2">
                  <Terminal size={14} className="text-[#4EC49F]" />
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#F3ECE0]">
                    Live Test Console
                  </h3>
                </div>
                <div className="flex gap-2">
                  <select
                    value={testBotId || ""}
                    onChange={e => setTestBotId(e.target.value)}
                    className="px-2 py-1.5 rounded-lg bg-[#0A0F16] border border-[#243040] text-xs text-[#F3ECE0] outline-none"
                  >
                    <option value="">Select bot</option>
                    {bots.map(b => (
                      <option key={b.id} value={b.id}>@{b.handle}</option>
                    ))}
                  </select>
                  <input
                    value={testCmd}
                    onChange={e => setTestCmd(e.target.value)}
                    placeholder="/ping or message..."
                    className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#0A0F16] border border-[#243040] text-xs font-mono text-[#F3ECE0] outline-none"
                  />
                  <button
                    onClick={() => testBotId && void handleBotAction(testBotId, "test")}
                    disabled={!testBotId}
                    className="px-3 py-1.5 rounded-lg bg-[#4EC49F] disabled:opacity-40 text-[#0A0F16] font-semibold text-xs"
                  >
                    Run
                  </button>
                </div>
                {testOutput && (
                  <div className="p-2.5 rounded-lg bg-[#0A0F16] border border-[#243040] text-[11px] font-mono space-y-1">
                    <div className="flex items-center justify-between text-[10px] text-[#8E9BAF]">
                      <span>Node: {testOutput.nodeName}</span>
                      <span className={testOutput.matched ? "text-[#4EC49F]" : "text-[#DFC07A]"}>
                        {testOutput.action} · {testOutput.latencyMs}ms
                      </span>
                    </div>
                    <div className="text-[#F3ECE0] whitespace-pre-wrap">{testOutput.reply}</div>
                  </div>
                )}
              </div>
            </div>

            {/* Right: Active Bot Fleet & Logs */}
            <div className="xl:col-span-7 space-y-4">
              <div className="rounded-xl border border-[#243040] bg-[#0D141D] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Bot size={15} className="text-[#DFC07A]" />
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#F3ECE0]">
                      Your Bot Fleet ({bots.length})
                    </h3>
                  </div>
                  <span className="text-[11px] text-[#8E9BAF]">
                    {bots.filter(b => b.enabled && b.status === "running").length} running
                  </span>
                </div>

                {bots.length === 0 ? (
                  <div className="py-10 text-center text-xs text-[#8E9BAF] border border-dashed border-[#243040] rounded-lg">
                    No bots deployed yet. Choose a file or starter template on the left to deploy your first server-hosted bot.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {bots.map(bot => {
                      const running = bot.enabled && bot.status === "running";
                      return (
                        <div key={bot.id} className="p-3.5 rounded-lg bg-[#111924] border border-[#243040] space-y-2.5">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <div className="flex items-center gap-2">
                                <span className={`w-2 h-2 rounded-full ${running ? "bg-[#4EC49F]" : "bg-[#8E9BAF]"}`} />
                                <span className="text-sm font-semibold text-[#F3ECE0]">{bot.name}</span>
                                <span className="text-[11px] font-mono text-[#DFC07A]">@{bot.handle}</span>
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#0A0F16] border border-[#243040] text-[#8E9BAF]">
                                  {bot.runtimeType}
                                </span>
                              </div>
                              <p className="text-[11px] text-[#8E9BAF] mt-0.5">{bot.description}</p>
                            </div>

                            <div className="flex items-center gap-1">
                              <button
                                onClick={() => void handleBotAction(bot.id, running ? "stop" : "start")}
                                title={running ? "Stop bot" : "Start bot"}
                                className="p-1.5 rounded bg-[#0A0F16] border border-[#2C394B] text-[#D7DFEC] hover:border-[#DFC07A]"
                              >
                                {running ? <Square size={12} /> : <Play size={12} />}
                              </button>
                              <button
                                onClick={() => void handleBotAction(bot.id, "restart")}
                                title="Restart"
                                className="p-1.5 rounded bg-[#0A0F16] border border-[#2C394B] text-[#D7DFEC] hover:border-[#DFC07A]"
                              >
                                <RotateCw size={12} />
                              </button>
                              <button
                                onClick={() => void handleBotAction(bot.id, "failover")}
                                title="Failover to next node"
                                className="p-1.5 rounded bg-[#0A0F16] border border-[#2C394B] text-[#4EC49F] hover:border-[#4EC49F]"
                              >
                                <Server size={12} />
                              </button>
                              <button
                                onClick={() => {
                                  setReuploadBotId(bot.id);
                                  reuploadInputRef.current?.click();
                                }}
                                title="Upload new bot file version"
                                className="p-1.5 rounded bg-[#0A0F16] border border-[#2C394B] text-[#DFC07A] hover:border-[#DFC07A]"
                              >
                                <Upload size={12} />
                              </button>
                              <button
                                onClick={() => void handleLoadBotLogs(bot.id)}
                                title="View execution logs"
                                className="p-1.5 rounded bg-[#0A0F16] border border-[#2C394B] text-[#A7B2C3] hover:text-white"
                              >
                                <Activity size={12} />
                              </button>
                              <button
                                onClick={() => void handleDeleteBot(bot.id, bot.handle)}
                                title="Delete bot"
                                className="p-1.5 rounded bg-[#0A0F16] border border-[#2C394B] text-rose-400 hover:border-rose-400"
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>
                          </div>

                          {/* Status strip */}
                          <div className="flex flex-wrap items-center gap-3 text-[10px] text-[#A7B2C3] font-mono">
                            <span>Host: <strong className="text-[#4EC49F]">{bot.activeNodeId || "local-mesh-relay"}</strong></span>
                            <span>Replicas: {bot.onlineReplicaCount}/{Math.max(1, bot.targetNodeIds.length)}</span>
                            <span>Runs: {bot.runsCount}</span>
                            {bot.scriptSha256 && <span>SHA-256: {bot.scriptSha256.slice(0, 12)}…</span>}
                            {bot.scriptFilename && <span>File: {bot.scriptFilename}</span>}
                          </div>

                          {/* Commands */}
                          {bot.commands.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {bot.commands.map(cmd => (
                                <button
                                  key={cmd}
                                  onClick={() => {
                                    setTestBotId(bot.id);
                                    setTestCmd(cmd);
                                  }}
                                  className="px-1.5 py-0.5 rounded bg-[#0A0F16] border border-[#2C394B] text-[10px] font-mono text-[#DFC07A] hover:border-[#DFC07A]"
                                >
                                  {cmd}
                                </button>
                              ))}
                            </div>
                          )}

                          {/* Assign Nodes */}
                          {nodes.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-[#243040]/70">
                              <span className="text-[10px] text-[#8E9BAF] mr-1">Servers:</span>
                              {nodes.map(n => {
                                const assigned = bot.targetNodeIds.includes(n.nodeId);
                                return (
                                  <button
                                    key={n.nodeId}
                                    onClick={() => void toggleBotNode(bot, n.nodeId)}
                                    className={`px-1.5 py-0.5 rounded border text-[10px] ${
                                      assigned
                                        ? "bg-[#DFC07A]/15 border-[#DFC07A]/60 text-[#DFC07A]"
                                        : "bg-[#0A0F16] border-[#243040] text-[#8E9BAF]"
                                    }`}
                                  >
                                    {n.clusterName}
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          {/* Assign Channels */}
                          {channels.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1">
                              <span className="text-[10px] text-[#8E9BAF] mr-1">Channels:</span>
                              {channels.slice(0, 12).map(ch => {
                                const installed = bot.channelIds.includes(ch.id);
                                return (
                                  <button
                                    key={ch.id}
                                    onClick={() => void toggleBotChannel(bot, ch.id)}
                                    className={`px-1.5 py-0.5 rounded border text-[10px] ${
                                      installed
                                        ? "bg-[#4EC49F]/15 border-[#4EC49F]/60 text-[#4EC49F]"
                                        : "bg-[#0A0F16] border-[#243040] text-[#8E9BAF]"
                                    }`}
                                  >
                                    #{ch.name}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Execution Logs */}
              <div className="rounded-xl border border-[#243040] bg-[#0D141D] p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Activity size={14} className="text-[#DFC07A]" />
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#F3ECE0]">
                      {selectedLogBotId ? "Selected Bot Logs" : "Recent Bot Execution Logs"}
                    </h3>
                  </div>
                  {selectedLogBotId && (
                    <button
                      onClick={() => setSelectedLogBotId(null)}
                      className="text-[10px] text-[#DFC07A] hover:underline"
                    >
                      Show all bots
                    </button>
                  )}
                </div>
                <div className="max-h-52 overflow-y-auto space-y-1.5">
                  {(selectedLogBotId ? botLogs : recentLogs).length === 0 ? (
                    <div className="text-[11px] text-[#8E9BAF] py-4 text-center">No bot execution events yet.</div>
                  ) : (
                    (selectedLogBotId ? botLogs : recentLogs).map(l => (
                      <div key={l.id} className="p-2 rounded bg-[#0A0F16] border border-[#243040] flex items-start justify-between gap-2 text-[11px]">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 font-mono text-[10px]">
                            {l.botHandle && <span className="text-[#DFC07A]">@{l.botHandle}</span>}
                            <span className="text-[#4EC49F]">{l.nodeId.slice(-8)}</span>
                            <span className="text-[#8E9BAF]">{l.latencyMs}ms</span>
                          </div>
                          <div className="text-[#D7DFEC] truncate">{l.triggerText} → {l.actionSummary}</div>
                        </div>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded shrink-0 ${
                            l.status === "ok"
                              ? "bg-[#4EC49F]/15 text-[#4EC49F]"
                              : l.status === "failover"
                              ? "bg-[#DFC07A]/20 text-[#DFC07A]"
                              : "bg-rose-500/20 text-rose-300"
                          }`}
                        >
                          {l.status}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ======================== MY CHANNELS & MODERATION TAB ======================== */}
        {tab === "channels" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-4 rounded-xl border border-[#243040] bg-[#0D141D] p-3 space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#F3ECE0] px-1">
                Channels ({channels.length})
              </h3>
              <div className="space-y-1.5 max-h-[520px] overflow-y-auto">
                {channels.map(ch => {
                  const selected = editingChannelId === ch.id;
                  return (
                    <button
                      key={ch.id}
                      onClick={() => selectChannelForEdit(ch)}
                      className={`w-full text-left p-2.5 rounded-lg border transition ${
                        selected
                          ? "bg-[#111924] border-[#DFC07A] text-[#F3ECE0]"
                          : "bg-[#0A0F16] border-[#243040] text-[#A7B2C3] hover:border-[#3B485A]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold truncate">#{ch.name}</span>
                        <span className="text-[10px] uppercase text-[#DFC07A]">{ch.myRole}</span>
                      </div>
                      <div className="text-[10px] text-[#8E9BAF] mt-0.5 flex items-center gap-2">
                        <span>{ch.memberCount} members</span>
                        <span>{ch.botCount} bots</span>
                        {ch.readOnly && <span className="text-[#DFC07A]">Read-only</span>}
                        {ch.banCount > 0 && <span className="text-rose-400">{ch.banCount} banned</span>}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="lg:col-span-8 rounded-xl border border-[#243040] bg-[#0D141D] p-4 space-y-4">
              {!activeEditChannel || !chDraft ? (
                <div className="text-xs text-[#8E9BAF] py-10 text-center">Select a channel to manage rules, moderation, and bots.</div>
              ) : (
                <>
                  <div className="flex items-center justify-between border-b border-[#243040] pb-3">
                    <div>
                      <h3 className="text-sm font-semibold text-[#F3ECE0]">#{activeEditChannel.name}</h3>
                      <p className="text-[11px] text-[#8E9BAF]">
                        Role: <span className="text-[#DFC07A] uppercase">{activeEditChannel.myRole}</span> · {activeEditChannel.messageCount} messages
                      </p>
                    </div>
                    {activeEditChannel.canManage && (
                      <button
                        onClick={() => void handleSaveChannel()}
                        disabled={savingChannel}
                        className="px-3.5 py-1.5 rounded-lg bg-[#DFC07A] text-[#0A0F16] font-semibold text-xs flex items-center gap-1.5 disabled:opacity-50"
                      >
                        <Check size={13} />
                        <span>{savingChannel ? "Saving..." : "Save Channel Controls"}</span>
                      </button>
                    )}
                  </div>

                  {!activeEditChannel.canManage && (
                    <div className="p-2.5 rounded-lg bg-[#111924] border border-[#243040] text-[11px] text-[#8E9BAF]">
                      Read-only view — only channel owners, admins, or moderators can edit these rules.
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <label className="space-y-1">
                      <span className="text-[10px] uppercase tracking-wider text-[#8E9BAF]">Topic</span>
                      <input
                        disabled={!activeEditChannel.canManage}
                        value={chDraft.topic}
                        onChange={e => setChDraft({ ...chDraft, topic: e.target.value })}
                        className="w-full px-2.5 py-2 rounded-lg bg-[#0A0F16] border border-[#243040] text-xs text-[#F3ECE0] disabled:opacity-60"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] uppercase tracking-wider text-[#8E9BAF]">Slow Mode (seconds, 0–300)</span>
                      <input
                        type="number"
                        min={0}
                        max={300}
                        disabled={!activeEditChannel.canManage}
                        value={chDraft.slowModeSec}
                        onChange={e => setChDraft({ ...chDraft, slowModeSec: Math.max(0, Math.min(300, Number(e.target.value) || 0)) })}
                        className="w-full px-2.5 py-2 rounded-lg bg-[#0A0F16] border border-[#243040] text-xs text-[#F3ECE0] disabled:opacity-60"
                      />
                    </label>
                  </div>

                  <label className="block space-y-1">
                    <span className="text-[10px] uppercase tracking-wider text-[#8E9BAF]">Channel Rules</span>
                    <textarea
                      rows={3}
                      disabled={!activeEditChannel.canManage}
                      value={chDraft.rulesText}
                      onChange={e => setChDraft({ ...chDraft, rulesText: e.target.value })}
                      placeholder="Write community guidelines and expectations..."
                      className="w-full p-2.5 rounded-lg bg-[#0A0F16] border border-[#243040] text-xs text-[#F3ECE0] disabled:opacity-60"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-[10px] uppercase tracking-wider text-[#8E9BAF]">Welcome Message</span>
                    <input
                      disabled={!activeEditChannel.canManage}
                      value={chDraft.welcomeMessage}
                      onChange={e => setChDraft({ ...chDraft, welcomeMessage: e.target.value })}
                      placeholder="Welcome to the channel!"
                      className="w-full px-2.5 py-2 rounded-lg bg-[#0A0F16] border border-[#243040] text-xs text-[#F3ECE0] disabled:opacity-60"
                    />
                  </label>

                  <div className="flex flex-wrap gap-3">
                    <label className="flex items-center gap-2 text-xs text-[#D7DFEC] cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={!activeEditChannel.canManage}
                        checked={chDraft.readOnly}
                        onChange={e => setChDraft({ ...chDraft, readOnly: e.target.checked })}
                      />
                      <span>Read-only announcement mode</span>
                    </label>
                    <label className="flex items-center gap-2 text-xs text-[#D7DFEC] cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={!activeEditChannel.canManage}
                        checked={chDraft.allowBots}
                        onChange={e => setChDraft({ ...chDraft, allowBots: e.target.checked })}
                      />
                      <span>Allow server-hosted bots in this channel</span>
                    </label>
                  </div>

                  {/* Banned words filter */}
                  <div className="space-y-2 pt-2 border-t border-[#243040]">
                    <span className="text-[10px] uppercase tracking-wider text-[#8E9BAF]">Auto-Mod Blocked Words</span>
                    {activeEditChannel.canManage && (
                      <div className="flex gap-2">
                        <input
                          value={newBannedWord}
                          onChange={e => setNewBannedWord(e.target.value)}
                          onKeyDown={e => {
                            if (e.key === "Enter" && newBannedWord.trim()) {
                              e.preventDefault();
                              const w = newBannedWord.trim().toLowerCase();
                              if (!chDraft.bannedWords.includes(w)) {
                                setChDraft({ ...chDraft, bannedWords: [...chDraft.bannedWords, w] });
                              }
                              setNewBannedWord("");
                            }
                          }}
                          placeholder="Add blocked word..."
                          className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#0A0F16] border border-[#243040] text-xs text-[#F3ECE0]"
                        />
                        <button
                          onClick={() => {
                            const w = newBannedWord.trim().toLowerCase();
                            if (w && !chDraft.bannedWords.includes(w)) {
                              setChDraft({ ...chDraft, bannedWords: [...chDraft.bannedWords, w] });
                            }
                            setNewBannedWord("");
                          }}
                          className="px-3 py-1.5 rounded-lg bg-[#111924] border border-[#2C394B] text-xs text-[#DFC07A] flex items-center gap-1"
                        >
                          <Plus size={12} /> Add
                        </button>
                      </div>
                    )}
                    <div className="flex flex-wrap gap-1.5">
                      {chDraft.bannedWords.length === 0 ? (
                        <span className="text-[11px] text-[#8E9BAF]">No blocked words configured.</span>
                      ) : (
                        chDraft.bannedWords.map(w => (
                          <span key={w} className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/15 border border-rose-500/30 text-[11px] text-rose-300">
                            {w}
                            {activeEditChannel.canManage && (
                              <button onClick={() => setChDraft({ ...chDraft, bannedWords: chDraft.bannedWords.filter(x => x !== w) })}>
                                <X size={10} />
                              </button>
                            )}
                          </span>
                        ))
                      )}
                    </div>
                  </div>

                  {/* Channel Bans */}
                  {activeEditChannel.canManage && (
                    <div className="space-y-2 pt-2 border-t border-[#243040]">
                      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-[#8E9BAF]">
                        <Ban size={12} className="text-rose-400" />
                        <span>Channel Bans ({chBans.length})</span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <input
                          value={banInputId}
                          onChange={e => setBanInputId(e.target.value)}
                          placeholder="User AWE-ID"
                          className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg bg-[#0A0F16] border border-[#243040] text-xs font-mono text-[#F3ECE0]"
                        />
                        <input
                          value={banReason}
                          onChange={e => setBanReason(e.target.value)}
                          placeholder="Reason (optional)"
                          className="flex-1 min-w-[140px] px-2.5 py-1.5 rounded-lg bg-[#0A0F16] border border-[#243040] text-xs text-[#F3ECE0]"
                        />
                        <button
                          onClick={() => void handleBanUser()}
                          disabled={!banInputId.trim()}
                          className="px-3 py-1.5 rounded-lg bg-rose-600/80 hover:bg-rose-600 disabled:opacity-40 text-white text-xs font-medium"
                        >
                          Ban
                        </button>
                      </div>
                      {chBans.length > 0 && (
                        <div className="space-y-1">
                          {chBans.map(b => (
                            <div key={b.aweId} className="flex items-center justify-between p-2 rounded bg-[#0A0F16] border border-[#243040] text-xs">
                              <div>
                                <span className="font-semibold text-[#F3ECE0]">{b.alias}</span>
                                <span className="ml-2 font-mono text-[10px] text-[#8E9BAF]">{b.aweId}</span>
                                {b.reason && <span className="ml-2 text-[11px] text-rose-300">— {b.reason}</span>}
                              </div>
                              <button
                                onClick={() => void handleUnbanUser(b.aweId)}
                                className="text-[11px] text-[#4EC49F] hover:underline"
                              >
                                Unban
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        {/* ======================== OFFLINE VAULT & RESILIENCE TAB ======================== */}
        {tab === "vault" && (
          <div className="max-w-4xl space-y-4">
            <div className="rounded-xl border border-[#243040] bg-[#0D141D] p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className={`w-10 h-10 rounded-lg flex items-center justify-center border ${
                  networkOffline
                    ? "bg-[#DFC07A]/15 border-[#DFC07A]/40 text-[#DFC07A]"
                    : "bg-[#4EC49F]/15 border-[#4EC49F]/40 text-[#4EC49F]"
                }`}>
                  {networkOffline ? <WifiOff size={18} /> : <Wifi size={18} />}
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-[#F3ECE0]">
                    {networkOffline ? "Offline Mode — Reading Cached Vault" : "Always-Available Local Vault Active"}
                  </h3>
                  <p className="text-[11px] text-[#8E9BAF]">
                    {lastSyncedAt
                      ? `Last synced: ${new Date(lastSyncedAt).toLocaleString()}`
                      : "Instant local snapshot protects your chats across server restarts and updates."}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => void syncOfflineQueue()}
                  className="px-3 py-2 rounded-lg bg-[#4EC49F] text-[#0A0F16] font-semibold text-xs flex items-center gap-1.5"
                >
                  <RefreshCw size={13} />
                  <span>Sync Now ({pendingSyncCount})</span>
                </button>
                <button
                  onClick={() => void handleExportBackup()}
                  className="px-3 py-2 rounded-lg bg-[#111924] border border-[#DFC07A]/50 text-[#DFC07A] text-xs font-medium flex items-center gap-1.5"
                >
                  <Download size={13} />
                  <span>Export JSON Backup</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {[
                { label: "Cached Channels", value: liveChannels.length, icon: HardDriveDownload },
                { label: "Cached Messages", value: cachedMessageCount, icon: Database },
                { label: "Pending Sync Queue", value: pendingSyncCount, icon: RefreshCw },
                { label: "Saved Bookmarks", value: bookmarkCount, icon: ShieldCheck },
                { label: "Active Bots", value: bots.length, icon: Bot },
                { label: "Online Mesh Nodes", value: onlineNodeCount, icon: Server },
                { label: "Work Docs & Tasks", value: docs.length + tasks.length, icon: FileCode2 },
                { label: "Cached Files", value: files.length, icon: HardDriveDownload }
              ].map(card => {
                const Icon = card.icon;
                return (
                  <div key={card.label} className="p-3.5 rounded-xl bg-[#0D141D] border border-[#243040] space-y-1">
                    <div className="flex items-center justify-between text-[#8E9BAF]">
                      <span className="text-[10px] uppercase tracking-wider">{card.label}</span>
                      <Icon size={13} className="text-[#DFC07A]" />
                    </div>
                    <div className="text-xl font-bold text-[#F3ECE0]">{card.value}</div>
                  </div>
                );
              })}
            </div>

            <div className="p-4 rounded-xl bg-[#0D141D] border border-[#243040] text-[11px] text-[#A7B2C3] leading-relaxed space-y-1.5">
              <div className="font-semibold text-[#F3ECE0]">How your data stays always available</div>
              <p>• Messages, channels, bots, documents, tasks, and files are cached per-account inside your device vault (strictly isolated by AWE-ID).</p>
              <p>• If a server restarts, updates, or disconnects, your chats remain readable and outgoing Messenger messages queue locally for automatic replay upon reconnection.</p>
              <p>• Sensitive Admin, Founder lock, wallet transfers, governance, and security actions remain strictly online-only and can never execute offline.</p>
              <p>• You have {blockCount} blocked account(s) synced with your Messenger profile.</p>
            </div>
          </div>
        )}

        {/* ======================== PREFERENCES TAB ======================== */}
        {tab === "prefs" && (
          <div className="max-w-2xl rounded-xl border border-[#243040] bg-[#0D141D] p-4 space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#F3ECE0]">
              Personal Messenger Preferences
            </h3>
            {(
              [
                { key: "readReceipts", label: "Read receipts", desc: "Let others see when you have read signed messages." },
                { key: "typingIndicators", label: "Typing indicators", desc: "Broadcast live typing status inside channels." },
                { key: "offlineAutoCache", label: "Offline auto-cache", desc: "Keep recent messages cached on this device for instant availability." },
                { key: "botHints", label: "Bot command hints", desc: "Show the live slash-command bar when bots are installed in a channel." },
                { key: "compactMode", label: "Compact chat density", desc: "Display more messages per screen with tighter spacing." },
                { key: "soundEnabled", label: "Notification sounds", desc: "Play subtle audio cues for incoming messages." }
              ] as const
            ).map(item => (
              <label key={item.key} className="flex items-center justify-between gap-4 p-3 rounded-lg bg-[#111924] border border-[#243040] cursor-pointer">
                <div>
                  <div className="text-xs font-semibold text-[#F3ECE0]">{item.label}</div>
                  <div className="text-[11px] text-[#8E9BAF]">{item.desc}</div>
                </div>
                <input
                  type="checkbox"
                  checked={prefs[item.key]}
                  onChange={() => void handleTogglePref(item.key)}
                  className="w-4 h-4 accent-[#DFC07A]"
                />
              </label>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
