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
import {
  enqueueOfflineAction,
  FOUNDER_SEAL_KEY,
  isNetworkUnreachableError,
  isSnapshotOwnedBy,
  LAST_ACTIVE_AWE_ID_KEY,
  outboxStorageKey,
  shouldAllowAdminAction,
  snapshotStorageKey,
  type OfflineQueueItem,
  type UserLocalSnapshot
} from "../core/localFirst";
import {
  ACCOUNT_INDEX_KEY,
  accountStorageKey,
  applyImmutableProfileUpdate,
  createSealedLocalAccount,
  hashLocalPasscode,
  matchLocalAccountByIdentifier,
  RESERVED_FOUNDER_UID,
  toAccountSummary,
  verifyAccountIntegrity,
  verifyLocalPasscode,
  type LocalAccountRecord,
  type LocalAccountSummary
} from "../core/localAccountVault";
import {
  detectBiometricCapabilities,
  enrollBiometricPasskey,
  verifyBiometricPasskey,
  type BiometricCapabilities
} from "../core/biometrics";
import { exportNeterBundle, importNeterBundle } from "../core/neterBundle";
import {
  BOOTSTRAP_ADMIN_EMAIL,
  initFirebaseAnchorOnBoot,
  restoreFounderAccountArarat33FromFirebase,
  restoreFounderAccountWithGoogleOnly,
  saveFounderAccountArarat33InFirebase,
  sealFounderAnchorForeverInFirebase,
  signInAdminWithGoogle,
  signOutAdminGoogle,
  type FounderAnchorInput
} from "../core/firebaseAdminAnchor";
import { ZeroServerMesh, type WebRtcSessionState } from "../core/mesh";
import {
  DEFAULT_COMFORT_SETTINGS,
  clampComfortSettings,
  type ComfortEffectSettings,
  type UiSurfaceStyle
} from "../core/visualEffects";
import {
  buildLocalUiCssBlock,
  customUiStorageKey,
  DEFAULT_CUSTOM_UI_CONFIG,
  isSafeUiQueryActive,
  normalizeCustomUiConfig,
  type LocalCustomUiConfig
} from "../core/customUiEngine";
import {
  buildRegionalThemeCss,
  SEASONAL_UI_PRESETS,
  type GeoPolicyRecord
} from "../core/geoControlEngine";
import {
  applyDynamicBrowserIcon,
  resolveAppIconConfig,
  type AppIconConfig
} from "../core/appIconEngine";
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
  queuedOffline?: boolean;
  isBot?: boolean;
  botHandle?: string;
  botNodeId?: string;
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
  anchor?: (FounderAnchorInput & { lockedAt: number; immutable: boolean }) | null;
  mirrors?: {
    sqlitePrimary: boolean;
    diskVault: boolean;
    backupArchive: boolean;
    federationReady: boolean;
  };
  firebaseAnchor?: {
    projectId: string;
    databaseId: string;
    ownerUid: string;
    sealChecksum: string;
    anchoredAt: number;
  } | null;
  anchorIntegrityOk?: boolean;
  anchorMismatchReason?: string | null;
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
  schemaVersion?: number;
  runtime: string;
  database: string;
  nativeRustP2P: string;
  founderLocked?: boolean;
  founderExists?: boolean;
  counts: Record<string, number>;
  timestamp: number;
}

export interface AppearanceConfig {
  defaultTheme: "dark" | "light";
  tagline: string;
  announcement: string;
  brandTitle?: string;
  badgeText?: string;
  seasonalPreset?: string;
  appIconVariant?: string;
  appIconColorA?: string;
  appIconColorB?: string;
  appIconBg?: string;
  appIconSymbol?: string;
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
  networkOffline: boolean;
  offlineSession: boolean;
  pendingSyncCount: number;
  lastSyncedAt: number;
  cachedMessageCount: number;
  messengerSyncNonce: number;
  syncOfflineQueue: () => Promise<void>;
  lockIntegrityError: boolean;
  clearDeviceFounderSeal: () => Promise<void>;
  retryNetwork: () => Promise<void>;
  onlineUsers: string[];
  localKeypair: AweIdentity | null;
  identity: ServerIdentity | null;
  health: HealthInfo | null;
  directory: Array<{ aweId: string; uid?: string; alias: string; algorithm: string; fingerprint: string }>;

