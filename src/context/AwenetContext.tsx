import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { apiRequest, ApiError, downloadProtectedFile, getSessionToken, setSessionToken } from "../core/api";
import {
  buildNetsklKeyfile,
  decryptVault,
  fileToBase64,
  generateIdentity,
  generateNetsklSecret,
  parseNetsklKeyfile,
  runComputeProof,
  signText,
  triggerFileDownload
} from "../core/crypto";
import { dbGetKv, dbSetKv } from "../core/db";
import { ZeroServerMesh, type WebRtcSessionState } from "../core/mesh";
import type { AweIdentity, KeyAlgorithm, ModuleId } from "../types/awenet";

export interface ServerDevice {
  id: string;
  label: string;
  platform: string;
  createdAt: number;
  lastSeenAt: number;
  revokedAt: number | null;
}

export interface ServerIdentity {
  aweId: string;
  uid?: string;
  algorithm: KeyAlgorithm;
  publicKeyJwk: JsonWebKey;
  fingerprint: string;
  alias: string;
  bio: string;
  role: "user" | "founder";
  status: string;
  createdAt: number;
  updatedAt: number;
  devices: ServerDevice[];
}

export interface ServerLedgerEntry {
  id: string;
  entryIndex: number;
  idempotencyKey: string;
  entryType: string;
  memo: string;
  referenceId: string | null;
  prevHash: string;
  entryHash: string;
  createdBy: string;
  createdAt: number;
  lines: Array<{ accountId: string; direction: "debit" | "credit"; amountMinor: number }>;
}

export interface ServerNode {
  nodeId: string;
  clusterName: string;
  regionBucket: string;
  protocol: "WebSocket" | "WebRTC" | "QUIC" | "TCP" | "Relay";
  multiaddr: string;
  status: "online" | "offline";
  tier?: string;
  cpuCores: number;
  gpuPercent: number;
  ramGb: number;
  storageGb: number;
  bandwidthMbps: number;
  priceCpuMinor: number;
  priceGpuMinor: number;
  priceRamMinor: number;
  priceStorageMinor: number;
  priceBandwidthMinor: number;
  reputationScore: number;
  lastHeartbeatAt: number;
  isMine: boolean;
}

export interface ServerNodeConnection {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  transport: string;
  state: string;
  latencyMs: number;
  updatedAt: number;
}

export interface ServerChannel {
  id: string;
  name: string;
  kind: "group" | "dm";
  description: string;
  createdBy: string;
  messageCount: number;
  createdAt: number;
  pinned?: boolean;
  muted?: boolean;
  lastReadAt?: number;
  unreadCount?: number;
  lastMessage?: {
    body: string;
    senderAlias: string;
    createdAt: number;
    attachmentMime: string | null;
    attachmentName: string | null;
  } | null;
}

export interface ServerMessageReaction {
  emoji: string;
  count: number;
  mine: boolean;
}

export interface ServerMessage {
  id: string;
  channelId: string;
  senderId: string;
  senderAlias: string;
  body: string;
  deleted?: boolean;
  editedAt?: number | null;
  encoding: string;
  signature: string;
  verified: boolean;
  createdAt: number;
  seenByOthers?: boolean;
  replyTo?: { id: string; senderAlias: string; body: string; deleted: boolean } | null;
  reactions?: ServerMessageReaction[];
  attachment: { fileId: string; name: string; size: number; cid: string; mimeType?: string } | null;
}

export interface FileServerReplica {
  serverId: string;
  serverLabel: string;
  region: string;
  role: string;
  chunkIndices: number[];
  totalBytes: number;
  status: "healthy" | "degraded" | "missing";
  verifiedAt: number;
}

export interface StorageServerPool {
  serverId: string;
  label: string;
  region: string;
  role: string;
  kind: "pool" | "node";
  status: "online";
  storedFiles: number;
  totalShards: number;
  totalBytes: number;
}

export interface ServerFile {
  id: string;
  cid: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  totalChunks?: number;
  pinned: boolean;
  replicationFactor?: number;
  healthyServers?: number;
  totalServers?: number;
  serverReplicas?: FileServerReplica[];
  createdAt: number;
}

export interface ServerSite {
  domain: string;
  ownerId: string;
  title: string;
  description: string;
  category: string;
  html: string;
  cid: string;
  tld?: string;
  aweidAuthEnabled?: boolean;
  entryCid?: string | null;
  updatedAt: number;
  isMine: boolean;
}

export interface ServerApp {
  id: string;
  slug: string;
  name: string;
  category: string;
  description: string;
  version: string;
  authorId: string;
  priceMinor: number;
  launchType: "awe" | "external";
  launchTarget: string;
  permissions: string[];
  status: string;
  installCount: number;
  installed: boolean;
  avgRating: number | null;
  ratingCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface ServerDoc {
  id: string;
  title: string;
  content: string;
  docType?: "document" | "slides" | "sheet";
  meta?: Record<string, unknown>;
  updatedAt: number;
  createdAt?: number;
}

export interface ServerTask {
  id: string;
  title: string;
  description: string;
  status: "todo" | "in_progress" | "done";
  priority: "Low" | "Normal" | "High";
  assigneeId: string | null;
  updatedAt: number;
  createdAt?: number;
}

export interface ServerProposal {
  id: string;
  title: string;
  summary: string;
  category: "Protocol" | "Economy" | "Security" | "Ecosystem";
  authorId: string;
  status: string;
  createdAt: number;
  votes: Array<{ aweId: string; choice: "for" | "against" | "abstain"; signature: string; createdAt: number }>;
}

export interface ServerProtocolConfig {
  minKeyAlgorithm: "Ed25519 or ECDSA-P256" | "Ed25519 only";
  requireSignedMessages: boolean;
  requireNodeVerification: boolean;
  openRegistration: boolean;
  allowUnlimitedDevices: boolean;
  maxFileSizeMb: number;
  marketplaceFeePercent: number;
  baseRewardMinor: number;
  rewardRounds: number;
  relayPolicy: "Open Community Relay" | "Verified Peers Only";
  maintenanceMode: boolean;
}

export interface ServerAuditLog {
  id: string;
  actorId: string;
  action: string;
  targetType: string;
  targetId: string;
  detail: Record<string, unknown>;
  createdAt: number;
}

export interface ServerContribution {
  id: string;
  nodeId: string;
  proofHash: string;
  workRounds: number;
  verified: boolean;
  rewardMinor: number;
  createdAt: number;
}

export interface AdminStatus {
  isFounder: boolean;
  needsFounderClaim: boolean;
  founderLocked: boolean;
  founderExists?: boolean;
  lockedFounderAweId: string | null;
  lockedFounderAlias: string | null;
  lockedAt: number | null;
  envPasscodeConfigured: boolean;
}

export interface FounderBroadcast {
  id: string;
  title: string;
  message: string;
  severity: "info" | "warning" | "critical";
  createdAt: number;
}

export interface AdminOverview {
  config: ServerProtocolConfig;
  ledgerIntegrity: { valid: boolean; checkedEntries: number; brokenAtIndex?: number; reason?: string };
  wsConnections: number;
  users: Array<{ aweId: string; alias: string; algorithm: string; role: string; status: string; createdAt: number }>;
  reports: Array<{ id: string; appId: string; appName: string; reporterId: string; reason: string; status: string; createdAt: number }>;
  auditLogs: ServerAuditLog[];
}

export interface HealthInfo {
  status: string;
  version?: string;
  release?: string;
  runtime: string;
  database: string;
  nativeRustP2P: string;
  counts: Record<string, number>;
  timestamp: number;
}

export interface AppearanceConfig {
  defaultTheme: "dark" | "light";
  tagline: string;
  announcement: string;
}

export interface BuiltinApp {
  id: string;
  name: string;
  category: string;
  description: string;
  launchTarget: string;
  createdAt?: number;
}

export interface StaffRoleInfo {
  title: string;
  permissions: string[];
}

export interface AuthFactorsInfo {
  hasPasscode: boolean;
  netsklIssuedAt: number | null;
  passkeys: Array<{ id: string; credentialId: string; label: string; createdAt: number }>;
  staffRole: StaffRoleInfo | null;
}

interface AwenetContextValue {
  booting: boolean;
  authenticated: boolean;
  wsConnected: boolean;
  onlineUsers: string[];
  localKeypair: AweIdentity | null;
  identity: ServerIdentity | null;
  health: HealthInfo | null;
  directory: Array<{ aweId: string; uid?: string; alias: string; algorithm: string; fingerprint: string }>;

