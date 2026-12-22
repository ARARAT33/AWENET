export type ModuleId =
  | "overview"
  | "browser"
  | "messenger"
  | "works"
  | "cloud"
  | "meshnet"
  | "awework"
  | "onebank"
  | "appstore"
  | "marketplace"
  | "developer"
  | "twonode"
  | "nodesmap"
  | "aweid"
  | "storage"
  | "knowledge"
  | "social"
  | "compute"
  | "protocol"
  | "security"
  | "payments"
  | "governance";

export type KeyAlgorithm = "Ed25519" | "ECDSA-P256";

export interface LinkedDevice {
  id: string;
  label: string;
  platform: string;
  addedAt: number;
  lastActiveAt: number;
  current?: boolean;
}

export interface AweIdentity {
  aweId: string;
  algorithm: KeyAlgorithm;
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
  fingerprint: string;
  alias: string;
  bio: string;
  createdAt: number;
  devices: LinkedDevice[];
  isFounderProfile: boolean;
}

export interface StorageFile {
  id: string;
  cid: string;
  name: string;
  mimeType: string;
  size: number;
  blob: Blob;
  addedAt: number;
  pinned: boolean;
  replicas: number;
  ownerId: string;
  category: "file" | "site" | "attachment" | "document";
}

export interface AweSite {
  domain: string; // e.g. welcome.awe
  title: string;
  description: string;
  category: string;
  ownerId: string;
  cid: string;
  html: string;
  updatedAt: number;
  replicatedBy: number;
  signature?: string;
}

export interface AweApp {
  id: string;
  name: string;
  category: "Productivity" | "Design" | "Development" | "Finance" | "Community" | "Whiteboard";
  description: string;
  version: string;
  authorId: string;
  price: number; // ONECOIN (0 = free)
  launchType: "awe" | "external" | "builtin";
  url: string;
  mark: string;
  installed: boolean;
  favorite: boolean;
  installs: number;
  createdAt: number;
}

export interface ChatChannel {
  id: string;
  name: string;
  kind: "group" | "dm";
  description: string;
  peerId?: string;
  createdAt: number;
}

export interface ChatMessage {
  id: string;
  channelId: string;
  senderId: string;
  senderLabel: string;
  text: string;
  timestamp: number;
  signature: string;
  publicKeyJwk: JsonWebKey;
  algorithm: KeyAlgorithm;
  verified?: boolean;
  attachment?: {
    cid: string;
    name: string;
    size: number;
  };
  transport: "local" | "broadcast" | "webrtc";
}

export interface WorkDoc {
  id: string;
  title: string;
  content: string;
  updatedAt: number;
  authorId: string;
  cid?: string;
  publishedDomain?: string;
}

export type TaskStatus = "todo" | "in_progress" | "done";

export interface WorkTask {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: "Low" | "Normal" | "High";
  assigneeId: string;
  createdAt: number;
  updatedAt: number;
}

export type LedgerTxType = "genesis" | "reward" | "transfer" | "purchase" | "tip";

export interface LedgerTx {
  id: string;
  index: number;
  type: LedgerTxType;
  from: string;
  to: string;
  amount: number;
  memo: string;
  timestamp: number;
  prevHash: string;
  txHash: string;
  signature: string;
  algorithm: KeyAlgorithm;
  publicKeyJwk?: JsonWebKey;
}

export interface ResourceAllocation {
  cpuCores: number;
  maxCpuCores: number;
  gpuPercent: number;
  ramGb: number;
  maxRamGb: number;
  storageGb: number;
  bandwidthMbps: number;
}

export interface ResourcePricing {
  cpuPerEpoch: number;
  gpuPerEpoch: number;
  ramPerGb: number;
  storagePerGb: number;
  bandwidthPerGb: number;
}

export interface NodeConfig {
  nodeId: string;
  clusterName: string;
  online: boolean;
  relayEnabled: boolean;
  dhtEnabled: boolean;
  autoVerify: boolean;
  allocation: ResourceAllocation;
  pricing: ResourcePricing;
  completedEpochs: number;
  lastProofHash: string;
  lastProofAt: number | null;
}

export interface MeshPeer {
  nodeId: string;
  transport: "local" | "broadcast" | "webrtc" | "dht-ref";
  protocol: "QUIC" | "WebRTC" | "Relay" | "Broadcast";
  region: string;
  latencyMs: number;
  cpuOffered: number;
  gpuOffered: number;
  ramGbOffered: number;
  storageGbOffered: number;
  bandwidthMbps: number;
  pricePerEpoch: number;
  uptimePercent: number;
  links: string[];
  lastSeen: number;
  online: boolean;
  simulated?: boolean;
}

export interface GovernanceParams {
  minKeyAlgorithm: "Ed25519 or ECDSA-P256" | "Ed25519 only";
  requireSignedMessages: boolean;
  requireNodeVerification: boolean;
  openRegistration: boolean;
  allowUnlimitedDevices: boolean;
  rewardEpochSeconds: number;
  maxFileSizeMb: number;
  marketplaceFeePercent: number;
  baseRewardPerEpoch: number;
  relayPolicy: "Open Community Relay" | "Verified Peers Only";
  updatedAt: number;
  updatedBy: string;
}

export interface GovernanceProposal {
  id: string;
  title: string;
  summary: string;
  category: "Protocol" | "Economy" | "Security" | "Ecosystem";
  authorId: string;
  createdAt: number;
  status: "Open" | "Adopted" | "Rejected";
  votes: Record<string, { choice: "for" | "against" | "abstain"; signature: string; timestamp: number }>;
}

export interface AuditEntry {
  id: string;
  actorId: string;
  action: string;
  detail: string;
  timestamp: number;
  signature?: string;
}

export interface ResourceProviderOffer {
  id: string;
  nodeId: string;
  resourceType: "Storage" | "Compute" | "GPU" | "Bandwidth";
  label: string;
  unitLabel: string;
  price: number;
  availability: string;
}

export interface MeshEnvelope {
  kind:
    | "peer_announce"
    | "peer_bye"
    | "chat_message"
    | "site_publish"
    | "app_publish"
    | "task_upsert"
    | "proposal_upsert"
    | "proposal_vote"
    | "ledger_tx";
  senderNodeId: string;
  sentAt: number;
  payload: unknown;
}