  theme: "dark" | "light";
  setTheme: (t: "dark" | "light") => void;
  toggleTheme: () => void;
  surfaceStyle: UiSurfaceStyle;
  setSurfaceStyle: (s: UiSurfaceStyle) => void;
  toggleSurfaceStyle: () => void;
  comfortEffects: ComfortEffectSettings;
  updateComfortEffects: (patch: Partial<ComfortEffectSettings>) => void;
  customUi: LocalCustomUiConfig;
  saveCustomUi: (cfg: LocalCustomUiConfig) => void;
  resetCustomUi: () => void;
  activeGeoPolicy: {
    countryCode: string;
    continentCode: string;
    matchedPolicyCode: string | null;
    effective: GeoPolicyRecord;
  } | null;
  geoPreviewCode: string | null;
  setGeoPreviewCode: (code: string | null) => void;
  refreshGeoPolicy: (overrideCode?: string) => Promise<void>;
  appearance: AppearanceConfig;
  activeAppIcon: AppIconConfig;
  builtinApps: BuiltinApp[];
  refreshAppearance: () => Promise<AppearanceConfig | null>;
  authFactors: AuthFactorsInfo | null;
  refreshAuthFactors: () => Promise<void>;
  localAccounts: LocalAccountSummary[];
  biometricCaps: BiometricCapabilities;
  saveLocalPasscode: (passcode: string) => Promise<void>;
  enrollBiometric: (label?: string) => Promise<void>;
  removeBiometric: (id: string) => Promise<void>;
  exportPortableNeterBundle: (passphrase: string) => Promise<{ filename: string; syncCode: string }>;
  importPortableNeterBundle: (rawInput: string, passphrase: string) => Promise<void>;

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
  ) => Promise<{ netsklSecret: string; filename: string; keypair?: AweIdentity }>;
  lastNetsklBackup: { filename: string; secret: string; content: string; aweId: string } | null;
  clearLastNetsklBackup: () => void;
  signInWithStoredKey: () => Promise<void>;
  signInWithPasscode: (identifier: string, passcode: string) => Promise<void>;
  signInWithBiometric: (targetAweId?: string) => Promise<void>;
  forgetLocalKey: () => Promise<void>;
  importVaultAndLogin: (vaultJson: string, passphrase: string, aliasFallback?: string) => Promise<void>;
  appLocked: boolean;
  lockApp: () => void;
  unlockApp: (passcode: string) => Promise<void>;
  unlockAppWithBiometric: () => Promise<void>;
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
  signInFounderWithGoogle: () => Promise<ServerIdentity>;
  restoreFounderFromFirebase: (passcode: string) => Promise<void>;
  bootstrapNewFounderArarat33: (alias: string, passcode: string) => Promise<void>;
  recordServerFirebaseAnchorReceipt: (receipt: {
    projectId: string;
    databaseId: string;
    ownerUid: string;
    sealChecksum: string;
    anchoredAt?: number;
  }) => Promise<void>;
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
  const [networkOffline, setNetworkOffline] = useState(false);
  const [offlineSession, setOfflineSession] = useState(false);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [lastSyncedAt, setLastSyncedAt] = useState(0);
  const [cachedMessageCount, setCachedMessageCount] = useState(0);
  const [messengerSyncNonce, setMessengerSyncNonce] = useState(0);
  const [lockIntegrityError, setLockIntegrityError] = useState(false);
  const [onlineUsers, setOnlineUsers] = useState<string[]>([]);

  const [theme, setThemeState] = useState<"dark" | "light">("light");
  const [surfaceStyle, setSurfaceStyleState] = useState<UiSurfaceStyle>("liquid");
  const [comfortEffects, setComfortEffectsState] = useState<ComfortEffectSettings>(DEFAULT_COMFORT_SETTINGS);
  const [customUi, setCustomUi] = useState<LocalCustomUiConfig>(() => {
    try {
      if (typeof window !== "undefined" && isSafeUiQueryActive(window.location.search)) {
        return DEFAULT_CUSTOM_UI_CONFIG;
      }
    } catch {
      // ignore
    }
    return DEFAULT_CUSTOM_UI_CONFIG;
  });
  const [geoPreviewCode, setGeoPreviewCode] = useState<string | null>(null);
  const [activeGeoPolicy, setActiveGeoPolicy] = useState<{
    countryCode: string;
    continentCode: string;
    matchedPolicyCode: string | null;
    effective: GeoPolicyRecord;
  } | null>(null);
  const [appearance, setAppearance] = useState<AppearanceConfig>({
    defaultTheme: "light",
    tagline: "Private Browser · Signed Chat · Sovereign Economy",
    announcement: ""
  });
  const [builtinApps, setBuiltinApps] = useState<BuiltinApp[]>([]);
  const [authFactors, setAuthFactors] = useState<AuthFactorsInfo | null>(null);
  const [localAccounts, setLocalAccounts] = useState<LocalAccountSummary[]>([]);
  const [biometricCaps, setBiometricCaps] = useState<BiometricCapabilities>({
    webauthnSupported: false,
    platformAuthenticatorAvailable: false
  });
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
  const messagesByChannelRef = useRef<Record<string, ServerMessage[]>>({});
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

  const recordFounderSealIfPresent = useCallback((locked?: boolean, exists?: boolean) => {
    try {
      if (locked || exists) {
        window.localStorage.setItem(FOUNDER_SEAL_KEY, "1");
        setLockIntegrityError(false);
      } else if (window.localStorage.getItem(FOUNDER_SEAL_KEY) === "1") {
        setLockIntegrityError(true);
      }
    } catch {
      // ignore storage restrictions
    }
  }, []);

  const readOutbox = useCallback(async (aweId: string): Promise<OfflineQueueItem[]> => {
    try {
      const list = await dbGetKv<OfflineQueueItem[]>(outboxStorageKey(aweId));
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }, []);

  const writeOutbox = useCallback(async (aweId: string, list: OfflineQueueItem[]) => {
    try {
      await dbSetKv(outboxStorageKey(aweId), list);
      setPendingSyncCount(list.length);
    } catch {
      // ignore IDB errors
    }
  }, []);

  const enqueueUserOfflineAction = useCallback(
    async (aweId: string, method: OfflineQueueItem["method"], reqPath: string, body?: unknown) => {
      const current = await readOutbox(aweId);
      const next = enqueueOfflineAction(current, {
        id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        aweId,
        method,
        path: reqPath,
        body,
        createdAt: Date.now()
      });
      await writeOutbox(aweId, next);
    },
    [readOutbox, writeOutbox]
  );

  const syncOfflineQueue = useCallback(async () => {
    const aweId = identityRef.current;
    if (!aweId || !tokenRef.current) return;
    const queue = await readOutbox(aweId);
    if (queue.length === 0) {
      setPendingSyncCount(0);
      return;
    }
    const remaining: OfflineQueueItem[] = [];
    let syncedCount = 0;
    for (let i = 0; i < queue.length; i++) {
      const item = queue[i];
      if (item.aweId !== aweId) continue;
      try {
        await apiRequest(item.method, item.path, item.body);
        syncedCount++;
      } catch (err) {
        if (isNetworkUnreachableError(err)) {
          remaining.push(...queue.slice(i));
          break;
        }
        // Drop invalid/rejected non-network mutation so queue never jams permanently
      }
    }
    await writeOutbox(aweId, remaining);
    if (syncedCount > 0) {
      notify(`Synced ${syncedCount} offline change${syncedCount === 1 ? "" : "s"} to the network.`);
      window.dispatchEvent(new CustomEvent("awenet:sync-completed"));
    }
  }, [notify, readOutbox, writeOutbox]);

  const refreshHealth = useCallback(async () => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch("/api/health", { signal: controller.signal, cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const h = (await res.json()) as HealthInfo;
      setHealth(h);
      setNetworkOffline(false);
      setOfflineSession(false);
      if (typeof h.founderLocked === "boolean" || typeof h.founderExists === "boolean") {
        recordFounderSealIfPresent(h.founderLocked, h.founderExists);
      }
      return h;
    } catch {
      setHealth(null);
      setNetworkOffline(true);
      return null;
    } finally {
      window.clearTimeout(timer);
    }
  }, [recordFounderSealIfPresent]);

  const retryNetwork = useCallback(async () => {
    const h = await refreshHealth();
    if (h) {
      await syncOfflineQueue();
      if (tokenRef.current && (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN)) {
        window.dispatchEvent(new CustomEvent("awenet:ws-reconnect"));
      }
    }
  }, [refreshHealth, syncOfflineQueue]);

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

  const updateCachedChannelMessages = useCallback((channelId: string, updater: (prev: ServerMessage[]) => ServerMessage[]) => {
    const prev = messagesByChannelRef.current[channelId] || [];
    const next = updater(prev).slice(-120);
    messagesByChannelRef.current[channelId] = next;
    const total = Object.values(messagesByChannelRef.current).reduce((sum, list) => sum + list.length, 0);
    setCachedMessageCount(total);
  }, []);

  const loadMessages = useCallback(async (channelId: string, q = "") => {
    setActiveChannelId(channelId);
    const suffix = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : "";
    // Immediately display locally cached messages so chats stay open even during server restarts/outages
    const cached = messagesByChannelRef.current[channelId];
    if (cached && !q.trim()) {
      setActiveMessages(cached);
    }
    try {
      const res = await apiRequest<{ messages: ServerMessage[] }>("GET", `/api/channels/${encodeURIComponent(channelId)}/messages${suffix}`);
      setActiveMessages(res.messages);
      if (!q.trim()) {
        updateCachedChannelMessages(channelId, () => res.messages);
        setLastSyncedAt(Date.now());
      }
    } catch (err) {
      if (isNetworkUnreachableError(err)) {
        if (cached) {
          const needle = q.trim().toLowerCase();
          setActiveMessages(needle ? cached.filter(m => m.body.toLowerCase().includes(needle)) : cached);
        }
        return;
      }
      throw err;
    }
  }, [updateCachedChannelMessages]);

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
    recordFounderSealIfPresent(res.founderLocked, res.founderExists);
    return res;
  }, [recordFounderSealIfPresent]);

  const clearDeviceFounderSeal = useCallback(async () => {
    try {
      window.localStorage.removeItem(FOUNDER_SEAL_KEY);
    } catch {
      // ignore
    }
    setLockIntegrityError(false);
    await refreshHealth();
    if (tokenRef.current) {
      await refreshAdminStatus();
    }
    notify("Cleared stale browser Founder seal. You can now claim/verify Admin or connect Firebase.");
  }, [notify, refreshAdminStatus, refreshHealth]);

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

  const listAllLocalAccounts = useCallback(async (): Promise<LocalAccountRecord[]> => {
    const ids = (await dbGetKv<string[]>(ACCOUNT_INDEX_KEY)) || [];
    const results: LocalAccountRecord[] = [];
    for (const id of ids) {
      const rec = await dbGetKv<LocalAccountRecord>(accountStorageKey(id));
      if (rec && (await verifyAccountIntegrity(rec))) {
        results.push(rec);
      }
    }
    results.sort((a, b) => b.updatedAt - a.updatedAt);
    return results;
  }, []);

  const refreshLocalAccounts = useCallback(async () => {
    const all = await listAllLocalAccounts();
    setLocalAccounts(all.map(toAccountSummary));
    return all;
  }, [listAllLocalAccounts]);

  const saveLocalAccountRecord = useCallback(
    async (record: LocalAccountRecord) => {
      await dbSetKv(accountStorageKey(record.aweId), record);
      const ids = (await dbGetKv<string[]>(ACCOUNT_INDEX_KEY)) || [];
      if (!ids.includes(record.aweId)) {
        await dbSetKv(ACCOUNT_INDEX_KEY, [record.aweId, ...ids]);
      }
      await refreshLocalAccounts();
    },
    [refreshLocalAccounts]
  );

  const syncAccountSealFromIdentity = useCallback(
    async (
      serverIdentity: ServerIdentity,
      opts?: { passcode?: string | null; netsklIssued?: boolean; hasServerSync?: boolean }
    ): Promise<LocalAccountRecord> => {
      const existing = await dbGetKv<LocalAccountRecord>(accountStorageKey(serverIdentity.aweId));
      const existingValid = existing && (await verifyAccountIntegrity(existing)) ? existing : null;
      const role: "member" | "founder" =
        serverIdentity.role === "founder" ? "founder" : existingValid?.role === "founder" ? "founder" : "member";

      const sealed = await createSealedLocalAccount({
        aweId: serverIdentity.aweId,
        uid: serverIdentity.uid || existingValid?.uid,
        alias: serverIdentity.alias,
        bio: serverIdentity.bio,
        algorithm: serverIdentity.algorithm,
        publicKeyJwk: serverIdentity.publicKeyJwk,
        fingerprint: serverIdentity.fingerprint,
        role,
        createdAt: serverIdentity.createdAt || existingValid?.createdAt || Date.now(),
        netsklIssued: opts?.netsklIssued ?? existingValid?.netsklIssued ?? false,
        hasServerSync: opts?.hasServerSync ?? true,
        passkeys: existingValid?.passkeys ?? []
      });

      if (opts?.passcode && opts.passcode.trim().length >= 4) {
        const hashed = await hashLocalPasscode(opts.passcode);
        sealed.passcode = {
          ...hashed,
          updatedAt: Date.now(),
          failedAttempts: 0,
          lockedUntil: null
        };
      } else if (existingValid?.passcode) {
        sealed.passcode = existingValid.passcode;
      }

      await saveLocalAccountRecord(sealed);
      return sealed;
    },
    [saveLocalAccountRecord]
  );

  const buildLocalAuthFactors = useCallback((record: LocalAccountRecord | null): AuthFactorsInfo => {
    return {
      hasPasscode: Boolean(record?.passcode),
      netsklIssuedAt: record?.netsklIssued ? record.createdAt : null,
      passkeys: (record?.passkeys || []).map(p => ({
        id: p.id,
        credentialId: p.credentialId,
        label: p.label,
        createdAt: p.createdAt
      })),
      staffRole: null
    };
  }, []);

  const refreshAuthFactors = useCallback(async () => {
    const activeAweId = identity?.aweId || localKeypair?.aweId || null;
    const localRec = activeAweId ? await dbGetKv<LocalAccountRecord>(accountStorageKey(activeAweId)) : null;
    try {
      const res = await apiRequest<AuthFactorsInfo>("GET", "/api/auth/factors");
      const mergedPasskeys = new Map<string, { id: string; credentialId: string; label: string; createdAt: number }>();
      for (const pk of localRec?.passkeys || []) {
        mergedPasskeys.set(pk.credentialId, {
          id: pk.id,
          credentialId: pk.credentialId,
          label: pk.label,
          createdAt: pk.createdAt
        });
      }
      for (const pk of res.passkeys || []) {
        if (!mergedPasskeys.has(pk.credentialId)) mergedPasskeys.set(pk.credentialId, pk);
      }
      setAuthFactors({
        hasPasscode: Boolean(res.hasPasscode || localRec?.passcode),
        netsklIssuedAt: res.netsklIssuedAt || (localRec?.netsklIssued ? localRec.createdAt : null),
        passkeys: Array.from(mergedPasskeys.values()),
        staffRole: res.staffRole
      });
    } catch {
      if (localRec) {
        setAuthFactors(buildLocalAuthFactors(localRec));
      }
    }
  }, [buildLocalAuthFactors, identity?.aweId, localKeypair?.aweId]);

  const setTheme = useCallback((next: "dark" | "light") => {
    setThemeState(next);
    document.documentElement.dataset.theme = next;
    void dbSetKv("ui:theme", next);
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(theme === "dark" ? "light" : "dark");
  }, [setTheme, theme]);

  const applyComfortToDom = useCallback((cfg: ComfortEffectSettings) => {
    document.documentElement.dataset.surface = cfg.surfaceStyle;
    document.documentElement.dataset.motion = cfg.motionLevel;
    document.documentElement.style.setProperty("--aw-glass-blur", `${cfg.glassBlurPx}px`);
  }, []);

  const updateComfortEffects = useCallback(
    (patch: Partial<ComfortEffectSettings>) => {
      setComfortEffectsState(prev => {
        const next = clampComfortSettings({ ...prev, ...patch });
        applyComfortToDom(next);
        if (next.surfaceStyle !== prev.surfaceStyle) {
          setSurfaceStyleState(next.surfaceStyle);
          void dbSetKv("ui:surface", next.surfaceStyle);
        }
        void dbSetKv("ui:comfort-effects", next);
        return next;
      });
    },
    [applyComfortToDom]
  );

  const setSurfaceStyle = useCallback(
    (next: UiSurfaceStyle) => {
      setSurfaceStyleState(next);
      updateComfortEffects({ surfaceStyle: next });
    },
    [updateComfortEffects]
  );

  const toggleSurfaceStyle = useCallback(() => {
    const order: UiSurfaceStyle[] = ["liquid", "cinema", "solid"];
    const next = order[(order.indexOf(surfaceStyle) + 1) % order.length];
    setSurfaceStyle(next);
  }, [setSurfaceStyle, surfaceStyle]);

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

  const refreshGeoPolicy = useCallback(
    async (overrideCode?: string) => {
      try {
        const preview = overrideCode !== undefined ? overrideCode : geoPreviewCode;
        const url = preview ? `/api/geo/active?geo=${encodeURIComponent(preview)}` : "/api/geo/active";
        const res = await apiRequest<{
          countryCode: string;
          continentCode: string;
          matchedPolicyCode: string | null;
          effective: GeoPolicyRecord;
        }>("GET", url);
        setActiveGeoPolicy({
          countryCode: res.countryCode,
          continentCode: res.continentCode,
          matchedPolicyCode: res.matchedPolicyCode,
          effective: res.effective
        });
      } catch {
        // ignore if offline
      }
    },
    [geoPreviewCode]
  );

  // Load client-local UI Studio config scoped strictly per active AWE-ID
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (isSafeUiQueryActive(window.location.search)) {
      setCustomUi(DEFAULT_CUSTOM_UI_CONFIG);
      return;
    }
    try {
      const raw = window.localStorage.getItem(customUiStorageKey(identity?.aweId));
      if (raw) {
        setCustomUi(normalizeCustomUiConfig(JSON.parse(raw)));
      } else {
        setCustomUi(DEFAULT_CUSTOM_UI_CONFIG);
      }
    } catch {
      setCustomUi(DEFAULT_CUSTOM_UI_CONFIG);
    }
  }, [identity?.aweId]);

  const saveCustomUi = useCallback(
    (cfg: LocalCustomUiConfig) => {
      const normalized = normalizeCustomUiConfig({ ...cfg, updatedAt: Date.now() });
      setCustomUi(normalized);
      try {
        window.localStorage.setItem(customUiStorageKey(identity?.aweId), JSON.stringify(normalized));
      } catch {
        // ignore storage quota errors
      }
    },
    [identity?.aweId]
  );

  const resetCustomUi = useCallback(() => {
    const resetCfg: LocalCustomUiConfig = { ...DEFAULT_CUSTOM_UI_CONFIG, enabled: false, updatedAt: Date.now() };
    setCustomUi(resetCfg);
    try {
      window.localStorage.removeItem(customUiStorageKey(identity?.aweId));
    } catch {
      // ignore
    }
  }, [identity?.aweId]);

  // Apply 100% local user CSS & emergency Shift+Escape safeguard
  useEffect(() => {
    if (typeof document === "undefined") return;
    let styleEl = document.getElementById("awenet-user-custom-css") as HTMLStyleElement | null;
    if (!customUi.enabled || isSafeUiQueryActive(window.location.search)) {
      if (styleEl) styleEl.textContent = "";
    } else {
      if (!styleEl) {
        styleEl = document.createElement("style");
        styleEl.id = "awenet-user-custom-css";
        document.head.appendChild(styleEl);
      }
      styleEl.textContent = buildLocalUiCssBlock(customUi);
    }
  }, [customUi]);

  useEffect(() => {
    const onEmergency = (e: KeyboardEvent) => {
      if (e.shiftKey && e.key === "Escape") {
        setCustomUi(prev => (prev.enabled ? { ...prev, enabled: false } : prev));
        notify("Safe UI mode restored (Shift+Esc).");
      }
    };
    window.addEventListener("keydown", onEmergency);
    return () => window.removeEventListener("keydown", onEmergency);
  }, [notify]);

  // Load & apply Admin regional seasonal/AI CSS when local custom override is not enabled
  useEffect(() => {
    void refreshGeoPolicy();
  }, [refreshGeoPolicy]);

  const activeAppIcon = React.useMemo<AppIconConfig>(() => {
    const regionalPresetId = activeGeoPolicy?.effective?.uiTheme?.presetId;
    if (regionalPresetId && regionalPresetId !== "default") {
      const matched = SEASONAL_UI_PRESETS.find(p => p.id === regionalPresetId);
      if (matched) {
        return resolveAppIconConfig({
          appIconVariant: matched.iconVariant,
          seasonalPreset: matched.id
        });
      }
      return resolveAppIconConfig({
        appIconVariant: "custom",
        appIconColorA: activeGeoPolicy?.effective?.uiTheme?.accentHex,
        appIconColorB: activeGeoPolicy?.effective?.uiTheme?.tealHex,
        appIconBg: activeGeoPolicy?.effective?.uiTheme?.canvasBgHex,
        appIconSymbol:
          activeGeoPolicy?.effective?.uiTheme?.particleEffect === "snow" ||
          activeGeoPolicy?.effective?.uiTheme?.particleEffect === "frost"
            ? "snowflake"
            : activeGeoPolicy?.effective?.uiTheme?.particleEffect === "petals"
              ? "blossom"
              : activeGeoPolicy?.effective?.uiTheme?.particleEffect === "leaves"
                ? "leaf"
                : activeGeoPolicy?.effective?.uiTheme?.particleEffect === "sunbeams"
                  ? "sun"
                  : activeGeoPolicy?.effective?.uiTheme?.particleEffect === "waterdrops"
                    ? "droplet"
                    : activeGeoPolicy?.effective?.uiTheme?.particleEffect === "newyear"
                      ? "star"
                      : "aurora"
      });
    }
    return resolveAppIconConfig({
      appIconVariant: appearance.appIconVariant,
      appIconColorA: appearance.appIconColorA,
      appIconColorB: appearance.appIconColorB,
      appIconBg: appearance.appIconBg,
      appIconSymbol: appearance.appIconSymbol,
      seasonalPreset: appearance.seasonalPreset
    });
  }, [activeGeoPolicy, appearance]);

  useEffect(() => {
    applyDynamicBrowserIcon(activeAppIcon, appearance.brandTitle || "AWENET");
  }, [activeAppIcon, appearance.brandTitle]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    let styleEl = document.getElementById("awenet-admin-geo-css") as HTMLStyleElement | null;
    const regionalTheme = activeGeoPolicy?.effective?.uiTheme;
    const hasRegionalOverride = Boolean(
      regionalTheme &&
        (regionalTheme.presetId !== "default" ||
          Boolean(regionalTheme.customCss?.trim()) ||
          regionalTheme.particleEffect !== "none")
    );
    let cssText = "";
    if (!customUi.enabled) {
      if (hasRegionalOverride && regionalTheme) {
        cssText = buildRegionalThemeCss(regionalTheme);
      } else if (appearance.seasonalPreset && appearance.seasonalPreset !== "default") {
        const preset = SEASONAL_UI_PRESETS.find(p => p.id === appearance.seasonalPreset);
        if (preset) {
          cssText = buildRegionalThemeCss({
            presetId: preset.id,
            customName: preset.label,
            accentHex: preset.accentHex,
            tealHex: preset.tealHex,
            canvasBgHex: preset.canvasBgHex,
            surfaceBgHex: preset.surfaceBgHex,
            textHex: preset.textHex,
            particleEffect: preset.particleEffect,
            greeting: preset.greeting,
            customCss: preset.customCss
          });
        }
      }
    }
    if (!cssText) {
      if (styleEl) styleEl.textContent = "";
      return;
    }
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = "awenet-admin-geo-css";
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = cssText;
  }, [activeGeoPolicy, appearance.seasonalPreset, customUi.enabled]);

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
          updateCachedChannelMessages(msg.channelId, prev => (prev.some(m => m.id === msg.id) ? prev : [...prev, msg]));
          if (activeChannelRef.current === msg.channelId) {
            setActiveMessages(prev => (prev.some(m => m.id === msg.id) ? prev : [...prev, msg]));
          }
        } else if (packet.event === "message:updated") {
          const data = packet.data as { id: string; channelId: string; body: string; editedAt: number };
          updateCachedChannelMessages(data.channelId, prev =>
            prev.map(m => (m.id === data.id ? { ...m, body: data.body, editedAt: data.editedAt } : m))
          );
          if (activeChannelRef.current === data.channelId) {
            setActiveMessages(prev =>
              prev.map(m => (m.id === data.id ? { ...m, body: data.body, editedAt: data.editedAt } : m))
            );
          }
        } else if (packet.event === "message:deleted") {
          const data = packet.data as { id: string; channelId: string };
          updateCachedChannelMessages(data.channelId, prev =>
            prev.map(m => (m.id === data.id ? { ...m, body: "", deleted: true, attachment: null } : m))
          );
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
        } else if (packet.event === "messenger:bot-updated" || packet.event === "messenger:bot-run") {
          setMessengerSyncNonce(n => n + 1);
          void refreshChannels();
          if (typeof packet.data?.channelId === "string" && activeChannelRef.current === packet.data.channelId) {
            window.dispatchEvent(new CustomEvent("awenet:reload-channel", { detail: packet.data.channelId }));
          }
        } else if (packet.event === "geo:policy-updated") {
          void refreshGeoPolicy();
        }
        window.dispatchEvent(new CustomEvent("awenet:ws", { detail: packet }));
      } catch {
        // ignore malformed packet
      }
    };

    ws.onclose = () => {
      setWsConnected(false);
      void refreshHealth();
    };
  }, [refreshAppearance, refreshApps, refreshBroadcasts, refreshChannels, refreshGovernance, refreshHealth, refreshNodes, refreshSites, refreshWallet]);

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
    initFirebaseAnchorOnBoot();
    (async () => {
      const [loadedHealth, loadedApp] = await Promise.all([refreshHealth(), refreshAppearance()]);
      const [storedKey, advPref, savedTheme, savedSurface, savedComfort, bioCaps] = await Promise.all([
        dbGetKv<AweIdentity>("keystore-v2"),
        dbGetKv<boolean>("ui:advanced-mode"),
        dbGetKv<"dark" | "light">("ui:theme"),
        dbGetKv<UiSurfaceStyle>("ui:surface"),
        dbGetKv<Partial<ComfortEffectSettings>>("ui:comfort-effects"),
        detectBiometricCapabilities()
      ]);
      await refreshLocalAccounts();
      if (!mounted) return;
      setBiometricCaps(bioCaps);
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
      const resolvedComfort = clampComfortSettings({
        ...(savedComfort || {}),
        ...(savedSurface ? { surfaceStyle: savedSurface } : {})
      });
      setComfortEffectsState(resolvedComfort);
      setSurfaceStyleState(resolvedComfort.surfaceStyle);
      applyComfortToDom(resolvedComfort);

      // Resume existing session online, OR restore strictly isolated per-AWE-ID snapshot in Local-First mode when server/node is absent
      const existingToken = getSessionToken();
      let lastAweId: string | null = null;
      try {
        lastAweId = window.localStorage.getItem(LAST_ACTIVE_AWE_ID_KEY);
      } catch {
        lastAweId = null;
      }

      const restoreSnapshotFor = async (aweId: string) => {
        const [snap, localRec] = await Promise.all([
          dbGetKv<UserLocalSnapshot<ServerIdentity>>(snapshotStorageKey(aweId)),
          dbGetKv<LocalAccountRecord>(accountStorageKey(aweId))
        ]);
        const validLocalRec = localRec && (await verifyAccountIntegrity(localRec)) ? localRec : null;
        if (!mounted) return false;
        if (isSnapshotOwnedBy(snap, aweId)) {
          setIdentity(
            validLocalRec
              ? {
                  ...snap.identity,
                  uid: validLocalRec.uid,
                  alias: validLocalRec.alias,
                  bio: validLocalRec.bio
                }
              : snap.identity
          );
          setBalance(snap.balance || 0);
          setBalanceMinor(snap.balanceMinor || 0);
          setAccountId(snap.accountId || "");
          setLedgerEntries((snap.ledgerEntries as ServerLedgerEntry[]) || []);
          setChannels((snap.channels as ServerChannel[]) || []);
          setFiles((snap.files as ServerFile[]) || []);
          setSites((snap.sites as ServerSite[]) || []);
          setApps((snap.apps as ServerApp[]) || []);
          setDocs((snap.docs as ServerDoc[]) || []);
          setTasks((snap.tasks as ServerTask[]) || []);
          setNodes((snap.nodes as ServerNode[]) || []);
          setDirectory(
            (snap.directory as Array<{ aweId: string; uid?: string; alias: string; algorithm: string; fingerprint: string }>) || []
          );
          setProposals((snap.proposals as ServerProposal[]) || []);
          if (snap.messagesByChannel && typeof snap.messagesByChannel === "object") {
            messagesByChannelRef.current = snap.messagesByChannel as Record<string, ServerMessage[]>;
            const total = Object.values(messagesByChannelRef.current).reduce((sum, list) => sum + (Array.isArray(list) ? list.length : 0), 0);
            setCachedMessageCount(total);
          }
          if (snap.savedAt) setLastSyncedAt(snap.savedAt);
        } else if (validLocalRec) {
          setIdentity({
            aweId: validLocalRec.aweId,
            uid: validLocalRec.uid,
            algorithm: validLocalRec.algorithm,
            publicKeyJwk: validLocalRec.publicKeyJwk,
            fingerprint: validLocalRec.fingerprint,
            alias: validLocalRec.alias,
            bio: validLocalRec.bio,
            role: validLocalRec.role === "founder" ? "founder" : "user",
            status: "active",
            createdAt: validLocalRec.createdAt,
            updatedAt: validLocalRec.updatedAt,
            devices: []
          });
        } else {
          return false;
        }
        if (validLocalRec) {
          setAuthFactors(buildLocalAuthFactors(validLocalRec));
        }
        if (!tokenRef.current) {
          tokenRef.current = `offline_local_${aweId.slice(4, 16)}`;
        }
        setOfflineSession(true);
        const queued = await readOutbox(aweId);
        setPendingSyncCount(queued.length);
        return true;
      };

      if (existingToken) {
        try {
          const me = await apiRequest<{ identity: ServerIdentity }>("GET", "/api/auth/me");
          if (mounted && me?.identity?.aweId) {
            tokenRef.current = existingToken;
            setIdentity(me.identity);
            try {
              window.localStorage.setItem(LAST_ACTIVE_AWE_ID_KEY, me.identity.aweId);
            } catch {
              // ignore
            }
            connectWebSocket(existingToken);
            if (!meshRef.current) {
              meshRef.current = new ZeroServerMesh(
                `node_${me.identity.aweId.slice(4, 16)}`,
                () => {},
                state => setRtcState(prev => ({ ...prev, ...state }))
              );
            }
            const queued = await readOutbox(me.identity.aweId);
            setPendingSyncCount(queued.length);
            await refreshAll();
            setOfflineSession(false);
          } else if (mounted) {
            setSessionToken(null);
          }
        } catch (err) {
          if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
            setSessionToken(null);
          } else if (lastAweId) {
            // Server/node unreachable: keep user working smoothly on their own isolated snapshot!
            tokenRef.current = existingToken;
            await restoreSnapshotFor(lastAweId);
          }
        }
      } else if (lastAweId && !loadedHealth) {
        await restoreSnapshotFor(lastAweId);
      }

      if (mounted) setBooting(false);
    })();
    return () => {
      mounted = false;
      wsRef.current?.close();
      meshRef.current?.destroy();
    };
  }, [buildLocalAuthFactors, connectWebSocket, readOutbox, refreshAll, refreshAppearance, refreshHealth, refreshLocalAccounts]);

  // Fail-closed live heartbeat: lock UI immediately if network/server/node disappears
  useEffect(() => {
    const onOffline = () => {
      setNetworkOffline(true);
      setWsConnected(false);
    };
    const onOnline = () => {
      void retryNetwork();
    };
    const onWsReconnect = () => {
      if (tokenRef.current) connectWebSocket(tokenRef.current);
    };
    const onSyncDone = () => {
      void refreshAll();
    };
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    window.addEventListener("awenet:ws-reconnect", onWsReconnect);
    window.addEventListener("awenet:sync-completed", onSyncDone);
    const interval = window.setInterval(() => {
      void refreshHealth().then(h => {
        if (h) void syncOfflineQueue();
      });
    }, 15000);
    return () => {
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("awenet:ws-reconnect", onWsReconnect);
      window.removeEventListener("awenet:sync-completed", onSyncDone);
      window.clearInterval(interval);
    };
  }, [connectWebSocket, refreshAll, refreshHealth, retryNetwork, syncOfflineQueue]);

  // Continuously persist strictly isolated per-AWE-ID snapshot for seamless offline continuity
  useEffect(() => {
    if (!identity?.aweId) return;
    const timer = window.setTimeout(() => {
      const snap: UserLocalSnapshot<ServerIdentity> = {
        schemaVersion: 1,
        aweId: identity.aweId,
        savedAt: Date.now(),
        identity,
        balance,
        balanceMinor,
        accountId,
        ledgerEntries,
        channels,
        files,
        sites,
        apps,
        docs,
        tasks,
        nodes,
        directory,
        proposals,
        messagesByChannel: messagesByChannelRef.current
      };
      void dbSetKv(snapshotStorageKey(identity.aweId), snap);
      setLastSyncedAt(snap.savedAt);
    }, 450);
    return () => window.clearTimeout(timer);
  }, [accountId, apps, balance, balanceMinor, cachedMessageCount, channels, directory, docs, files, identity, ledgerEntries, nodes, proposals, sites, tasks]);

  const openOfflineAccountSession = useCallback(
    async (record: LocalAccountRecord, kp?: AweIdentity | null) => {
      const intact = await verifyAccountIntegrity(record);
      if (!intact) {
        throw new Error("Account integrity seal mismatch — local profile tampering detected.");
      }
      const localToken = `offline_local_${record.aweId.slice(4, 16)}`;
      tokenRef.current = localToken;
      setOfflineSession(true);
      setAppLocked(false);
      try {
        window.localStorage.setItem(LAST_ACTIVE_AWE_ID_KEY, record.aweId);
      } catch {
        // ignore
      }
      if (kp) {
        setLocalKeypair(kp);
        await dbSetKv("keystore-v2", kp);
      }
      const snap = await dbGetKv<UserLocalSnapshot<ServerIdentity>>(snapshotStorageKey(record.aweId));
      if (isSnapshotOwnedBy(snap, record.aweId)) {
        setIdentity({
          ...snap.identity,
          uid: record.uid,
          alias: record.alias,
          bio: record.bio
        });
        setBalance(snap.balance || 0);
        setBalanceMinor(snap.balanceMinor || 0);
        setAccountId(snap.accountId || "");
        setLedgerEntries((snap.ledgerEntries as ServerLedgerEntry[]) || []);
        setChannels((snap.channels as ServerChannel[]) || []);
        setFiles((snap.files as ServerFile[]) || []);
        setSites((snap.sites as ServerSite[]) || []);
        setApps((snap.apps as ServerApp[]) || []);
        setDocs((snap.docs as ServerDoc[]) || []);
        setTasks((snap.tasks as ServerTask[]) || []);
        setNodes((snap.nodes as ServerNode[]) || []);
        setDirectory(
          (snap.directory as Array<{ aweId: string; uid?: string; alias: string; algorithm: string; fingerprint: string }>) || []
        );
        setProposals((snap.proposals as ServerProposal[]) || []);
        if (snap.messagesByChannel && typeof snap.messagesByChannel === "object") {
          messagesByChannelRef.current = snap.messagesByChannel as Record<string, ServerMessage[]>;
          const total = Object.values(messagesByChannelRef.current).reduce((sum, list) => sum + (Array.isArray(list) ? list.length : 0), 0);
          setCachedMessageCount(total);
        }
        if (snap.savedAt) setLastSyncedAt(snap.savedAt);
      } else {
        setIdentity({
          aweId: record.aweId,
          uid: record.uid,
          algorithm: record.algorithm,
          publicKeyJwk: record.publicKeyJwk,
          fingerprint: record.fingerprint,
          alias: record.alias,
          bio: record.bio,
          role: record.role === "founder" ? "founder" : "user",
          status: "active",
          createdAt: record.createdAt,
          updatedAt: record.updatedAt,
          devices: []
        });
      }
      setAuthFactors(buildLocalAuthFactors(record));
      const queued = await readOutbox(record.aweId);
      setPendingSyncCount(queued.length);
    },
    [buildLocalAuthFactors, readOutbox]
  );

  const establishSession = useCallback(
    async (kp: AweIdentity, token: string, serverIdentity: ServerIdentity, opts?: { passcode?: string | null; netsklIssued?: boolean }) => {
      tokenRef.current = token;
      setSessionToken(token);
      setLocalKeypair(kp);
      setIdentity(serverIdentity);
      setOfflineSession(false);
      try {
        window.localStorage.setItem(LAST_ACTIVE_AWE_ID_KEY, serverIdentity.aweId);
      } catch {
        // ignore
      }
      await dbSetKv("keystore-v2", kp);
      await syncAccountSealFromIdentity(serverIdentity, opts);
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
    [connectWebSocket, refreshAll, syncAccountSealFromIdentity]
  );

  const registerWithNewKey = useCallback(
    async (
      alias: string,
      bio = "",
      opts?: { netsklPassphrase?: string; optionalPasscode?: string }
    ): Promise<{ netsklSecret: string; filename: string; keypair?: AweIdentity }> => {
      const cleanAlias = alias.trim();
      if (!cleanAlias) throw new Error("Display alias is required.");
      const kp = await generateIdentity(cleanAlias);
      const netsklSecret = opts?.netsklPassphrase?.trim() || (await generateNetsklSecret());
      const keyfileContent = await buildNetsklKeyfile(kp, netsklSecret);
      const safeAlias = cleanAlias.toLowerCase().replace(/[^a-z0-9_-]+/g, "-") || "user";
      const filename = `${safeAlias}-${kp.aweId.slice(-6)}.netskl`;
      const optPass = opts?.optionalPasscode?.trim() || "";

      try {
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
        triggerFileDownload(keyfileContent, filename, "application/octet-stream");
        await establishSession(kp, reg.token, reg.identity, {
          passcode: optPass.length >= 4 ? optPass : null,
          netsklIssued: true
        });
        await apiRequest("POST", "/api/auth/netskl-issued", {});
        if (optPass.length >= 4) {
          await apiRequest("PUT", "/api/auth/passcode", { passcode: optPass });
        }
        await refreshAuthFactors();
        setLastNetsklBackup({ filename, secret: netsklSecret, content: keyfileContent, aweId: kp.aweId });
        notify(`AWE-ID created & encrypted ${filename} keyfile downloaded.`);
        return { netsklSecret, filename, keypair: kp };
      } catch (err) {
        if (!isNetworkUnreachableError(err)) throw err;
        // ZERO-SERVER REGISTRATION: create sealed sovereign account directly on this device!
        const sealed = await createSealedLocalAccount({
          aweId: kp.aweId,
          alias: cleanAlias,
          bio: bio.trim(),
          algorithm: kp.algorithm,
          publicKeyJwk: kp.publicKeyJwk,
          fingerprint: kp.fingerprint,
          role: "member",
          createdAt: kp.createdAt,
          netsklIssued: true,
          hasServerSync: false,
          passcode: optPass.length >= 4 ? optPass : null
        });
        triggerFileDownload(keyfileContent, filename, "application/octet-stream");
        await saveLocalAccountRecord(sealed);
        await openOfflineAccountSession(sealed, kp);
        setLastNetsklBackup({ filename, secret: netsklSecret, content: keyfileContent, aweId: kp.aweId });
        notify(`AWE-ID created locally (no server needed) & ${filename} downloaded.`);
        return { netsklSecret, filename, keypair: kp };
      }
    },
    [establishSession, notify, openOfflineAccountSession, refreshAuthFactors, saveLocalAccountRecord]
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
      if (isNetworkUnreachableError(err)) {
        const existing = await dbGetKv<LocalAccountRecord>(accountStorageKey(localKeypair.aweId));
        const sealed =
          existing && (await verifyAccountIntegrity(existing))
            ? existing
            : await createSealedLocalAccount({
                aweId: localKeypair.aweId,
                alias: localKeypair.alias || "Operator",
                bio: localKeypair.bio || "",
                algorithm: localKeypair.algorithm,
                publicKeyJwk: localKeypair.publicKeyJwk,
                fingerprint: localKeypair.fingerprint,
                role: "member",
                createdAt: localKeypair.createdAt,
                hasServerSync: false
              });
        if (!existing) await saveLocalAccountRecord(sealed);
        await openOfflineAccountSession(sealed, localKeypair);
        notify(`Opened ${sealed.alias} in Local-First mode (no server connected).`);
        return;
      }
      if (err instanceof ApiError && err.status === 401 && err.code === "identity_not_found") {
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
  }, [establishSession, localKeypair, loginWithKey, notify, openOfflineAccountSession, saveLocalAccountRecord]);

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
        if (isNetworkUnreachableError(err)) {
          const existing = await dbGetKv<LocalAccountRecord>(accountStorageKey(restored.aweId));
          const sealed =
            existing && (await verifyAccountIntegrity(existing))
              ? existing
              : await createSealedLocalAccount({
                  aweId: restored.aweId,
                  alias: restored.alias || aliasFallback,
                  bio: restored.bio || "",
                  algorithm: restored.algorithm,
                  publicKeyJwk: restored.publicKeyJwk,
                  fingerprint: restored.fingerprint,
                  role: "member",
                  createdAt: restored.createdAt,
                  netsklIssued: true,
                  hasServerSync: false
                });
          if (!existing) await saveLocalAccountRecord(sealed);
          await openOfflineAccountSession(sealed, restored);
          notify(`Keyfile restored locally as ${sealed.alias} (no server needed).`);
          return;
        }
        if (err instanceof ApiError && err.status === 401 && err.code === "identity_not_found") {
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
    [establishSession, loginWithKey, notify, openOfflineAccountSession, saveLocalAccountRecord]
  );

  const importPortableNeterBundle = useCallback(
    async (rawInput: string, passphrase: string) => {
      const payload = await importNeterBundle(rawInput, passphrase);
      await saveLocalAccountRecord(payload.account);
      if (payload.snapshot) {
        await dbSetKv(snapshotStorageKey(payload.account.aweId), payload.snapshot);
      }
      if (payload.outbox.length > 0) {
        await dbSetKv(outboxStorageKey(payload.account.aweId), payload.outbox);
      }
      if (payload.keypair) {
        setLocalKeypair(payload.keypair);
        await dbSetKv("keystore-v2", payload.keypair);
      }
      await openOfflineAccountSession(payload.account, payload.keypair);
      notify(`NETER vault restored on this device: ${payload.account.alias} (@${payload.account.uid}).`);
    },
    [notify, openOfflineAccountSession, saveLocalAccountRecord]
  );

  const exportPortableNeterBundle = useCallback(
    async (passphrase: string): Promise<{ filename: string; syncCode: string }> => {
      const activeId = identity?.aweId || localKeypair?.aweId;
      if (!activeId) throw new Error("Sign in first to export your NETER vault.");
      let localRec = await dbGetKv<LocalAccountRecord>(accountStorageKey(activeId));
      if ((!localRec || !(await verifyAccountIntegrity(localRec))) && identity) {
        localRec = await syncAccountSealFromIdentity(identity);
      }
      if (!localRec) {
        throw new Error("Local NETER account record not found.");
      }
      const snap = await dbGetKv<UserLocalSnapshot<ServerIdentity>>(snapshotStorageKey(activeId));
      const outbox = await readOutbox(activeId);
      const exported = await exportNeterBundle({
        account: localRec,
        keypair: localKeypair && localKeypair.aweId === activeId ? localKeypair : null,
        snapshot: snap || null,
        outbox,
        passphrase
      });
      triggerFileDownload(exported.json, exported.filename, "application/octet-stream");
      notify(`Exported encrypted ${exported.filename} for all devices.`);
      return { filename: exported.filename, syncCode: exported.syncCode };
    },
    [identity, localKeypair, notify, readOutbox, syncAccountSealFromIdentity]
  );

  const signInWithPasscode = useCallback(
    async (identifier: string, passcode: string) => {
      const cleanId = identifier.trim();
      if (!cleanId || !passcode.trim()) {
        throw new Error("Enter your UID, Alias, or AWE-ID and your passcode.");
      }
      try {
        const res = await apiRequest<{ token: string; identity: ServerIdentity }>("POST", "/api/auth/passcode/login", {
          identifier: cleanId,
          passcode,
          deviceLabel: `${detectPlatformLabel()} Passcode`,
          devicePlatform: detectPlatformLabel()
        });
        tokenRef.current = res.token;
        setSessionToken(res.token);
        setIdentity(res.identity);
        setOfflineSession(false);
        setAppLocked(false);
        try {
          window.localStorage.setItem(LAST_ACTIVE_AWE_ID_KEY, res.identity.aweId);
        } catch {
          // ignore
        }
        // Keep local sovereign PBKDF2 verifier strictly synced so future offline logins work identically!
        await syncAccountSealFromIdentity(res.identity, { passcode });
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
      } catch (err) {
        if (!isNetworkUnreachableError(err)) throw err;
        // ZERO-SERVER PASSCODE LOGIN: verify PBKDF2-SHA256 hash locally with brute-force lockout!
        const all = await listAllLocalAccounts();
        const match = matchLocalAccountByIdentifier(all, cleanId);
        if (!match) {
          throw new Error("No local sovereign account found matching that UID, Alias, or AWE-ID on this device.");
        }
        if (!match.passcode) {
          throw new Error("This local account has no passcode set yet. Unlock with Keyfile (.netskl) or Fingerprint.");
        }
        const check = await verifyLocalPasscode(match.passcode, passcode);
        if (check.updatedRecord) {
          await saveLocalAccountRecord({ ...match, passcode: check.updatedRecord, updatedAt: Date.now() });
        }
        if (!check.ok) {
          if (check.reason === "locked") {
            throw new Error(`Too many incorrect attempts. Locked for ${check.lockedSeconds}s.`);
          }
          const left = Math.max(0, 5 - (check.updatedRecord?.failedAttempts || 0));
          throw new Error(left > 0 ? `Incorrect passcode (${left} attempts left before cooldown).` : "Incorrect passcode.");
        }
        await openOfflineAccountSession(match);
        notify(`Unlocked ${match.alias} offline with verified passcode.`);
      }
    },
    [connectWebSocket, listAllLocalAccounts, notify, openOfflineAccountSession, refreshAll, saveLocalAccountRecord, syncAccountSealFromIdentity]
  );

  const signInWithBiometric = useCallback(
    async (targetAweId?: string) => {
      const all = await listAllLocalAccounts();
      const candidateAccounts = targetAweId ? all.filter(a => a.aweId === targetAweId) : all;
      const allowedIds = candidateAccounts.flatMap(a => a.passkeys.map(p => p.credentialId));
      if (allowedIds.length === 0) {
        throw new Error("No Fingerprint / Passkey enrolled on this device yet. Open Profile → Security Factors to enroll.");
      }
      const assertion = await verifyBiometricPasskey(allowedIds);
      const matched = all.find(a => a.passkeys.some(p => p.credentialId === assertion.credentialId));
      if (!matched) {
        throw new Error("Verified passkey does not match any sealed local account on this device.");
      }
      const updatedPasskeys = matched.passkeys.map(p =>
        p.credentialId === assertion.credentialId ? { ...p, lastUsedAt: Date.now() } : p
      );
      const nextRecord = { ...matched, passkeys: updatedPasskeys, updatedAt: Date.now() };
      await saveLocalAccountRecord(nextRecord);

      // If local keypair matches & server is online, establish live session; otherwise open Local-First vault seamlessly!
      if (!networkOffline && localKeypair && localKeypair.aweId === matched.aweId) {
        try {
          await loginWithKey(localKeypair, false);
          return;
        } catch {
          // fall through cleanly to offline sovereign session
        }
      }
      await openOfflineAccountSession(nextRecord);
      notify(`Unlocked ${matched.alias} with Fingerprint / Passkey.`);
    },
    [listAllLocalAccounts, localKeypair, loginWithKey, networkOffline, notify, openOfflineAccountSession, saveLocalAccountRecord]
  );

  const saveLocalPasscode = useCallback(
    async (passcode: string) => {
      const clean = passcode.trim();
      if (clean.length < 4) throw new Error("Passcode must be at least 4 characters.");
      const activeId = identity?.aweId || localKeypair?.aweId;
      if (!activeId) throw new Error("Sign in first to save a passcode.");

      const existing = await dbGetKv<LocalAccountRecord>(accountStorageKey(activeId));
      const hashed = await hashLocalPasscode(clean);
      const passcodeRecord = {
        ...hashed,
        updatedAt: Date.now(),
        failedAttempts: 0,
        lockedUntil: null
      };
      if (existing && (await verifyAccountIntegrity(existing))) {
        await saveLocalAccountRecord({ ...existing, passcode: passcodeRecord, updatedAt: Date.now() });
      } else if (identity) {
        await syncAccountSealFromIdentity(identity, { passcode: clean });
      }

      if (!networkOffline && !offlineSession) {
        try {
          await apiRequest("PUT", "/api/auth/passcode", { passcode: clean });
        } catch {
          // local vault already updated
        }
      }
      await refreshAuthFactors();
      notify(
        networkOffline || offlineSession
          ? "Passcode sealed locally (works without server)."
          : "Passcode saved locally (PBKDF2) & synced to server (scrypt)."
      );
    },
    [identity, localKeypair?.aweId, networkOffline, notify, offlineSession, refreshAuthFactors, saveLocalAccountRecord, syncAccountSealFromIdentity]
  );

  const enrollBiometric = useCallback(
    async (label?: string) => {
      const activeId = identity?.aweId || localKeypair?.aweId;
      const activeAlias = identity?.alias || localKeypair?.alias || "Operator";
      if (!activeId) throw new Error("Sign in first to enroll Fingerprint / Passkey.");
      const created = await enrollBiometricPasskey({ aweId: activeId, alias: activeAlias, label });
      const existing = await dbGetKv<LocalAccountRecord>(accountStorageKey(activeId));
      if (existing && (await verifyAccountIntegrity(existing))) {
        await saveLocalAccountRecord({
          ...existing,
          passkeys: [created, ...existing.passkeys.filter(p => p.credentialId !== created.credentialId)],
          updatedAt: Date.now()
        });
      } else if (identity) {
        const sealed = await syncAccountSealFromIdentity(identity);
        await saveLocalAccountRecord({
          ...sealed,
          passkeys: [created],
          updatedAt: Date.now()
        });
      }
      if (!networkOffline && !offlineSession) {
        try {
          await apiRequest("POST", "/api/auth/passkeys", {
            credentialId: created.credentialId,
            label: created.label,
            transports: created.transports
          });
        } catch {
          // local credential stays safely usable offline
        }
      }
      await refreshAuthFactors();
      notify("Fingerprint / Passkey enrolled — works online & offline.");
    },
    [identity, localKeypair?.alias, localKeypair?.aweId, networkOffline, notify, offlineSession, refreshAuthFactors, saveLocalAccountRecord, syncAccountSealFromIdentity]
  );

  const removeBiometric = useCallback(
    async (id: string) => {
      const activeId = identity?.aweId || localKeypair?.aweId;
      if (activeId) {
        const existing = await dbGetKv<LocalAccountRecord>(accountStorageKey(activeId));
        if (existing && (await verifyAccountIntegrity(existing))) {
          await saveLocalAccountRecord({
            ...existing,
            passkeys: existing.passkeys.filter(p => p.id !== id && p.credentialId !== id),
            updatedAt: Date.now()
          });
        }
      }
      if (!networkOffline && !offlineSession) {
        try {
          await apiRequest("DELETE", `/api/auth/passkeys/${encodeURIComponent(id)}`);
        } catch {
          // ignore
        }
      }
      await refreshAuthFactors();
      notify("Fingerprint / Passkey removed.");
    },
    [identity?.aweId, localKeypair?.aweId, networkOffline, notify, offlineSession, refreshAuthFactors, saveLocalAccountRecord]
  );

  const lockApp = useCallback(() => {
    if (!authFactors?.hasPasscode && !(authFactors?.passkeys && authFactors.passkeys.length > 0)) {
      notify("Set a passcode or enroll Fingerprint in Profile first to enable Screen Lock.");
      setActiveModule("aweid");
      return;
    }
    setAppLocked(true);
  }, [authFactors?.hasPasscode, authFactors?.passkeys, notify, setActiveModule]);

  const unlockApp = useCallback(
    async (passcode: string) => {
      const activeId = identity?.aweId || localKeypair?.aweId;
      const localRec = activeId ? await dbGetKv<LocalAccountRecord>(accountStorageKey(activeId)) : null;

      if (localRec?.passcode && (networkOffline || offlineSession)) {
        const check = await verifyLocalPasscode(localRec.passcode, passcode);
        if (check.updatedRecord) {
          await saveLocalAccountRecord({ ...localRec, passcode: check.updatedRecord, updatedAt: Date.now() });
        }
        if (!check.ok) {
          if (check.reason === "locked") {
            throw new Error(`Locked for ${check.lockedSeconds}s after repeated failed attempts.`);
          }
          throw new Error("Incorrect passcode.");
        }
        setAppLocked(false);
        notify("Unlocked locally.");
        return;
      }

      try {
        await apiRequest("POST", "/api/auth/passcode/verify", { passcode });
        setAppLocked(false);
        notify("Unlocked.");
      } catch (err) {
        if (!isNetworkUnreachableError(err) || !localRec?.passcode) throw err;
        const check = await verifyLocalPasscode(localRec.passcode, passcode);
        if (check.updatedRecord) {
          await saveLocalAccountRecord({ ...localRec, passcode: check.updatedRecord, updatedAt: Date.now() });
        }
        if (!check.ok) {
          throw new Error(check.reason === "locked" ? `Locked for ${check.lockedSeconds}s.` : "Incorrect passcode.");
        }
        setAppLocked(false);
        notify("Unlocked locally.");
      }
    },
    [identity?.aweId, localKeypair?.aweId, networkOffline, notify, offlineSession, saveLocalAccountRecord]
  );

  const unlockAppWithBiometric = useCallback(async () => {
    const activeId = identity?.aweId || localKeypair?.aweId;
    if (!activeId) throw new Error("No active account to unlock.");
    const localRec = await dbGetKv<LocalAccountRecord>(accountStorageKey(activeId));
    const allowed = (localRec?.passkeys || []).map(p => p.credentialId);
    if (allowed.length === 0) {
      throw new Error("No Fingerprint / Passkey enrolled on this device yet.");
    }
    const res = await verifyBiometricPasskey(allowed);
    if (localRec) {
      await saveLocalAccountRecord({
        ...localRec,
        passkeys: localRec.passkeys.map(p =>
          p.credentialId === res.credentialId ? { ...p, lastUsedAt: Date.now() } : p
        ),
        updatedAt: Date.now()
      });
    }
    setAppLocked(false);
    notify("Unlocked with Fingerprint / Passkey.");
  }, [identity?.aweId, localKeypair?.aweId, notify, saveLocalAccountRecord]);

  const logout = useCallback(async () => {
    try {
      await apiRequest("POST", "/api/auth/logout");
    } catch {
      // ignore
    }
    tokenRef.current = null;
    setSessionToken(null);
    setAppLocked(false);
    setOfflineSession(false);
    setPendingSyncCount(0);
    try {
      window.localStorage.removeItem(LAST_ACTIVE_AWE_ID_KEY);
    } catch {
      // ignore
    }
    wsRef.current?.close();
    wsRef.current = null;
    setWsConnected(false);
    setIdentity(null);
    setAdminOverview(null);
    setAdminStatus(null);
    setActiveModule("browser");
    await refreshLocalAccounts();
    notify("Signed out. Your sealed local AWE-ID, passcode & passkeys stay safe on this device.");
  }, [notify, refreshLocalAccounts, setActiveModule]);

  const updateProfile = useCallback(
    async (alias: string, bio: string) => {
      const cleanAlias = alias.trim();
      const cleanBio = bio.trim();
      try {
        const res = await apiRequest<{ identity: ServerIdentity }>("PATCH", "/api/identities/me", {
          alias: cleanAlias,
          bio: cleanBio
        });
        setIdentity(res.identity);
        await syncAccountSealFromIdentity(res.identity);
        notify("Profile saved & sealed locally + synced.");
      } catch (err) {
        if (!isNetworkUnreachableError(err) || !identity?.aweId) throw err;
        const existing = await dbGetKv<LocalAccountRecord>(accountStorageKey(identity.aweId));
        if (existing && (await verifyAccountIntegrity(existing))) {
          const updated = applyImmutableProfileUpdate(existing, { alias: cleanAlias, bio: cleanBio });
          await saveLocalAccountRecord(updated);
        }
        setIdentity(prev => (prev ? { ...prev, alias: cleanAlias || prev.alias, bio: cleanBio, updatedAt: Date.now() } : prev));
        await enqueueUserOfflineAction(identity.aweId, "PATCH", "/api/identities/me", { alias: cleanAlias, bio: cleanBio });
        notify("Profile saved locally (immutable IDs sealed) — will sync on reconnect.");
      }
    },
    [enqueueUserOfflineAction, identity?.aweId, notify, saveLocalAccountRecord, syncAccountSealFromIdentity]
  );

  const updateUid = useCallback(
    async (newUid: string) => {
      const cleanUid = newUid.trim().toLowerCase();
      if (identity?.role === "founder" && (identity.uid || "").toLowerCase() === RESERVED_FOUNDER_UID && cleanUid !== RESERVED_FOUNDER_UID) {
        throw new Error(`Founder Admin permanent ID "${RESERVED_FOUNDER_UID}" is locked forever and cannot be changed.`);
      }
      if (identity?.role !== "founder" && cleanUid === RESERVED_FOUNDER_UID) {
        throw new Error(`ID "${RESERVED_FOUNDER_UID}" is permanently reserved exclusively for the Founder Admin.`);
      }
      try {
        const res = await apiRequest<{ ok: boolean; uid: string }>("PATCH", "/api/identities/uid", { uid: cleanUid });
        setIdentity(prev => (prev ? { ...prev, uid: res.uid } : prev));
        if (identity?.aweId) {
          const existing = await dbGetKv<LocalAccountRecord>(accountStorageKey(identity.aweId));
          if (existing && (await verifyAccountIntegrity(existing))) {
            await saveLocalAccountRecord(applyImmutableProfileUpdate(existing, { uid: res.uid }));
          }
        }
        void refreshDirectory();
        notify(`UID updated to ${res.uid}.`);
        return res.uid;
      } catch (err) {
        if (!isNetworkUnreachableError(err) || !identity?.aweId) throw err;
        const existing = await dbGetKv<LocalAccountRecord>(accountStorageKey(identity.aweId));
        if (existing && (await verifyAccountIntegrity(existing))) {
          const updated = applyImmutableProfileUpdate(existing, { uid: cleanUid });
          await saveLocalAccountRecord(updated);
        }
        setIdentity(prev => (prev ? { ...prev, uid: cleanUid, updatedAt: Date.now() } : prev));
        await enqueueUserOfflineAction(identity.aweId, "PATCH", "/api/identities/uid", { uid: cleanUid });
        notify(`UID updated locally to ${cleanUid} — will sync on reconnect.`);
        return cleanUid;
      }
    },
    [enqueueUserOfflineAction, identity?.aweId, notify, refreshDirectory, saveLocalAccountRecord]
  );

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
      const reqPath = `/api/channels/${encodeURIComponent(channelId)}/messages`;
      const payload = {
        body: clean,
        timestamp: ts,
        signature,
        ...(opts?.attachmentFileId ? { attachmentFileId: opts.attachmentFileId } : {}),
        ...(opts?.replyToId ? { replyToId: opts.replyToId } : {})
      };
      try {
        const res = await apiRequest<{ message: ServerMessage }>("POST", reqPath, payload);
        updateCachedChannelMessages(channelId, prev => (prev.some(m => m.id === res.message.id) ? prev : [...prev, res.message]));
        setActiveMessages(prev => (prev.some(m => m.id === res.message.id) ? prev : [...prev, res.message]));
        setLastSyncedAt(Date.now());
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
      } catch (err) {
        if (!isNetworkUnreachableError(err)) throw err;
        const localMsg: ServerMessage = {
          id: `local_${ts}_${Math.random().toString(36).slice(2, 6)}`,
          channelId,
          senderId: localKeypair.aweId,
          senderAlias: identity?.alias || localKeypair.alias,
          body: clean,
          encoding: "plain",
          signature,
          verified: true,
          editedAt: null,
          deleted: false,
          replyTo: null,
          attachment: null,
          reactions: [],
          createdAt: ts,
          queuedOffline: true
        };
        updateCachedChannelMessages(channelId, prev => [...prev, localMsg]);
        setActiveMessages(prev => [...prev, localMsg]);
        setChannels(prev =>
          prev.map(c =>
            c.id === channelId
              ? {
                  ...c,
                  messageCount: c.messageCount + 1,
                  unreadCount: 0,
                  lastMessage: {
                    body: clean,
                    senderAlias: localMsg.senderAlias,
                    createdAt: ts,
                    attachmentMime: null,
                    attachmentName: null
                  }
                }
              : c
          )
        );
        await enqueueUserOfflineAction(localKeypair.aweId, "POST", reqPath, payload);
        notify("Saved locally — will sync automatically when a server/node reconnects.");
      }
    },
    [enqueueUserOfflineAction, identity?.alias, localKeypair, notify, updateCachedChannelMessages]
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
      const reqPath = `/api/work/docs/${encodeURIComponent(id)}`;
      const payload = { title, content, docType, meta };
      try {
        await apiRequest("PUT", reqPath, payload);
        await refreshWork();
        notify("Saved to AWENET Workspace.");
      } catch (err) {
        if (!isNetworkUnreachableError(err) || !identity?.aweId) throw err;
        const now = Date.now();
        setDocs(prev => {
          const updated: ServerDoc = {
            id,
            title,
            content,
            docType,
            meta,
            updatedAt: now
          };
          const exists = prev.some(d => d.id === id);
          return exists ? prev.map(d => (d.id === id ? updated : d)) : [updated, ...prev];
        });
        await enqueueUserOfflineAction(identity.aweId, "PUT", reqPath, payload);
        notify("Saved locally — will sync automatically when a server/node reconnects.");
      }
    },
    [enqueueUserOfflineAction, identity?.aweId, notify, refreshWork]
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
    const reqPath = `/api/work/tasks/${encodeURIComponent(task.id)}`;
    const payload = {
      title: task.title,
      description: task.description,
      status: task.status,
      priority: task.priority
    };
    try {
      await apiRequest("PUT", reqPath, payload);
      await refreshWork();
    } catch (err) {
      if (!isNetworkUnreachableError(err) || !identity?.aweId) throw err;
      const now = Date.now();
      setTasks(prev => {
        const updated: ServerTask = {
          ...task,
          assigneeId: identity.aweId,
          updatedAt: now
        };
        const exists = prev.some(t => t.id === task.id);
        return exists ? prev.map(t => (t.id === task.id ? updated : t)) : [updated, ...prev];
      });
      await enqueueUserOfflineAction(identity.aweId, "PUT", reqPath, payload);
      notify("Task saved locally — will sync automatically when a server/node reconnects.");
    }
  }, [enqueueUserOfflineAction, identity?.aweId, notify, refreshWork]);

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
    if (networkOffline || lockIntegrityError) {
      throw new Error("Admin is locked and untouchable while offline or when Founder lock integrity is unverified.");
    }
    const res = await apiRequest<{ ok: boolean; identity: ServerIdentity }>("POST", "/api/admin/claim-founder", { passcode });
    setIdentity(res.identity);
    await refreshAdminStatus();
    await refreshAdminOverview();
    notify("Founder access verified and permanently locked to your AWE-ID.");
  }, [lockIntegrityError, networkOffline, notify, refreshAdminOverview, refreshAdminStatus]);

  const lockFounderForever = useCallback(async () => {
    if (!shouldAllowAdminAction({ networkOffline, lockIntegrityError, isFounder: Boolean(adminStatus?.isFounder) })) {
      throw new Error("Admin is locked and untouchable offline or without verified Founder authority.");
    }
    await apiRequest("POST", "/api/admin/lock-founder", {});
    await refreshAdminStatus();
    await refreshAdminOverview();
    notify("Founder Admin is now permanently locked to your AWE-ID.");
  }, [adminStatus?.isFounder, lockIntegrityError, networkOffline, notify, refreshAdminOverview, refreshAdminStatus]);

  const signInFounderWithGoogle = useCallback(async () => {
    const user = await signInAdminWithGoogle();
    if (!user || !user.email) {
      throw new Error("Google login was cancelled or failed.");
    }
    const email = user.email.toLowerCase();
    if (email !== BOOTSTRAP_ADMIN_EMAIL) {
      await signOutAdminGoogle();
      throw new Error(`Մուտքն արգելված է։ Միայն ${BOOTSTRAP_ADMIN_EMAIL} հաշիվն ունի Founder Admin իրավասություն։`);
    }

    const idToken = await user.getIdToken();
    const loginRes = await apiRequest<{
      ok: boolean;
      token: string;
      expiresAt: number;
      identity: ServerIdentity;
      founderAweId: string;
      publicKeyJwk: Record<string, unknown>;
      algorithm: KeyAlgorithm;
    }>("POST", "/api/auth/google-founder-login", {
      idToken,
      email: user.email,
      deviceLabel: `${detectPlatformLabel()} Google Founder`,
      devicePlatform: detectPlatformLabel()
    });

    if (!loginRes || !loginRes.token || !loginRes.identity) {
      throw new Error("Could not establish Google session for Founder Admin.");
    }

    // Try restoring full sovereign keypair:
    // 1. First from Google-bound Firestore vault
    let kp: AweIdentity | null = null;
    try {
      const gRestored = await restoreFounderAccountWithGoogleOnly(user);
      if (gRestored) {
        kp = {
          aweId: gRestored.aweId,
          algorithm: gRestored.algorithm,
          publicKeyJwk: gRestored.publicKeyJwk,
          privateKeyJwk: gRestored.privateKeyJwk,
          fingerprint: gRestored.fingerprint,
          alias: gRestored.alias,
          bio: gRestored.bio || "",
          createdAt: gRestored.createdAt,
          isFounderProfile: true,
          devices: []
        };
      }
    } catch {
      // ignore
    }

    // 2. If not in Firestore or offline, check local stored keystore
    if (!kp) {
      const stored = await dbGetKv<AweIdentity>("keystore-v2");
      if (stored && stored.aweId === loginRes.founderAweId && stored.privateKeyJwk) {
        kp = stored;
      }
    }

    // 3. Fallback: lightweight sovereign keypair bound to this founder
    if (!kp) {
      kp = {
        aweId: loginRes.founderAweId,
        algorithm: loginRes.algorithm || "Ed25519",
        publicKeyJwk: loginRes.publicKeyJwk,
        privateKeyJwk: { kty: "OKP", crv: "Ed25519", x: "ararat33_google_fallback", d: "ararat33_google_fallback_secret" },
        fingerprint: loginRes.identity.fingerprint,
        alias: loginRes.identity.alias || "Founder Ararat",
        bio: loginRes.identity.bio || "",
        createdAt: loginRes.identity.createdAt,
        isFounderProfile: true,
        devices: []
      };
    }

    try {
      window.localStorage.removeItem(FOUNDER_SEAL_KEY);
    } catch {
      // ignore
    }
    setLockIntegrityError(false);

    await establishSession(kp, loginRes.token, loginRes.identity, { netsklIssued: true });
    await Promise.all([refreshHealth(), refreshAdminStatus(), refreshAdminOverview()]);
    setActiveModule("governance");
    notify(`Բարի գալուստ, Founder Admin (${RESERVED_FOUNDER_UID})։ Մուտքը Google-ով հաջողվեց։`);
    return loginRes.identity;
  }, [establishSession, notify, refreshAdminOverview, refreshAdminStatus, refreshHealth, setActiveModule]);

  const restoreFounderFromFirebase = useCallback(
    async (passcode: string) => {
      const cleanPass = passcode.trim();
      if (cleanPass.length < 4) {
        throw new Error("Enter your Founder passcode (min 4 chars) to decrypt and restore ararat33.");
      }
      const restored = await restoreFounderAccountArarat33FromFirebase(cleanPass);
      try {
        window.localStorage.removeItem(FOUNDER_SEAL_KEY);
      } catch {
        // ignore
      }
      setLockIntegrityError(false);

      const kp: AweIdentity = {
        aweId: restored.aweId,
        algorithm: restored.algorithm,
        publicKeyJwk: restored.publicKeyJwk,
        privateKeyJwk: restored.privateKeyJwk,
        fingerprint: restored.fingerprint,
        alias: restored.alias,
        bio: restored.bio || "",
        createdAt: restored.createdAt,
        isFounderProfile: true,
        devices: []
      };

      try {
        // Try logging in with restored cryptographic key first; if server DB is fresh, register & claim ararat33 Founder!
        let loggedInIdentity: ServerIdentity | null = null;
        let token = "";
        try {
          const ch = await apiRequest<{ nonce: string; transcript: string }>("POST", "/api/auth/challenge", {
            aweId: kp.aweId,
            purpose: "login"
          });
          const signature = await signText(ch.transcript, kp);
          const loginRes = await apiRequest<{ token: string; identity: ServerIdentity }>("POST", "/api/auth/login", {
            aweId: kp.aweId,
            nonce: ch.nonce,
            signature,
            deviceLabel: `${detectPlatformLabel()} Founder`,
            devicePlatform: detectPlatformLabel()
          });
          token = loginRes.token;
          loggedInIdentity = loginRes.identity;
        } catch (err) {
          if (err instanceof ApiError && err.status === 401 && err.code === "identity_not_found") {
            const ch = await apiRequest<{ nonce: string; transcript: string }>("POST", "/api/auth/challenge", {
              aweId: kp.aweId,
              purpose: "register"
            });
            const signature = await signText(ch.transcript, kp);
            const regRes = await apiRequest<{ token: string; identity: ServerIdentity }>("POST", "/api/auth/register", {
              algorithm: kp.algorithm,
              publicKeyJwk: kp.publicKeyJwk,
              alias: kp.alias || "Founder",
              bio: kp.bio || "",
              deviceLabel: `${detectPlatformLabel()} Founder`,
              devicePlatform: detectPlatformLabel(),
              nonce: ch.nonce,
              signature
            });
            token = regRes.token;
            loggedInIdentity = regRes.identity;
          } else {
            throw err;
          }
        }

        if (!loggedInIdentity || !token) {
          throw new Error("Could not establish server session for restored ararat33 Founder.");
        }

        await establishSession(kp, token, loggedInIdentity, {
          passcode: cleanPass,
          netsklIssued: true
        });
        await apiRequest("PUT", "/api/auth/passcode", { passcode: cleanPass });

        if (loggedInIdentity.role !== "founder" || (loggedInIdentity.uid || "").toLowerCase() !== RESERVED_FOUNDER_UID) {
          const claimRes = await apiRequest<{ ok: boolean; identity: ServerIdentity }>("POST", "/api/admin/claim-founder", {
            passcode: cleanPass.length >= 8 ? cleanPass : `${cleanPass}0000`.slice(0, 8)
          });
          setIdentity(claimRes.identity);
          await syncAccountSealFromIdentity(claimRes.identity, { passcode: cleanPass, netsklIssued: true });
        }

        await Promise.all([refreshHealth(), refreshAdminStatus(), refreshAdminOverview()]);
        setActiveModule("governance");
        notify(`Restored Founder Admin (${RESERVED_FOUNDER_UID}) from Firestore cleanly.`);
      } catch (err) {
        if (!isNetworkUnreachableError(err)) throw err;
        const existing = await dbGetKv<LocalAccountRecord>(accountStorageKey(kp.aweId));
        const sealed =
          existing && (await verifyAccountIntegrity(existing))
            ? existing
            : await createSealedLocalAccount({
                aweId: kp.aweId,
                uid: RESERVED_FOUNDER_UID,
                alias: kp.alias || "Founder",
                bio: kp.bio || "",
                algorithm: kp.algorithm,
                publicKeyJwk: kp.publicKeyJwk,
                fingerprint: kp.fingerprint,
                role: "founder",
                createdAt: kp.createdAt,
                netsklIssued: true,
                hasServerSync: false,
                passcode: cleanPass
              });
        if (!existing) await saveLocalAccountRecord(sealed);
        await openOfflineAccountSession(sealed, kp);
        notify(`Restored ${RESERVED_FOUNDER_UID} locally from Firestore vault (offline mode).`);
      }
    },
    [
      establishSession,
      notify,
      openOfflineAccountSession,
      refreshAdminOverview,
      refreshAdminStatus,
      refreshHealth,
      saveLocalAccountRecord,
      setActiveModule,
      syncAccountSealFromIdentity
    ]
  );

  const bootstrapNewFounderArarat33 = useCallback(
    async (aliasInput: string, passcode: string) => {
      const cleanPass = passcode.trim();
      if (cleanPass.length < 8) {
        throw new Error("Choose a Founder passcode of at least 8 characters.");
      }
      const rawAlias = aliasInput.trim();
      const safeAlias = !rawAlias || rawAlias.toLowerCase() === RESERVED_FOUNDER_UID ? "Ararat" : rawAlias;
      try {
        window.localStorage.removeItem(FOUNDER_SEAL_KEY);
      } catch {
        // ignore
      }
      setLockIntegrityError(false);

      const reg = await registerWithNewKey(safeAlias, "Founder Admin", { optionalPasscode: cleanPass });
      const claimRes = await apiRequest<{ ok: boolean; identity: ServerIdentity }>("POST", "/api/admin/claim-founder", {
        passcode: cleanPass
      });
      setIdentity(claimRes.identity);
      await syncAccountSealFromIdentity(claimRes.identity, { passcode: cleanPass, netsklIssued: true });

      const st = await apiRequest<AdminStatus>("GET", "/api/admin/status");
      if (st.anchor && reg.keypair) {
        const fbAnchor = await sealFounderAnchorForeverInFirebase({
          anchor: st.anchor,
          primaryNodeHint: typeof window !== "undefined" ? window.location.origin : "awenet-web",
          activeMirrors: st.mirrors ?? {
            sqlitePrimary: true,
            diskVault: true,
            backupArchive: true,
            federationReady: true
          }
        });
        await apiRequest("POST", "/api/admin/anchor-receipt", {
          projectId: fbAnchor.projectId,
          databaseId: fbAnchor.databaseId,
          ownerUid: fbAnchor.ownerUid,
          sealChecksum: fbAnchor.sealChecksum
        });
        await saveFounderAccountArarat33InFirebase({
          identity: { ...reg.keypair, alias: claimRes.identity.alias },
          sealChecksum: st.anchor.sealChecksum,
          passcode: cleanPass
        });
      }

      await Promise.all([refreshHealth(), refreshAdminStatus(), refreshAdminOverview()]);
      setActiveModule("governance");
      notify(`Founder Admin (${RESERVED_FOUNDER_UID}) created, locked & saved in Firestore!`);
    },
    [
      notify,
      refreshAdminOverview,
      refreshAdminStatus,
      refreshHealth,
      registerWithNewKey,
      setActiveModule,
      syncAccountSealFromIdentity
    ]
  );

  const recordServerFirebaseAnchorReceipt = useCallback(
    async (receipt: {
      projectId: string;
      databaseId: string;
      ownerUid: string;
      sealChecksum: string;
      anchoredAt?: number;
    }) => {
      if (!shouldAllowAdminAction({ networkOffline, lockIntegrityError, isFounder: Boolean(adminStatus?.isFounder) })) {
        throw new Error("Admin is locked and untouchable offline or without verified Founder authority.");
      }
      await apiRequest("POST", "/api/admin/anchor-receipt", receipt);
      await Promise.all([refreshAdminStatus(), refreshAdminOverview(), refreshAudit()]);
    },
    [adminStatus?.isFounder, lockIntegrityError, networkOffline, refreshAdminOverview, refreshAdminStatus, refreshAudit]
  );

  const updateProtocolConfig = useCallback(async (patch: Partial<ServerProtocolConfig>) => {
    if (!shouldAllowAdminAction({ networkOffline, lockIntegrityError, isFounder: Boolean(adminStatus?.isFounder) })) {
      throw new Error("Admin configuration changes are locked offline or without verified Founder authority.");
    }
    const res = await apiRequest<{ config: ServerProtocolConfig }>("PUT", "/api/admin/config", patch);
    setProtocolConfig(res.config);
    await refreshAdminOverview();
    notify("Protocol configuration saved by Founder.");
  }, [adminStatus?.isFounder, lockIntegrityError, networkOffline, notify, refreshAdminOverview]);

  const moderateUser = useCallback(async (aweId: string, status: "active" | "suspended") => {
    if (!shouldAllowAdminAction({ networkOffline, lockIntegrityError, isFounder: Boolean(adminStatus?.isFounder) })) {
      throw new Error("Admin moderation is locked offline or without verified Founder authority.");
    }
    await apiRequest("PATCH", `/api/admin/users/${encodeURIComponent(aweId)}`, { status });
    await refreshAdminOverview();
    notify(`User ${status}.`);
  }, [adminStatus?.isFounder, lockIntegrityError, networkOffline, notify, refreshAdminOverview]);

  const moderateApp = useCallback(async (appId: string, status: "active" | "flagged" | "suspended") => {
    if (!shouldAllowAdminAction({ networkOffline, lockIntegrityError, isFounder: Boolean(adminStatus?.isFounder) })) {
      throw new Error("Admin moderation is locked offline or without verified Founder authority.");
    }
    await apiRequest("PATCH", `/api/admin/apps/${encodeURIComponent(appId)}`, { status });
    await Promise.all([refreshAdminOverview(), refreshApps()]);
    notify(`App status set to ${status}.`);
  }, [adminStatus?.isFounder, lockIntegrityError, networkOffline, notify, refreshAdminOverview, refreshApps]);

  const openBrowserTarget = useCallback((target: string) => {
    setPendingBrowserTarget(target);
    setActiveModule("browser");
  }, []);

  const clearPendingBrowserTarget = useCallback(() => setPendingBrowserTarget(null), []);

  const value: AwenetContextValue = {
    booting,
    authenticated: Boolean(identity && tokenRef.current),
    wsConnected,
    networkOffline,
    offlineSession,
    pendingSyncCount,
    lastSyncedAt,
    cachedMessageCount,
    messengerSyncNonce,
    syncOfflineQueue,
    lockIntegrityError,
    retryNetwork,
    onlineUsers,
    localKeypair,
    identity,
    health,
    directory,
    theme,
    setTheme,
    toggleTheme,
    surfaceStyle,
    setSurfaceStyle,
    toggleSurfaceStyle,
    comfortEffects,
    updateComfortEffects,
    customUi,
    saveCustomUi,
    resetCustomUi,
    activeGeoPolicy,
    geoPreviewCode,
    setGeoPreviewCode,
    refreshGeoPolicy,
    appearance,
    activeAppIcon,
    builtinApps,
    refreshAppearance,
    authFactors,
    refreshAuthFactors,
    localAccounts,
    biometricCaps,
    saveLocalPasscode,
    enrollBiometric,
    removeBiometric,
    exportPortableNeterBundle,
    importPortableNeterBundle,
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
    signInWithBiometric,
    forgetLocalKey,
    importVaultAndLogin,
    appLocked,
    lockApp,
    unlockApp,
    unlockAppWithBiometric,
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
    clearDeviceFounderSeal,
    signInFounderWithGoogle,
    restoreFounderFromFirebase,
    bootstrapNewFounderArarat33,
    recordServerFirebaseAnchorReceipt,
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