  theme: "dark" | "light";
  setTheme: (t: "dark" | "light") => void;
  toggleTheme: () => void;
  appearance: AppearanceConfig;
  builtinApps: BuiltinApp[];
  refreshAppearance: () => Promise<AppearanceConfig | null>;
  authFactors: AuthFactorsInfo | null;
  refreshAuthFactors: () => Promise<void>;

  activeModule: ModuleId;
  setActiveModule: (m: ModuleId) => void;
  advancedMode: boolean;
  setAdvancedMode: (enabled: boolean) => void;
  pendingBrowserTarget: string | null;
  openBrowserTarget: (target: string) => void;
  clearPendingBrowserTarget: () => void;

  registerWithNewKey: (
    alias: string,
    bio?: string,
    opts?: { netsklPassphrase?: string; optionalPasscode?: string }
  ) => Promise<{ netsklSecret: string; filename: string }>;
  lastNetsklBackup: { filename: string; secret: string; content: string; aweId: string } | null;
  clearLastNetsklBackup: () => void;
  signInWithStoredKey: () => Promise<void>;
  signInWithPasscode: (identifier: string, passcode: string) => Promise<void>;
  forgetLocalKey: () => Promise<void>;
  importVaultAndLogin: (vaultJson: string, passphrase: string, aliasFallback?: string) => Promise<void>;
  appLocked: boolean;
  lockApp: () => void;
  unlockApp: (passcode: string) => Promise<void>;
  logout: () => Promise<void>;

  updateProfile: (alias: string, bio: string) => Promise<void>;
  updateUid: (newUid: string) => Promise<string>;
  addDevice: (label: string, platform: string) => Promise<void>;
  revokeDevice: (deviceId: string) => Promise<void>;
  signArbitrary: (text: string) => Promise<string>;

  balance: number;
  balanceMinor: number;
  accountId: string;
  ledgerEntries: ServerLedgerEntry[];
  ledgerIntegrity: { valid: boolean; checkedEntries: number; brokenAtIndex?: number; reason?: string };
  refreshWallet: () => Promise<void>;
  transferOnecoin: (toAweId: string, amount: number, memo: string) => Promise<void>;
  verifyLedger: () => Promise<{ valid: boolean; checkedEntries: number }>;

  nodes: ServerNode[];
  connections: ServerNodeConnection[];
  contributions: ServerContribution[];
  refreshNodes: () => Promise<void>;
  registerNode: (input: {
    nodeId?: string;
    clusterName: string;
    regionBucket: string;
    multiaddr: string;
    protocol: ServerNode["protocol"];
    cpuCores: number;
    gpuPercent: number;
    ramGb: number;
    storageGb: number;
    bandwidthMbps: number;
    priceCpuMinor: number;
    priceGpuMinor: number;
    priceRamMinor: number;
    priceStorageMinor: number;
    priceBandwidthMinor: number;
  }) => Promise<void>;
  setNodeStatus: (nodeId: string, status: "online" | "offline") => Promise<void>;
  connectNodes: (fromNodeId: string, toNodeId: string, transport: "websocket" | "webrtc" | "libp2p-tcp" | "relay") => Promise<void>;
  runVerifiedComputeProof: (nodeId: string) => Promise<{ reward: number; durationMs: number; proofHash: string }>;
  purchaseResource: (providerNodeId: string, resourceType: "cpu" | "gpu" | "ram" | "storage" | "bandwidth", units: number) => Promise<void>;

  rtcState: WebRtcSessionState;
  createRtcOffer: () => Promise<string>;
  acceptRtcOffer: (offer: string) => Promise<string>;
  acceptRtcAnswer: (answer: string) => Promise<void>;
  closeRtc: () => void;

  channels: ServerChannel[];
  activeMessages: ServerMessage[];
  typingUsers: Record<string, Array<{ aweId: string; alias: string }>>;
  loadMessages: (channelId: string, q?: string) => Promise<void>;
  createChannel: (name: string, kind: "group" | "dm", description: string, peerAweId?: string) => Promise<ServerChannel>;
  sendMessage: (channelId: string, body: string, opts?: { attachmentFileId?: string; replyToId?: string }) => Promise<void>;
  editMessage: (channelId: string, msgId: string, body: string) => Promise<void>;
  deleteMessage: (channelId: string, msgId: string) => Promise<void>;
  toggleReaction: (channelId: string, msgId: string, emoji: string) => Promise<void>;
  togglePinChannel: (channelId: string, pinned: boolean) => Promise<void>;
  markChannelRead: (channelId: string) => Promise<void>;
  sendTyping: (channelId: string, typing: boolean) => void;
  sendWsFrame: (payload: Record<string, unknown>) => boolean;
  uploadVoiceNote: (blob: Blob, durationSec: number) => Promise<ServerFile>;

  files: ServerFile[];
  storageServers: StorageServerPool[];
  refreshFiles: () => Promise<void>;
  uploadFiles: (list: FileList | null, replicationFactor?: number) => Promise<ServerFile[]>;
  uploadTextAsFile: (name: string, text: string, mimeType?: string, replicationFactor?: number) => Promise<ServerFile>;
  deleteFile: (id: string) => Promise<void>;
  verifyFile: (id: string) => Promise<{
    valid: boolean;
    storedCid: string;
    computedCid: string;
    allChunksRecoverable?: boolean;
    fullyReplicated?: boolean;
    healthyServers?: number;
    totalServers?: number;
    perServer?: Array<{
      serverId: string;
      serverLabel: string;
      region: string;
      status: "healthy" | "degraded" | "missing";
      verifiedChunks: number;
      expectedChunks: number;
      bytesOnDisk: number;
    }>;
  }>;
  replicateFile: (id: string, replicationFactor?: number) => Promise<void>;
  dropFileServerReplica: (id: string, serverId: string) => Promise<void>;
  openFileInEditor: (file: ServerFile) => Promise<void>;
  pendingEditorDocId: string | null;
  clearPendingEditorDocId: () => void;
  downloadFile: (id: string, name: string) => Promise<void>;

  sites: ServerSite[];
  refreshSites: (q?: string) => Promise<void>;
  publishSite: (site: { domain: string; title: string; description: string; category: string; html: string }) => Promise<ServerSite>;
  deleteSite: (domain: string) => Promise<void>;

  apps: ServerApp[];
  refreshApps: () => Promise<void>;
  publishApp: (input: {
    name: string;
    category: string;
    description: string;
    version: string;
    price: number;
    launchType: "awe" | "external";
    launchTarget: string;
    permissions: string[];
  }) => Promise<void>;
  installApp: (id: string) => Promise<void>;
  uninstallApp: (id: string) => Promise<void>;
  rateApp: (id: string, rating: number, comment: string) => Promise<void>;
  reportApp: (id: string, reason: string) => Promise<void>;

  docs: ServerDoc[];
  tasks: ServerTask[];
  saveDoc: (
    id: string,
    title: string,
    content: string,
    docType?: "document" | "slides" | "sheet",
    meta?: Record<string, unknown>
  ) => Promise<void>;
  deleteDoc: (id: string) => Promise<void>;
  saveTask: (task: Omit<ServerTask, "updatedAt" | "assigneeId">) => Promise<void>;
  deleteTask: (id: string) => Promise<void>;

  protocolConfig: ServerProtocolConfig | null;
  proposals: ServerProposal[];
  createProposal: (title: string, summary: string, category: ServerProposal["category"]) => Promise<void>;
  voteProposal: (proposalId: string, choice: "for" | "against" | "abstain") => Promise<void>;

  adminStatus: AdminStatus | null;
  adminOverview: AdminOverview | null;
  founderBroadcasts: FounderBroadcast[];
  refreshBroadcasts: () => Promise<void>;
  dismissBroadcast: (id: string) => void;
  claimOrUnlockFounder: (passcode: string) => Promise<void>;
  lockFounderForever: () => Promise<void>;
  refreshAdminOverview: () => Promise<void>;
  updateProtocolConfig: (patch: Partial<ServerProtocolConfig>) => Promise<void>;
  moderateUser: (aweId: string, status: "active" | "suspended") => Promise<void>;
  moderateApp: (appId: string, status: "active" | "flagged" | "suspended") => Promise<void>;

  auditLogs: ServerAuditLog[];
  refreshAll: () => Promise<void>;

