export interface BroadcastItem {
  id: string;
  title: string;
  message: string;
  severity: "info" | "warning" | "critical";
  active?: boolean;
  createdAt: number;
}

export interface CommandCenterMetrics {
  totalUsers: number;
  activeUsers: number;
  suspendedUsers: number;
  activeSessions: number;
  totalDevices: number;
  totalPasskeys: number;
  totalNodes: number;
  onlineNodes: number;
  totalCpu: number;
  totalRamGb: number;
  totalStorageGb: number;
  totalBandwidthMbps: number;
  avgReputation: number;
  totalClusters: number;
  totalCloudInstances: number;
  runningCloudInstances: number;
  cloudRevenueOnecoin: number;
  totalSites: number;
  totalApps: number;
  flaggedApps: number;
  openReports: number;
  totalChannels: number;
  totalMessages: number;
  totalFiles: number;
  totalDistributedObjects: number;
  activeListings: number;
  completedOrders: number;
  openBounties: number;
  pendingSubmissions: number;
  openWorks: number;
  openProposals: number;
  circulatingSupply: number;
  onebankFeeRevenue: number;
  totalLedgerVolume: number;
  totalJournalEntries: number;
  dbFileSizeBytes: number;
  walFileSizeBytes: number;
  integrityOk: boolean;
  wsConnections: number;
}

export interface CommandCenterUser {
  aweId: string;
  uid: string;
  alias: string;
  bio: string;
  algorithm: string;
  fingerprint: string;
  role: string;
  status: string;
  hasPasscode: boolean;
  netsklIssuedAt: number | null;
  createdAt: number;
  activeSessions: number;
  deviceCount: number;
  nodeCount: number;
  siteCount: number;
  appCount: number;
  balance: number;
}

export interface CommandCenterPayload {
  metrics: CommandCenterMetrics;
  ledgerIntegrity: { valid: boolean; checkedEntries: number; brokenAtIndex?: number; reason?: string };
  users: CommandCenterUser[];
  sites: Array<{
    domain: string;
    tld: string;
    title: string;
    category: string;
    ownerId: string;
    ownerAlias: string;
    aweidAuthEnabled: boolean;
    cid: string;
    updatedAt: number;
  }>;
  apps: Array<{
    id: string;
    slug: string;
    name: string;
    category: string;
    version: string;
    authorId: string;
    authorAlias: string;
    price: number;
    launchTarget: string;
    status: string;
    installCount: number;
    createdAt: number;
  }>;
  cloudInstances: Array<{
    id: string;
    name: string;
    kind: string;
    plan: string;
    status: string;
    ownerId: string;
    ownerAlias: string;
    hostNodeId: string | null;
    customDomain: string | null;
    cpuCores: number;
    ramGb: number;
    storageGb: number;
    usageUnits: number;
    totalPaid: number;
    createdAt: number;
  }>;
  clusters: Array<{
    id: string;
    name: string;
    kind: string;
    region: string;
    ownerId: string;
    ownerAlias: string;
    status: string;
    memberCount: number;
    createdAt: number;
  }>;
  marketListings: Array<{
    id: string;
    title: string;
    category: string;
    itemType: string;
    sellerId: string;
    sellerAlias: string;
    price: number;
    stock: number;
    status: string;
    createdAt: number;
  }>;
  channels: Array<{
    id: string;
    name: string;
    kind: string;
    description: string;
    memberCount: number;
    messageCount: number;
    createdAt: number;
  }>;
  broadcasts: BroadcastItem[];
  recentLedger: Array<{
    id: string;
    entryIndex: number;
    entryType: string;
    memo: string;
    createdBy: string;
    amount: number;
    createdAt: number;
  }>;
  distributedObjects: Array<{
    cid: string;
    name: string;
    sizeBytes: number;
    totalChunks: number;
    replicationFactor: number;
    healthyReplicas: number;
    createdAt: number;
  }>;
}

export interface UserInspectPayload {
  identity: {
    aweId: string;
    uid: string;
    alias: string;
    bio: string;
    algorithm: string;
    fingerprint: string;
    role: string;
    status: string;
    hasPasscode: boolean;
    netsklIssuedAt: number | null;
    createdAt: number;
    balance: number;
  };
  devices: Array<{
    id: string;
    label: string;
    platform: string;
    createdAt: number;
    lastSeenAt: number;
    revokedAt: number | null;
  }>;
  sessions: Array<{
    idPrefix: string;
    deviceId: string | null;
    createdAt: number;
    expiresAt: number;
    revokedAt: number | null;
    active: boolean;
  }>;
  nodes: Array<{
    nodeId: string;
    clusterName: string;
    status: string;
    tier: string;
    cpuCores: number;
    ramGb: number;
    reputationScore: number;
  }>;
  sites: Array<{
    domain: string;
    title: string;
    tld: string;
    updatedAt: number;
  }>;
}

export interface FounderAiMessage {
  id: string;
  role: "founder" | "ai";
  content: string;
  model: string;
  createdAt: number;
}