  toast: string | null;
  notify: (msg: string) => void;
}

const AwenetContext = createContext<AwenetContextValue | null>(null);

function detectPlatformLabel(): string {
  const ua = navigator.userAgent;
  if (/Windows/i.test(ua)) return "Windows";
  if (/Mac/i.test(ua)) return "macOS";
  if (/Linux/i.test(ua)) return "Linux";
  if (/Android/i.test(ua)) return "Android";
  if (/iPhone|iPad/i.test(ua)) return "iOS";
  return "Web Browser";
}

export function AwenetProvider({ children }: { children: React.ReactNode }) {
  const [booting, setBooting] = useState(true);
  const [localKeypair, setLocalKeypair] = useState<AweIdentity | null>(null);
  const [identity, setIdentity] = useState<ServerIdentity | null>(null);
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [directory, setDirectory] = useState<Array<{ aweId: string; uid?: string; alias: string; algorithm: string; fingerprint: string }>>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [onlineUsers, setOnlineUsers] = useState<string[]>([]);

  const [theme, setThemeState] = useState<"dark" | "light">("light");
  const [appearance, setAppearance] = useState<AppearanceConfig>({
    defaultTheme: "light",
    tagline: "Private Browser · Signed Chat · Sovereign Economy",
    announcement: ""
  });
  const [builtinApps, setBuiltinApps] = useState<BuiltinApp[]>([]);
  const [authFactors, setAuthFactors] = useState<AuthFactorsInfo | null>(null);
  const [lastNetsklBackup, setLastNetsklBackup] = useState<{ filename: string; secret: string; content: string; aweId: string } | null>(null);

  const [activeModule, setActiveModuleState] = useState<ModuleId>(() => {
    try {
      const saved = window.localStorage.getItem("awenet.activeModule") as ModuleId | null;
      return saved || "browser";
    } catch {
      return "browser";
    }
  });
  const setActiveModule = useCallback((id: ModuleId) => {
    setActiveModuleState(id);
    try {
      window.localStorage.setItem("awenet.activeModule", id);
    } catch {
      // ignore storage errors
    }
  }, []);
  const [advancedMode, setAdvancedModeState] = useState(true);
  const [appLocked, setAppLocked] = useState(false);
  const [pendingBrowserTarget, setPendingBrowserTarget] = useState<string | null>(null);

  const [balanceMinor, setBalanceMinor] = useState(0);
  const [balance, setBalance] = useState(0);
  const [accountId, setAccountId] = useState("");
  const [ledgerEntries, setLedgerEntries] = useState<ServerLedgerEntry[]>([]);
  const [ledgerIntegrity, setLedgerIntegrity] = useState<{ valid: boolean; checkedEntries: number; brokenAtIndex?: number; reason?: string }>({
    valid: true,
    checkedEntries: 0
  });

  const [nodes, setNodes] = useState<ServerNode[]>([]);
  const [connections, setConnections] = useState<ServerNodeConnection[]>([]);
  const [contributions, setContributions] = useState<ServerContribution[]>([]);

  const [channels, setChannels] = useState<ServerChannel[]>([]);
  const [activeChannelId, setActiveChannelId] = useState<string | null>(null);
  const [activeMessages, setActiveMessages] = useState<ServerMessage[]>([]);
  const [typingUsers, setTypingUsers] = useState<Record<string, Array<{ aweId: string; alias: string }>>>({});

  const [files, setFiles] = useState<ServerFile[]>([]);
  const [storageServers, setStorageServers] = useState<StorageServerPool[]>([]);
  const [pendingEditorDocId, setPendingEditorDocId] = useState<string | null>(null);
  const [sites, setSites] = useState<ServerSite[]>([]);
  const [apps, setApps] = useState<ServerApp[]>([]);
  const [docs, setDocs] = useState<ServerDoc[]>([]);
  const [tasks, setTasks] = useState<ServerTask[]>([]);
  const [protocolConfig, setProtocolConfig] = useState<ServerProtocolConfig | null>(null);
  const [proposals, setProposals] = useState<ServerProposal[]>([]);
  const [adminStatus, setAdminStatus] = useState<AdminStatus | null>(null);
  const [adminOverview, setAdminOverview] = useState<AdminOverview | null>(null);
  const [founderBroadcasts, setFounderBroadcasts] = useState<FounderBroadcast[]>([]);
  const [auditLogs, setAuditLogs] = useState<ServerAuditLog[]>([]);

  const [rtcState, setRtcState] = useState<WebRtcSessionState>({ status: "idle", localSdp: "", remoteNodeId: "", error: "" });
  const [toast, setToast] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const meshRef = useRef<ZeroServerMesh | null>(null);
  const activeChannelRef = useRef<string | null>(null);
  const toastTimer = useRef<number | null>(null);
  const tokenRef = useRef<string | null>(null);

  useEffect(() => {
    activeChannelRef.current = activeChannelId;
  }, [activeChannelId]);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3800);
  }, []);

  const refreshHealth = useCallback(async () => {
    try {
      const h = await apiRequest<HealthInfo>("GET", "/api/health");
      setHealth(h);
    } catch {
      setHealth(null);
    }
  }, []);

  const refreshWallet = useCallback(async () => {
    const res = await apiRequest<{
      accountId: string;
      balanceMinor: number;
      balance: number;
      integrity: { valid: boolean; checkedEntries: number; brokenAtIndex?: number; reason?: string };
      entries: ServerLedgerEntry[];
    }>("GET", "/api/wallet");
    setAccountId(res.accountId);
    setBalanceMinor(res.balanceMinor);
    setBalance(res.balance);
    setLedgerIntegrity(res.integrity);
    setLedgerEntries(res.entries);
  }, []);

  const refreshNodes = useCallback(async () => {
    const [n, c] = await Promise.all([
      apiRequest<{ nodes: ServerNode[]; connections: ServerNodeConnection[] }>("GET", "/api/nodes"),
      apiRequest<{ contributions: ServerContribution[] }>("GET", "/api/resources/contributions")
    ]);
    setNodes(n.nodes);
    setConnections(n.connections);
    setContributions(c.contributions);
  }, []);

  const refreshChannels = useCallback(async () => {
    const res = await apiRequest<{ channels: ServerChannel[] }>("GET", "/api/channels");
    setChannels(res.channels);
  }, []);

  const loadMessages = useCallback(async (channelId: string, q = "") => {
    setActiveChannelId(channelId);
    const suffix = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : "";
    const res = await apiRequest<{ messages: ServerMessage[] }>("GET", `/api/channels/${encodeURIComponent(channelId)}/messages${suffix}`);
    setActiveMessages(res.messages);
  }, []);

  const refreshFiles = useCallback(async () => {
    const [fRes, sRes] = await Promise.all([
      apiRequest<{ files: ServerFile[] }>("GET", "/api/files"),
      apiRequest<{ servers: StorageServerPool[] }>("GET", "/api/files/servers")
    ]);
    setFiles(fRes.files);
    setStorageServers(sRes.servers);
  }, []);

  const refreshSites = useCallback(async (q = "") => {
    const query = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : "";
    const res = await apiRequest<{ sites: ServerSite[] }>("GET", `/api/sites${query}`);
    setSites(res.sites);
  }, []);

  const refreshApps = useCallback(async () => {
    const res = await apiRequest<{ apps: ServerApp[] }>("GET", "/api/apps");
    setApps(res.apps);
  }, []);

  const refreshWork = useCallback(async () => {
    const [d, t] = await Promise.all([
      apiRequest<{ docs: ServerDoc[] }>("GET", "/api/work/docs"),
      apiRequest<{ tasks: ServerTask[] }>("GET", "/api/work/tasks")
    ]);
    setDocs(d.docs);
    setTasks(t.tasks);
  }, []);

  const refreshGovernance = useCallback(async () => {
    const res = await apiRequest<{ config: ServerProtocolConfig; proposals: ServerProposal[] }>("GET", "/api/governance");
    setProtocolConfig(res.config);
    setProposals(res.proposals);
  }, []);

  const refreshAdminStatus = useCallback(async () => {
    const res = await apiRequest<AdminStatus>("GET", "/api/admin/status");
    setAdminStatus(res);
    return res;
  }, []);

  const refreshAdminOverview = useCallback(async () => {
    const res = await apiRequest<AdminOverview>("GET", "/api/admin/overview");
    setAdminOverview(res);
  }, []);

  const refreshAudit = useCallback(async () => {
    const res = await apiRequest<{ logs: ServerAuditLog[] }>("GET", "/api/audit");
    setAuditLogs(res.logs);
  }, []);

  const refreshDirectory = useCallback(async () => {
    const res = await apiRequest<{ identities: Array<{ aweId: string; uid?: string; alias: string; algorithm: string; fingerprint: string }> }>(
      "GET",
      "/api/identities/directory"
    );
    setDirectory(res.identities);
  }, []);

  const refreshAppearance = useCallback(async () => {
    try {
      const res = await apiRequest<{ appearance: AppearanceConfig; builtinApps: BuiltinApp[] }>("GET", "/api/appearance");
      if (res.appearance) setAppearance(res.appearance);
      if (Array.isArray(res.builtinApps)) setBuiltinApps(res.builtinApps);
      return res.appearance;
    } catch {
      return null;
    }
  }, []);

  const refreshAuthFactors = useCallback(async () => {
    try {
      const res = await apiRequest<AuthFactorsInfo>("GET", "/api/auth/factors");
      setAuthFactors(res);
    } catch {
      // ignore
    }
  }, []);

  const setTheme = useCallback((next: "dark" | "light") => {
    setThemeState(next);
    document.documentElement.dataset.theme = next;
    void dbSetKv("ui:theme", next);
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(theme === "dark" ? "light" : "dark");
  }, [setTheme, theme]);

  const refreshBroadcasts = useCallback(async () => {
    try {
      const res = await apiRequest<{ broadcasts: FounderBroadcast[] }>("GET", "/api/broadcasts/active");
      setFounderBroadcasts(res.broadcasts || []);
    } catch {
      // ignore
    }
  }, []);

  const dismissBroadcast = useCallback((id: string) => {
    setFounderBroadcasts(prev => prev.filter(b => b.id !== id));
  }, []);

  const refreshAll = useCallback(async () => {
    await Promise.all([
      refreshHealth(),
      refreshAppearance(),
      refreshAuthFactors(),
      refreshBroadcasts(),
      refreshWallet(),
      refreshNodes(),
      refreshChannels(),
      refreshFiles(),
      refreshSites(),
      refreshApps(),
      refreshWork(),
      refreshGovernance(),
      refreshAudit(),
      refreshDirectory(),
      refreshAdminStatus().then(st => {
        if (st.isFounder) return refreshAdminOverview();
        return undefined;
      })
    ]);
  }, [
    refreshAdminOverview,
    refreshAdminStatus,
    refreshAppearance,
    refreshApps,
    refreshAudit,
    refreshAuthFactors,
    refreshBroadcasts,
    refreshChannels,
    refreshDirectory,
    refreshFiles,
    refreshGovernance,
    refreshHealth,
    refreshNodes,
    refreshSites,
    refreshWallet,
    refreshWork
  ]);

  const connectWebSocket = useCallback((token: string) => {
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
    wsRef.current = ws;

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: "auth", token }));
    };

    ws.onmessage = ev => {
      try {
        const packet = JSON.parse(String(ev.data)) as { event: string; data: Record<string, unknown> };
        if (packet.event === "connected") {
          setWsConnected(true);
          if (Array.isArray(packet.data.onlineUsers)) {
            setOnlineUsers(packet.data.onlineUsers as string[]);
          }
        } else if (packet.event === "presence:update") {
          setOnlineUsers((packet.data.onlineUsers as string[]) || []);
        } else if (packet.event === "message:created") {
          const msg = packet.data as unknown as ServerMessage;
          setChannels(prev =>
            prev.map(c =>
              c.id === msg.channelId
                ? {
                    ...c,
                    messageCount: c.messageCount + 1,
                    unreadCount: activeChannelRef.current === msg.channelId ? 0 : (c.unreadCount || 0) + 1,
                    lastMessage: {
                      body: msg.body,
                      senderAlias: msg.senderAlias,
                      createdAt: msg.createdAt,
                      attachmentMime: msg.attachment?.mimeType ?? null,
                      attachmentName: msg.attachment?.name ?? null
                    }
                  }
                : c
            )
          );
          if (activeChannelRef.current === msg.channelId) {
            setActiveMessages(prev => (prev.some(m => m.id === msg.id) ? prev : [...prev, msg]));
          }
        } else if (packet.event === "message:updated") {
          const data = packet.data as { id: string; channelId: string; body: string; editedAt: number };
          if (activeChannelRef.current === data.channelId) {
            setActiveMessages(prev =>
              prev.map(m => (m.id === data.id ? { ...m, body: data.body, editedAt: data.editedAt } : m))
            );
          }
        } else if (packet.event === "message:deleted") {
          const data = packet.data as { id: string; channelId: string };
          if (activeChannelRef.current === data.channelId) {
            setActiveMessages(prev =>
              prev.map(m => (m.id === data.id ? { ...m, body: "", deleted: true, attachment: null } : m))
            );
          }
        } else if (packet.event === "message:reaction") {
          const data = packet.data as {
            channelId: string;
            messageId: string;
            reactions: Array<{ emoji: string; count: number; users: string[] }>;
          };
          if (activeChannelRef.current === data.channelId) {
            setActiveMessages(prev =>
              prev.map(m =>
                m.id === data.messageId
                  ? {
                      ...m,
                      reactions: data.reactions.map(r => ({
                        emoji: r.emoji,
                        count: r.count,
                        mine: Boolean(identityRef.current && r.users.includes(identityRef.current))
                      }))
                    }
                  : m
              )
            );
          }
        } else if (packet.event === "channel:read") {
          const data = packet.data as { channelId: string; aweId: string; readAt: number };
          if (activeChannelRef.current === data.channelId && data.aweId !== identityRef.current) {
            setActiveMessages(prev =>
              prev.map(m =>
                m.senderId === identityRef.current && m.createdAt <= data.readAt ? { ...m, seenByOthers: true } : m
              )
            );
          }
        } else if (packet.event === "typing:update") {
          const data = packet.data as { channelId: string; aweId: string; alias: string; typing: boolean };
          setTypingUsers(prev => {
            const list = prev[data.channelId] || [];
            const filtered = list.filter(u => u.aweId !== data.aweId);
            return {
              ...prev,
              [data.channelId]: data.typing ? [...filtered, { aweId: data.aweId, alias: data.alias }] : filtered
            };
          });
        } else if (packet.event === "channel:created") {
          const ch = packet.data as unknown as ServerChannel;
          setChannels(prev => (prev.some(c => c.id === ch.id) ? prev : [ch, ...prev]));
        } else if (packet.event === "ledger:updated") {
          void refreshWallet();
        } else if (packet.event === "nodes:changed") {
          void refreshNodes();
        } else if (packet.event === "site:published") {
          void refreshSites();
        } else if (packet.event === "app:published") {
          void refreshApps();
        } else if (packet.event === "governance:changed") {
          void refreshGovernance();
        } else if (packet.event === "founder:broadcast") {
          void refreshBroadcasts();
        } else if (packet.event === "appearance:changed") {
          void refreshAppearance();
        } else if (packet.event === "channels:changed") {
          void refreshChannels();
        } else if (packet.event === "message:new") {
          void refreshChannels();
          if (typeof packet.data?.channelId === "string" && activeChannelRef.current === packet.data.channelId) {
            window.dispatchEvent(new CustomEvent("awenet:reload-channel", { detail: packet.data.channelId }));
          }
        }
        window.dispatchEvent(new CustomEvent("awenet:ws", { detail: packet }));
      } catch {
        // ignore malformed packet
      }
    };

    ws.onclose = () => {
      setWsConnected(false);
    };
  }, [refreshAppearance, refreshApps, refreshBroadcasts, refreshChannels, refreshGovernance, refreshNodes, refreshSites, refreshWallet]);

  const identityRef = useRef<string | null>(null);
  useEffect(() => {
    identityRef.current = identity?.aweId ?? null;
  }, [identity?.aweId]);

  const setAdvancedMode = useCallback((enabled: boolean) => {
    setAdvancedModeState(enabled);
    void dbSetKv("ui:advanced-mode", enabled);
    if (!enabled) {
      setActiveModuleState(curr => {
        const next =
          curr === "overview" || curr === "twonode" || curr === "nodesmap" || curr === "developer" || curr === "governance"
            ? "browser"
            : curr;
        try {
          window.localStorage.setItem("awenet.activeModule", next);
        } catch {
          // ignore
        }
        return next;
      });
    }
  }, []);

  // Boot: load local client-side keystore (private key never leaves device!), theme, appearance & server health
  useEffect(() => {
    let mounted = true;
    (async () => {
      const [, loadedApp] = await Promise.all([refreshHealth(), refreshAppearance()]);
      const [storedKey, advPref, savedTheme] = await Promise.all([
        dbGetKv<AweIdentity>("keystore-v2"),
        dbGetKv<boolean>("ui:advanced-mode"),
        dbGetKv<"dark" | "light">("ui:theme")
      ]);
      if (!mounted) return;
      if (storedKey) setLocalKeypair(storedKey);
      if (advPref) setAdvancedModeState(true);
      const initialTheme =
        savedTheme === "light" || savedTheme === "dark"
          ? savedTheme
          : loadedApp?.defaultTheme === "dark"
            ? "dark"
            : "light";
      setThemeState(initialTheme);
      document.documentElement.dataset.theme = initialTheme;

      // Resume existing opaque server session if still valid (supports both Keyfile & Passcode logins)
      const existingToken = getSessionToken();
      if (existingToken) {
        try {
          const me = await apiRequest<{ identity: ServerIdentity }>("GET", "/api/auth/me");
          if (mounted && me?.identity?.aweId) {
            tokenRef.current = existingToken;
            setIdentity(me.identity);
            connectWebSocket(existingToken);
            if (!meshRef.current) {
              meshRef.current = new ZeroServerMesh(
                `node_${me.identity.aweId.slice(4, 16)}`,
                () => {},
                state => setRtcState(prev => ({ ...prev, ...state }))
              );
            }
            await refreshAll();
          } else if (mounted) {
            setSessionToken(null);
          }
        } catch {
          setSessionToken(null);
        }
      }

      if (mounted) setBooting(false);
    })();
    return () => {
      mounted = false;
      wsRef.current?.close();
      meshRef.current?.destroy();
    };
  }, [connectWebSocket, refreshAll, refreshAppearance, refreshHealth]);

  const establishSession = useCallback(
    async (kp: AweIdentity, token: string, serverIdentity: ServerIdentity) => {
      tokenRef.current = token;
      setSessionToken(token);
      setLocalKeypair(kp);
      setIdentity(serverIdentity);
      await dbSetKv("keystore-v2", kp);
      connectWebSocket(token);

      if (!meshRef.current) {
        meshRef.current = new ZeroServerMesh(
          `node_${serverIdentity.aweId.slice(4, 16)}`,
          () => {},
          state => setRtcState(prev => ({ ...prev, ...state }))
        );
      } else {
        meshRef.current.updateNodeId(`node_${serverIdentity.aweId.slice(4, 16)}`);
      }
      await refreshAll();
    },
    [connectWebSocket, refreshAll]
  );

  const registerWithNewKey = useCallback(
    async (
      alias: string,
      bio = "",
      opts?: { netsklPassphrase?: string; optionalPasscode?: string }
    ): Promise<{ netsklSecret: string; filename: string }> => {
      const cleanAlias = alias.trim();
      if (!cleanAlias) throw new Error("Display alias is required.");
      const kp = await generateIdentity(cleanAlias);
      const ch = await apiRequest<{ nonce: string; transcript: string }>("POST", "/api/auth/challenge", {
        aweId: kp.aweId,
        purpose: "register"
      });
      const signature = await signText(ch.transcript, kp);
      const reg = await apiRequest<{ token: string; identity: ServerIdentity }>("POST", "/api/auth/register", {
        algorithm: kp.algorithm,
        publicKeyJwk: kp.publicKeyJwk,
        alias: cleanAlias,
        bio: bio.trim(),
        deviceLabel: `${detectPlatformLabel()} Browser`,
        devicePlatform: detectPlatformLabel(),
        nonce: ch.nonce,
        signature
      });

      // Mandatory encrypted .netskl keyfile generated and downloaded with binary MIME so Chrome preserves exact .netskl extension
      const netsklSecret = opts?.netsklPassphrase?.trim() || (await generateNetsklSecret());
      const keyfileContent = await buildNetsklKeyfile(kp, netsklSecret);
      const safeAlias = cleanAlias.toLowerCase().replace(/[^a-z0-9_-]+/g, "-") || "user";
      const filename = `${safeAlias}-${kp.aweId.slice(-6)}.netskl`;
      triggerFileDownload(keyfileContent, filename, "application/octet-stream");

      await establishSession(kp, reg.token, reg.identity);
      await apiRequest("POST", "/api/auth/netskl-issued", {});
      if (opts?.optionalPasscode && opts.optionalPasscode.trim().length >= 4) {
        await apiRequest("PUT", "/api/auth/passcode", { passcode: opts.optionalPasscode.trim() });
      }
      await refreshAuthFactors();
      setLastNetsklBackup({ filename, secret: netsklSecret, content: keyfileContent, aweId: kp.aweId });
      notify(`AWE-ID created & encrypted ${filename} keyfile downloaded.`);
      return { netsklSecret, filename };
    },
    [establishSession, notify, refreshAuthFactors]
  );

  const loginWithKey = useCallback(
    async (kp: AweIdentity, attachDevice = false) => {
      const ch = await apiRequest<{ nonce: string; transcript: string }>("POST", "/api/auth/challenge", {
        aweId: kp.aweId,
        purpose: "login"
      });
      const signature = await signText(ch.transcript, kp);
      const res = await apiRequest<{ token: string; identity: ServerIdentity }>("POST", "/api/auth/login", {
        aweId: kp.aweId,
        nonce: ch.nonce,
        signature,
        ...(attachDevice ? { deviceLabel: `${detectPlatformLabel()} Linked`, devicePlatform: detectPlatformLabel() } : {})
      });
      await establishSession(kp, res.token, res.identity);
      notify(`Authenticated as ${res.identity.alias}.`);
    },
    [establishSession, notify]
  );

  const signInWithStoredKey = useCallback(async () => {
    if (!localKeypair) throw new Error("No local AWE-ID key found in this browser.");
    try {
      await loginWithKey(localKeypair, false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401 && err.code === "identity_not_found") {
        // Backend database has no record for this key yet; re-register with cryptographic proof of ownership
        const ch = await apiRequest<{ nonce: string; transcript: string }>("POST", "/api/auth/challenge", {
          aweId: localKeypair.aweId,
          purpose: "register"
        });
        const signature = await signText(ch.transcript, localKeypair);
        const reg = await apiRequest<{ token: string; identity: ServerIdentity }>("POST", "/api/auth/register", {
          algorithm: localKeypair.algorithm,
          publicKeyJwk: localKeypair.publicKeyJwk,
          alias: localKeypair.alias || "Operator",
          bio: localKeypair.bio || "",
          deviceLabel: `${detectPlatformLabel()} Browser`,
          devicePlatform: detectPlatformLabel(),
          nonce: ch.nonce,
          signature
        });
        await establishSession(localKeypair, reg.token, reg.identity);
        notify(`Signed in as ${reg.identity.alias} (re-synced AWE-ID).`);
        return;
      }
      throw err;
    }
  }, [establishSession, localKeypair, loginWithKey, notify]);

  const forgetLocalKey = useCallback(async () => {
    setLocalKeypair(null);
    setSessionToken(null);
    await dbSetKv("keystore-v2", null);
    notify("Removed stored local key from this browser.");
  }, [notify]);

  const importVaultAndLogin = useCallback(
    async (vaultJson: string, passphrase: string, aliasFallback = "Operator") => {
      const restored = await parseNetsklKeyfile(vaultJson, passphrase);
      try {
        await loginWithKey(restored, true);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401 && err.code === "identity_not_found") {
          // Register restored keypair cleanly if not yet registered on this backend instance
          const ch = await apiRequest<{ nonce: string; transcript: string }>("POST", "/api/auth/challenge", {
            aweId: restored.aweId,
            purpose: "register"
          });
          const signature = await signText(ch.transcript, restored);
          const reg = await apiRequest<{ token: string; identity: ServerIdentity }>("POST", "/api/auth/register", {
            algorithm: restored.algorithm,
            publicKeyJwk: restored.publicKeyJwk,
            alias: restored.alias || aliasFallback,
            bio: restored.bio || "",
            deviceLabel: `${detectPlatformLabel()} Restored`,
            devicePlatform: detectPlatformLabel(),
            nonce: ch.nonce,
            signature
          });
          await establishSession(restored, reg.token, reg.identity);
          notify("Vault restored and registered on backend.");
          return;
        }
        throw err;
      }
    },
    [establishSession, loginWithKey, notify]
  );

  const signInWithPasscode = useCallback(
    async (identifier: string, passcode: string) => {
      const res = await apiRequest<{ token: string; identity: ServerIdentity }>("POST", "/api/auth/passcode/login", {
        identifier: identifier.trim(),
        passcode,
        deviceLabel: `${detectPlatformLabel()} Passcode`,
        devicePlatform: detectPlatformLabel()
      });
      tokenRef.current = res.token;
      setSessionToken(res.token);
      setIdentity(res.identity);
      setAppLocked(false);
      connectWebSocket(res.token);
      if (!meshRef.current) {
        meshRef.current = new ZeroServerMesh(
          `node_${res.identity.aweId.slice(4, 16)}`,
          () => {},
          state => setRtcState(prev => ({ ...prev, ...state }))
        );
      } else {
        meshRef.current.updateNodeId(`node_${res.identity.aweId.slice(4, 16)}`);
      }
      await refreshAll();
      notify(`Welcome back, ${res.identity.alias}!`);
    },
    [connectWebSocket, notify, refreshAll]
  );

  const lockApp = useCallback(() => {
    if (!authFactors?.hasPasscode) {
      notify("Set a passcode in Profile first to enable quick Screen Lock.");
      setActiveModule("aweid");
      return;
    }
    setAppLocked(true);
  }, [authFactors?.hasPasscode, notify, setActiveModule]);

  const unlockApp = useCallback(async (passcode: string) => {
    await apiRequest("POST", "/api/auth/passcode/verify", { passcode });
    setAppLocked(false);
    notify("Unlocked.");
  }, [notify]);

  const logout = useCallback(async () => {
    try {
      await apiRequest("POST", "/api/auth/logout");
    } catch {
      // ignore
    }
    tokenRef.current = null;
    setSessionToken(null);
    setAppLocked(false);
    wsRef.current?.close();
    wsRef.current = null;
    setWsConnected(false);
    setIdentity(null);
    setAdminOverview(null);
    setAdminStatus(null);
    setActiveModule("browser");
    notify("Signed out. Your local AWE-ID key remains safe on this device.");
  }, [notify, setActiveModule]);

  const updateProfile = useCallback(async (alias: string, bio: string) => {
    const res = await apiRequest<{ identity: ServerIdentity }>("PATCH", "/api/identities/me", { alias, bio });
    setIdentity(res.identity);
    notify("Profile saved to database.");
  }, [notify]);

  const updateUid = useCallback(async (newUid: string) => {
    const res = await apiRequest<{ ok: boolean; uid: string }>("PATCH", "/api/identities/uid", { uid: newUid.trim().toLowerCase() });
    setIdentity(prev => (prev ? { ...prev, uid: res.uid } : prev));
    void refreshDirectory();
    notify(`UID updated to ${res.uid}.`);
    return res.uid;
  }, [notify, refreshDirectory]);

  const addDevice = useCallback(async (label: string, platform: string) => {
    const res = await apiRequest<{ identity: ServerIdentity }>("POST", "/api/devices", { label, platform });
    setIdentity(res.identity);
    notify("Device registered on your AWE-ID.");
  }, [notify]);

  const revokeDevice = useCallback(async (deviceId: string) => {
    const res = await apiRequest<{ identity: ServerIdentity }>("DELETE", `/api/devices/${encodeURIComponent(deviceId)}`);
    setIdentity(res.identity);
    notify("Device and associated sessions revoked.");
  }, [notify]);

  const signArbitrary = useCallback(async (text: string) => {
    if (!localKeypair) throw new Error("No local key available.");
    return signText(text, localKeypair);
  }, [localKeypair]);

  const transferOnecoin = useCallback(async (toAweId: string, amount: number, memo: string) => {
    const idempotencyKey = `xfer_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    await apiRequest("POST", "/api/wallet/transfer", { toAweId, amount, memo, idempotencyKey });
    await Promise.all([refreshWallet(), refreshAudit()]);
    notify(`Transferred ${amount.toFixed(3)} ONECOIN via atomic ledger.`);
  }, [notify, refreshAudit, refreshWallet]);

  const verifyLedger = useCallback(async () => {
    const res = await apiRequest<{ valid: boolean; checkedEntries: number; brokenAtIndex?: number; reason?: string }>(
      "GET",
      "/api/ledger/verify"
    );
    setLedgerIntegrity(res);
    return res;
  }, []);

  const registerNode = useCallback(async (input: Parameters<AwenetContextValue["registerNode"]>[0]) => {
    await apiRequest("POST", "/api/nodes/register", input);
    await refreshNodes();
    notify("Node registered in SQLite registry.");
  }, [notify, refreshNodes]);

  const setNodeStatus = useCallback(async (nodeId: string, status: "online" | "offline") => {
    await apiRequest("POST", `/api/nodes/${encodeURIComponent(nodeId)}/status`, { status });
    await refreshNodes();
    notify(`Node ${nodeId} is now ${status}.`);
  }, [notify, refreshNodes]);

  const connectNodes = useCallback(async (fromNodeId: string, toNodeId: string, transport: "websocket" | "webrtc" | "libp2p-tcp" | "relay") => {
    await apiRequest("POST", "/api/nodes/connect", { fromNodeId, toNodeId, transport, latencyMs: transport === "webrtc" ? 18 : 25 });
    await refreshNodes();
    notify("Connection recorded on NODESMAP.");
  }, [notify, refreshNodes]);

  const runVerifiedComputeProof = useCallback(async (nodeId: string) => {
    const ch = await apiRequest<{ nonce: string; seedInput: string; rounds: number }>("POST", "/api/resources/challenge", { nodeId });
    const { proofHash, durationMs } = await runComputeProof(ch.seedInput, ch.rounds);
    const res = await apiRequest<{ reward: number }>("POST", "/api/resources/submit-proof", { nonce: ch.nonce, proofHash });
    await Promise.all([refreshWallet(), refreshNodes(), refreshAudit()]);
    notify(`Server verified compute proof: +${res.reward.toFixed(3)} ONECOIN`);
    return { reward: res.reward, durationMs, proofHash };
  }, [notify, refreshAudit, refreshNodes, refreshWallet]);

  const purchaseResource = useCallback(
    async (providerNodeId: string, resourceType: "cpu" | "gpu" | "ram" | "storage" | "bandwidth", units: number) => {
      const idempotencyKey = `res_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
      await apiRequest("POST", "/api/resources/purchase", { providerNodeId, resourceType, units, idempotencyKey });
      await Promise.all([refreshWallet(), refreshAudit()]);
      notify(`Purchased ${units}x ${resourceType.toUpperCase()} from ${providerNodeId}.`);
    },
    [notify, refreshAudit, refreshWallet]
  );

  const createChannel = useCallback(async (name: string, kind: "group" | "dm", description: string, peerAweId?: string) => {
    const res = await apiRequest<{ channel: ServerChannel }>("POST", "/api/channels", {
      name,
      kind,
      description,
      ...(peerAweId ? { peerAweId } : {})
    });
    setChannels(prev => (prev.some(c => c.id === res.channel.id) ? prev : [res.channel, ...prev]));
    notify(`Created ${kind === "dm" ? "private DM" : "channel"} "${res.channel.name}".`);
    return res.channel;
  }, [notify]);

  const sendMessage = useCallback(
    async (channelId: string, body: string, opts?: { attachmentFileId?: string; replyToId?: string }) => {
      if (!localKeypair) throw new Error("Local signing key unavailable.");
      const clean = body.trim();
      const ts = Date.now();
      const signature = await signText(`${channelId}|${localKeypair.aweId}|${clean}|${ts}`, localKeypair);
      const res = await apiRequest<{ message: ServerMessage }>("POST", `/api/channels/${encodeURIComponent(channelId)}/messages`, {
        body: clean,
        timestamp: ts,
        signature,
        ...(opts?.attachmentFileId ? { attachmentFileId: opts.attachmentFileId } : {}),
        ...(opts?.replyToId ? { replyToId: opts.replyToId } : {})
      });
      setActiveMessages(prev => (prev.some(m => m.id === res.message.id) ? prev : [...prev, res.message]));
      setChannels(prev =>
        prev.map(c =>
          c.id === channelId
            ? {
                ...c,
                messageCount: c.messageCount + 1,
                unreadCount: 0,
                lastMessage: {
                  body: res.message.body,
                  senderAlias: res.message.senderAlias,
                  createdAt: res.message.createdAt,
                  attachmentMime: res.message.attachment?.mimeType ?? null,
                  attachmentName: res.message.attachment?.name ?? null
                }
              }
            : c
        )
      );
    },
    [localKeypair]
  );

  const editMessage = useCallback(async (channelId: string, msgId: string, body: string) => {
    const res = await apiRequest<{ id: string; body: string; editedAt: number }>(
      "PATCH",
      `/api/channels/${encodeURIComponent(channelId)}/messages/${encodeURIComponent(msgId)}`,
      { body: body.trim() }
    );
    setActiveMessages(prev => prev.map(m => (m.id === msgId ? { ...m, body: res.body, editedAt: res.editedAt } : m)));
  }, []);

  const deleteMessage = useCallback(async (channelId: string, msgId: string) => {
    await apiRequest("DELETE", `/api/channels/${encodeURIComponent(channelId)}/messages/${encodeURIComponent(msgId)}`);
    setActiveMessages(prev => prev.map(m => (m.id === msgId ? { ...m, body: "", deleted: true, attachment: null } : m)));
  }, []);

  const toggleReaction = useCallback(
    async (channelId: string, msgId: string, emoji: string) => {
      const res = await apiRequest<{ reactions: Array<{ emoji: string; count: number; users: string[] }> }>(
        "POST",
        `/api/channels/${encodeURIComponent(channelId)}/messages/${encodeURIComponent(msgId)}/reactions`,
        { emoji }
      );
      setActiveMessages(prev =>
        prev.map(m =>
          m.id === msgId
            ? {
                ...m,
                reactions: res.reactions.map(r => ({
                  emoji: r.emoji,
                  count: r.count,
                  mine: Boolean(identityRef.current && r.users.includes(identityRef.current))
                }))
              }
            : m
        )
      );
    },
    []
  );

  const togglePinChannel = useCallback(async (channelId: string, pinned: boolean) => {
    await apiRequest("POST", `/api/channels/${encodeURIComponent(channelId)}/pin`, { pinned });
    setChannels(prev => {
      const updated = prev.map(c => (c.id === channelId ? { ...c, pinned } : c));
      updated.sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
        return (b.lastMessage?.createdAt ?? b.createdAt) - (a.lastMessage?.createdAt ?? a.createdAt);
      });
      return updated;
    });
  }, []);

  const markChannelRead = useCallback(async (channelId: string) => {
    await apiRequest("POST", `/api/channels/${encodeURIComponent(channelId)}/read`, {});
    setChannels(prev => prev.map(c => (c.id === channelId ? { ...c, unreadCount: 0 } : c)));
  }, []);

  const sendTyping = useCallback((channelId: string, typing: boolean) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: typing ? "typing:start" : "typing:stop",
          channelId,
          alias: identity?.alias || ""
        })
      );
    }
  }, [identity?.alias]);

  const sendWsFrame = useCallback((payload: Record<string, unknown>): boolean => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }, []);

  const uploadVoiceNote = useCallback(async (blob: Blob, durationSec: number) => {
    const ext = blob.type.includes("ogg") ? "ogg" : blob.type.includes("mp4") ? "m4a" : "webm";
    const file = new File([blob], `voice-note-${Math.max(1, Math.round(durationSec))}s.${ext}`, {
      type: blob.type || "audio/webm"
    });
    const contentBase64 = await fileToBase64(file);
    const res = await apiRequest<{ file: ServerFile }>("POST", "/api/files", {
      name: file.name,
      mimeType: file.type,
      contentBase64
    });
    await refreshFiles();
    return res.file;
  }, [refreshFiles]);

  const uploadFiles = useCallback(async (list: FileList | null, replicationFactor = 3) => {
    if (!list || !list.length) return [];
    const created: ServerFile[] = [];
    for (const f of Array.from(list)) {
      const contentBase64 = await fileToBase64(f);
      const res = await apiRequest<{ file: ServerFile }>("POST", "/api/files", {
        name: f.name,
        mimeType: f.type || "application/octet-stream",
        contentBase64,
        replicationFactor
      });
      created.push(res.file);
    }
    await refreshFiles();
    notify(`Uploaded & replicated ${created.length} file(s) across ${replicationFactor} network servers.`);
    return created;
  }, [notify, refreshFiles]);

  const uploadTextAsFile = useCallback(
    async (name: string, text: string, mimeType = "text/plain;charset=utf-8", replicationFactor = 3) => {
      const bytes = new TextEncoder().encode(text);
      let bin = "";
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      const contentBase64 = btoa(bin);
      const res = await apiRequest<{ file: ServerFile }>("POST", "/api/files", {
        name,
        mimeType,
        contentBase64,
        replicationFactor
      });
      await refreshFiles();
      notify(`Saved "${name}" across ${res.file.healthyServers || replicationFactor} network servers.`);
      return res.file;
    },
    [notify, refreshFiles]
  );

  const deleteFile = useCallback(async (id: string) => {
    await apiRequest("DELETE", `/api/files/${encodeURIComponent(id)}`);
    await refreshFiles();
    notify("File & server shards removed.");
  }, [notify, refreshFiles]);

  const verifyFile = useCallback(async (id: string) => {
    const res = await apiRequest<{
      valid: boolean;
      storedCid: string;
      computedCid: string;
      allChunksRecoverable?: boolean;
      fullyReplicated?: boolean;
      healthyServers?: number;
      totalServers?: number;
      perServer?: Array<{
        serverId: string;
        serverLabel: string;
        region: string;
        status: "healthy" | "degraded" | "missing";
        verifiedChunks: number;
        expectedChunks: number;
        bytesOnDisk: number;
      }>;
    }>("GET", `/api/files/${encodeURIComponent(id)}/verify`);
    await refreshFiles();
    return res;
  }, [refreshFiles]);

  const replicateFile = useCallback(
    async (id: string, replicationFactor?: number) => {
      await apiRequest("POST", `/api/files/${encodeURIComponent(id)}/replicate`, {
        ...(replicationFactor ? { replicationFactor } : {})
      });
      await refreshFiles();
      notify("All server replicas verified & healed.");
    },
    [notify, refreshFiles]
  );

  const dropFileServerReplica = useCallback(
    async (id: string, serverId: string) => {
      await apiRequest("DELETE", `/api/files/${encodeURIComponent(id)}/servers/${encodeURIComponent(serverId)}`);
      await refreshFiles();
      notify(`Simulated outage: removed shard replica from ${serverId}. File remains downloadable from surviving servers.`);
    },
    [notify, refreshFiles]
  );

  const saveDoc = useCallback(
    async (
      id: string,
      title: string,
      content: string,
      docType: "document" | "slides" | "sheet" = "document",
      meta: Record<string, unknown> = {}
    ) => {
      await apiRequest("PUT", `/api/work/docs/${encodeURIComponent(id)}`, { title, content, docType, meta });
      await refreshWork();
      notify("Saved to AWENET Workspace.");
    },
    [notify, refreshWork]
  );

  const openFileInEditor = useCallback(
    async (file: ServerFile) => {
      const res = await apiRequest<{ textContent: string }>("GET", `/api/files/${encodeURIComponent(file.id)}/content`);
      const lower = file.name.toLowerCase();
      let docType: "document" | "slides" | "sheet" = "document";
      if (lower.endsWith(".aweslide.json") || res.textContent.includes('"awenet-slides-v1"')) {
        docType = "slides";
      } else if (lower.endsWith(".csv") || lower.endsWith(".awesheet.json") || res.textContent.includes('"awenet-sheet-v1"')) {
        docType = "sheet";
      }
      const docId = `doc_file_${file.id}`;
      const cleanTitle = file.name.replace(/\.(awedoc\.html|aweslide\.json|awesheet\.json|html|txt|md|csv)$/i, "") || file.name;
      await apiRequest("PUT", `/api/work/docs/${encodeURIComponent(docId)}`, {
        title: cleanTitle,
        content: res.textContent,
        docType,
        meta: { sourceFileId: file.id, sourceFileName: file.name }
      });
      await refreshWork();
      setPendingEditorDocId(docId);
      setActiveModule("awework");
      notify(`Opened "${file.name}" in AWENET ${docType === "slides" ? "Slide Studio" : docType === "sheet" ? "Spreadsheet" : "Document Editor"}.`);
    },
    [notify, refreshWork, setActiveModule]
  );

  const clearPendingEditorDocId = useCallback(() => setPendingEditorDocId(null), []);

  const publishSite = useCallback(async (siteInput: { domain: string; title: string; description: string; category: string; html: string }) => {
    const res = await apiRequest<{ site: ServerSite }>("POST", "/api/sites", siteInput);
    await refreshSites();
    notify(`Published ${res.site.domain} to AWETLD registry.`);
    return res.site;
  }, [notify, refreshSites]);

  const deleteSite = useCallback(async (domain: string) => {
    await apiRequest("DELETE", `/api/sites/${encodeURIComponent(domain)}`);
    await refreshSites();
    notify(`Removed ${domain}.`);
  }, [notify, refreshSites]);

  const publishApp = useCallback(async (input: Parameters<AwenetContextValue["publishApp"]>[0]) => {
    await apiRequest("POST", "/api/apps", input);
    await refreshApps();
    notify(`Published "${input.name}" to App Store.`);
  }, [notify, refreshApps]);

  const installApp = useCallback(async (id: string) => {
    await apiRequest("POST", `/api/apps/${encodeURIComponent(id)}/install`);
    await Promise.all([refreshApps(), refreshWallet()]);
    notify("App installed.");
  }, [notify, refreshApps, refreshWallet]);

  const uninstallApp = useCallback(async (id: string) => {
    await apiRequest("DELETE", `/api/apps/${encodeURIComponent(id)}/install`);
    await refreshApps();
    notify("App removed.");
  }, [notify, refreshApps]);

  const rateApp = useCallback(async (id: string, rating: number, comment: string) => {
    await apiRequest("POST", `/api/apps/${encodeURIComponent(id)}/rate`, { rating, comment });
    await refreshApps();
    notify("Rating submitted.");
  }, [notify, refreshApps]);

  const reportApp = useCallback(async (id: string, reason: string) => {
    await apiRequest("POST", `/api/apps/${encodeURIComponent(id)}/report`, { reason });
    notify("Report sent to Founder moderation queue.");
  }, [notify]);

  const deleteDoc = useCallback(async (id: string) => {
    await apiRequest("DELETE", `/api/work/docs/${encodeURIComponent(id)}`);
    await refreshWork();
    notify("Document deleted.");
  }, [notify, refreshWork]);

  const saveTask = useCallback(async (task: Omit<ServerTask, "updatedAt" | "assigneeId">) => {
    await apiRequest("PUT", `/api/work/tasks/${encodeURIComponent(task.id)}`, {
      title: task.title,
      description: task.description,
      status: task.status,
      priority: task.priority
    });
    await refreshWork();
  }, [refreshWork]);

  const deleteTask = useCallback(async (id: string) => {
    await apiRequest("DELETE", `/api/work/tasks/${encodeURIComponent(id)}`);
    await refreshWork();
  }, [refreshWork]);

  const createProposal = useCallback(async (title: string, summary: string, category: ServerProposal["category"]) => {
    await apiRequest("POST", "/api/governance/proposals", { title, summary, category });
    await Promise.all([refreshGovernance(), refreshAudit()]);
    notify("Proposal recorded.");
  }, [notify, refreshAudit, refreshGovernance]);

  const voteProposal = useCallback(async (proposalId: string, choice: "for" | "against" | "abstain") => {
    if (!localKeypair) throw new Error("Local key missing.");
    const signature = await signText(`${proposalId}|${choice}|${localKeypair.aweId}`, localKeypair);
    await apiRequest("POST", `/api/governance/proposals/${encodeURIComponent(proposalId)}/vote`, { choice, signature });
    await Promise.all([refreshGovernance(), refreshAudit()]);
    notify(`Signed "${choice}" vote recorded.`);
  }, [localKeypair, notify, refreshAudit, refreshGovernance]);

  const claimOrUnlockFounder = useCallback(async (passcode: string) => {
    const res = await apiRequest<{ ok: boolean; identity: ServerIdentity }>("POST", "/api/admin/claim-founder", { passcode });
    setIdentity(res.identity);
    await refreshAdminStatus();
    await refreshAdminOverview();
    notify("Founder access verified and permanently locked to your AWE-ID.");
  }, [notify, refreshAdminOverview, refreshAdminStatus]);

  const lockFounderForever = useCallback(async () => {
    await apiRequest("POST", "/api/admin/lock-founder", {});
    await refreshAdminStatus();
    await refreshAdminOverview();
    notify("Founder Admin is now permanently locked to your AWE-ID.");
  }, [notify, refreshAdminOverview, refreshAdminStatus]);

  const updateProtocolConfig = useCallback(async (patch: Partial<ServerProtocolConfig>) => {
    const res = await apiRequest<{ config: ServerProtocolConfig }>("PUT", "/api/admin/config", patch);
    setProtocolConfig(res.config);
    await refreshAdminOverview();
    notify("Protocol configuration saved by Founder.");
  }, [notify, refreshAdminOverview]);

  const moderateUser = useCallback(async (aweId: string, status: "active" | "suspended") => {
    await apiRequest("PATCH", `/api/admin/users/${encodeURIComponent(aweId)}`, { status });
    await refreshAdminOverview();
    notify(`User ${status}.`);
  }, [notify, refreshAdminOverview]);

  const moderateApp = useCallback(async (appId: string, status: "active" | "flagged" | "suspended") => {
    await apiRequest("PATCH", `/api/admin/apps/${encodeURIComponent(appId)}`, { status });
    await Promise.all([refreshAdminOverview(), refreshApps()]);
    notify(`App status set to ${status}.`);
  }, [notify, refreshAdminOverview, refreshApps]);

  const openBrowserTarget = useCallback((target: string) => {
    setPendingBrowserTarget(target);
    setActiveModule("browser");
  }, []);

  const clearPendingBrowserTarget = useCallback(() => setPendingBrowserTarget(null), []);

  const value: AwenetContextValue = {
    booting,
    authenticated: Boolean(identity && tokenRef.current),
    wsConnected,
    onlineUsers,
    localKeypair,
    identity,
    health,
    directory,
    theme,
    setTheme,
    toggleTheme,
    appearance,
    builtinApps,
    refreshAppearance,
    authFactors,
    refreshAuthFactors,
    activeModule,
    setActiveModule,
    advancedMode,
    setAdvancedMode,
    pendingBrowserTarget,
    openBrowserTarget,
    clearPendingBrowserTarget,
    registerWithNewKey,
    lastNetsklBackup,
    clearLastNetsklBackup: () => setLastNetsklBackup(null),
    signInWithStoredKey,
    signInWithPasscode,
    forgetLocalKey,
    importVaultAndLogin,
    appLocked,
    lockApp,
    unlockApp,
    logout,
    updateProfile,
    updateUid,
    addDevice,
    revokeDevice,
    signArbitrary,
    balance,
    balanceMinor,
    accountId,
    ledgerEntries,
    ledgerIntegrity,
    refreshWallet,
    transferOnecoin,
    verifyLedger,
    nodes,
    connections,
    contributions,
    refreshNodes,
    registerNode,
    setNodeStatus,
    connectNodes,
    runVerifiedComputeProof,
    purchaseResource,
    rtcState,
    createRtcOffer: async () => meshRef.current!.createOffer(),
    acceptRtcOffer: async offer => meshRef.current!.acceptOfferAndCreateAnswer(offer),
    acceptRtcAnswer: async answer => meshRef.current!.acceptAnswer(answer),
    closeRtc: () => {
      meshRef.current?.closeRtc();
      setRtcState({ status: "idle", localSdp: "", remoteNodeId: "", error: "" });
    },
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
    uploadVoiceNote,
    files,
    storageServers,
    refreshFiles,
    uploadFiles,
    uploadTextAsFile,
    deleteFile,
    verifyFile,
    replicateFile,
    dropFileServerReplica,
    openFileInEditor,
    pendingEditorDocId,
    clearPendingEditorDocId,
    downloadFile: downloadProtectedFile,
    sites,
    refreshSites,
    publishSite,
    deleteSite,
    apps,
    refreshApps,
    publishApp,
    installApp,
    uninstallApp,
    rateApp,
    reportApp,
    docs,
    tasks,
    saveDoc,
    deleteDoc,
    saveTask,
    deleteTask,
    protocolConfig,
    proposals,
    createProposal,
    voteProposal,
    adminStatus,
    adminOverview,
    founderBroadcasts,
    refreshBroadcasts,
    dismissBroadcast,
    claimOrUnlockFounder,
    lockFounderForever,
    refreshAdminOverview,
    updateProtocolConfig,
    moderateUser,
    moderateApp,
    auditLogs,
    refreshAll,
    toast,
    notify
  };

  return <AwenetContext.Provider value={value}>{children}</AwenetContext.Provider>;
}

export function useAwenet() {
  const ctx = useContext(AwenetContext);
  if (!ctx) throw new Error("useAwenet must be used within AwenetProvider");
  return ctx;
}
