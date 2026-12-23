import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const SCHEMA_VERSION = 16;

export interface AwenetDatabase {
  db: DatabaseSync;
  dbPath: string;
  uploadsDir: string;
  backupsDir: string;
  schemaVersion: number;
  withTransaction<T>(fn: () => T): T;
  getConfig<T>(key: string, fallback: T): T;
  setConfig(key: string, value: unknown, updatedBy: string): void;
  audit(actorId: string, action: string, targetType: string, targetId: string, detail: Record<string, unknown>, ipBucket?: string): void;
  createBackup(label?: string): { name: string; sizeBytes: number; createdAt: number };
  listBackups(): Array<{ name: string; sizeBytes: number; createdAt: number }>;
  getBackupPath(name: string): string | null;
  close(): void;
}

export const DEFAULT_PROTOCOL_CONFIG = {
  minKeyAlgorithm: "Ed25519 or ECDSA-P256",
  requireSignedMessages: true,
  requireNodeVerification: true,
  openRegistration: true,
  allowUnlimitedDevices: true,
  maxFileSizeMb: 10,
  marketplaceFeePercent: 1.5, // Routed atomically to ONEBANK (acct_fees) on every payment
  baseRewardMinor: 1000, // 1.000 ONECOIN per verified compute proof epoch
  rewardRounds: 600,
  relayPolicy: "Open Community Relay",
  maintenanceMode: false,
};

export const DEFAULT_APPEARANCE_CONFIG = {
  defaultTheme: "light" as "dark" | "light",
  tagline: "Private Browser · Signed Chat · Sovereign Economy",
  announcement: "",
  brandTitle: "AWENET",
  badgeText: "NET",
  seasonalPreset: "default",
  appIconVariant: "default",
  appIconColorA: "#8F4F43",
  appIconColorB: "#DFC07A",
  appIconBg: "#FFFBF9",
  appIconSymbol: "mesh"
};

export const DEFAULT_EXCHANGE_RATES = [
  { symbol: "USD", label: "US Dollar", kind: "fiat", ratePerOnecoin: 0 },
  { symbol: "EUR", label: "Euro", kind: "fiat", ratePerOnecoin: 0 },
  { symbol: "AMD", label: "Armenian Dram", kind: "fiat", ratePerOnecoin: 0 },
  { symbol: "BTC", label: "Bitcoin", kind: "crypto", ratePerOnecoin: 0 },
  { symbol: "ETH", label: "Ethereum", kind: "crypto", ratePerOnecoin: 0 },
  { symbol: "XAU", label: "Gold (troy oz)", kind: "metal", ratePerOnecoin: 0 },
  { symbol: "XAG", label: "Silver (troy oz)", kind: "metal", ratePerOnecoin: 0 }
];

export function createDatabase(
  customDbPath?: string,
  customUploadsDir?: string
): AwenetDatabase {
  const dbPath = path.resolve(
    customDbPath || process.env.AWENET_DB_PATH || path.join(process.cwd(), "data", "awenet.sqlite3")
  );
  const uploadsDir = path.resolve(
    customUploadsDir || process.env.AWENET_UPLOADS_DIR || path.join(process.cwd(), "data", "uploads")
  );

  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  fs.mkdirSync(uploadsDir, { recursive: true });

  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA secure_delete = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");

  // Enforce forward-only schema compatibility
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_meta (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL
    );
  `);
  const existingVer = db
    .prepare("SELECT value FROM schema_meta WHERE key = 'schema_version'")
    .get() as { value: string } | undefined;
  if (existingVer) {
    const parsed = Number(existingVer.value);
    if (!Number.isInteger(parsed) || parsed > SCHEMA_VERSION || parsed < 0) {
      db.close();
      throw new Error(`Unsupported SQLite schema version: ${existingVer.value}`);
    }
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS identities (
      awe_id TEXT PRIMARY KEY NOT NULL CHECK(length(awe_id) BETWEEN 8 AND 64),
      algorithm TEXT NOT NULL CHECK(algorithm IN ('Ed25519', 'ECDSA-P256')),
      public_key_jwk TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      alias TEXT NOT NULL CHECK(length(alias) BETWEEN 1 AND 64),
      bio TEXT NOT NULL DEFAULT '' CHECK(length(bio) <= 400),
      role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('user', 'founder')),
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'suspended')),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY NOT NULL,
      awe_id TEXT NOT NULL,
      label TEXT NOT NULL CHECK(length(label) BETWEEN 1 AND 80),
      platform TEXT NOT NULL CHECK(length(platform) BETWEEN 1 AND 64),
      created_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL,
      revoked_at INTEGER,
      FOREIGN KEY(awe_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS auth_challenges (
      nonce TEXT PRIMARY KEY NOT NULL,
      awe_id TEXT NOT NULL,
      purpose TEXT NOT NULL CHECK(purpose IN ('register', 'login', 'compute')),
      payload TEXT NOT NULL DEFAULT '',
      expires_at INTEGER NOT NULL,
      consumed_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY NOT NULL,
      awe_id TEXT NOT NULL,
      device_id TEXT,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      revoked_at INTEGER,
      FOREIGN KEY(awe_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS system_config (
      key TEXT PRIMARY KEY NOT NULL,
      value_json TEXT NOT NULL,
      updated_by TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY NOT NULL,
      owner_id TEXT,
      kind TEXT NOT NULL CHECK(kind IN ('user', 'treasury', 'fees', 'escrow')),
      currency TEXT NOT NULL DEFAULT 'ONECOIN',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS journal_entries (
      id TEXT PRIMARY KEY NOT NULL,
      entry_index INTEGER UNIQUE NOT NULL,
      idempotency_key TEXT UNIQUE NOT NULL,
      entry_type TEXT NOT NULL CHECK(entry_type IN ('reward', 'transfer', 'purchase', 'tip', 'admin_adjustment')),
      memo TEXT NOT NULL DEFAULT '' CHECK(length(memo) <= 240),
      reference_id TEXT,
      prev_hash TEXT NOT NULL,
      entry_hash TEXT UNIQUE NOT NULL,
      created_by TEXT NOT NULL,
      signature TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS journal_lines (
      id TEXT PRIMARY KEY NOT NULL,
      entry_id TEXT NOT NULL,
      account_id TEXT NOT NULL,
      direction TEXT NOT NULL CHECK(direction IN ('debit', 'credit')),
      amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
      FOREIGN KEY(entry_id) REFERENCES journal_entries(id) ON DELETE RESTRICT,
      FOREIGN KEY(account_id) REFERENCES accounts(id) ON DELETE RESTRICT
    );
    CREATE INDEX IF NOT EXISTS idx_journal_lines_account ON journal_lines(account_id);
    CREATE INDEX IF NOT EXISTS idx_journal_lines_entry ON journal_lines(entry_id);

    CREATE TABLE IF NOT EXISTS nodes (
      node_id TEXT PRIMARY KEY NOT NULL,
      owner_id TEXT NOT NULL,
      cluster_name TEXT NOT NULL CHECK(length(cluster_name) BETWEEN 1 AND 80),
      multiaddr TEXT NOT NULL DEFAULT '' CHECK(length(multiaddr) <= 256),
      region_bucket TEXT NOT NULL DEFAULT 'Unspecified' CHECK(length(region_bucket) <= 48),
      protocol TEXT NOT NULL CHECK(protocol IN ('WebSocket', 'WebRTC', 'QUIC', 'TCP', 'Relay')),
      status TEXT NOT NULL DEFAULT 'online' CHECK(status IN ('online', 'offline')),
      cpu_cores INTEGER NOT NULL CHECK(cpu_cores >= 0),
      gpu_percent INTEGER NOT NULL CHECK(gpu_percent BETWEEN 0 AND 100),
      ram_gb INTEGER NOT NULL CHECK(ram_gb >= 0),
      storage_gb INTEGER NOT NULL CHECK(storage_gb >= 0),
      bandwidth_mbps INTEGER NOT NULL CHECK(bandwidth_mbps >= 0),
      price_cpu_minor INTEGER NOT NULL DEFAULT 500 CHECK(price_cpu_minor >= 0),
      price_gpu_minor INTEGER NOT NULL DEFAULT 1000 CHECK(price_gpu_minor >= 0),
      price_ram_minor INTEGER NOT NULL DEFAULT 150 CHECK(price_ram_minor >= 0),
      price_storage_minor INTEGER NOT NULL DEFAULT 250 CHECK(price_storage_minor >= 0),
      price_bandwidth_minor INTEGER NOT NULL DEFAULT 100 CHECK(price_bandwidth_minor >= 0),
      reputation_score INTEGER NOT NULL DEFAULT 100,
      last_heartbeat_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY(owner_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS node_connections (
      id TEXT PRIMARY KEY NOT NULL,
      from_node_id TEXT NOT NULL,
      to_node_id TEXT NOT NULL,
      transport TEXT NOT NULL CHECK(transport IN ('websocket', 'webrtc', 'libp2p-tcp', 'relay')),
      state TEXT NOT NULL CHECK(state IN ('connected', 'disconnected')),
      latency_ms INTEGER NOT NULL DEFAULT 0 CHECK(latency_ms >= 0),
      updated_at INTEGER NOT NULL,
      UNIQUE(from_node_id, to_node_id),
      FOREIGN KEY(from_node_id) REFERENCES nodes(node_id) ON DELETE CASCADE,
      FOREIGN KEY(to_node_id) REFERENCES nodes(node_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS resource_contributions (
      id TEXT PRIMARY KEY NOT NULL,
      node_id TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      challenge_nonce TEXT UNIQUE NOT NULL,
      proof_hash TEXT UNIQUE NOT NULL,
      work_rounds INTEGER NOT NULL CHECK(work_rounds >= 100),
      cpu_cores INTEGER NOT NULL,
      gpu_percent INTEGER NOT NULL,
      ram_gb INTEGER NOT NULL,
      storage_gb INTEGER NOT NULL,
      bandwidth_mbps INTEGER NOT NULL,
      verified INTEGER NOT NULL CHECK(verified IN (0, 1)),
      reward_minor INTEGER NOT NULL CHECK(reward_minor >= 0),
      ledger_entry_id TEXT,
      created_at INTEGER NOT NULL,
      FOREIGN KEY(node_id) REFERENCES nodes(node_id) ON DELETE CASCADE,
      FOREIGN KEY(owner_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS channels (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 64),
      kind TEXT NOT NULL CHECK(kind IN ('group', 'dm')),
      description TEXT NOT NULL DEFAULT '' CHECK(length(description) <= 240),
      created_by TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY(created_by) REFERENCES identities(awe_id)
    );

    CREATE TABLE IF NOT EXISTS channel_members (
      channel_id TEXT NOT NULL,
      awe_id TEXT NOT NULL,
      joined_at INTEGER NOT NULL,
      PRIMARY KEY(channel_id, awe_id),
      FOREIGN KEY(channel_id) REFERENCES channels(id) ON DELETE CASCADE,
      FOREIGN KEY(awe_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY NOT NULL,
      channel_id TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 4000),
      encoding TEXT NOT NULL DEFAULT 'signed-plain' CHECK(encoding IN ('signed-plain', 'e2e-envelope')),
      signature TEXT NOT NULL,
      verified INTEGER NOT NULL DEFAULT 0 CHECK(verified IN (0, 1)),
      attachment_file_id TEXT,
      created_at INTEGER NOT NULL,
      FOREIGN KEY(channel_id) REFERENCES channels(id) ON DELETE CASCADE,
      FOREIGN KEY(sender_id) REFERENCES identities(awe_id)
    );
    CREATE INDEX IF NOT EXISTS idx_messages_channel_time ON messages(channel_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS files (
      id TEXT PRIMARY KEY NOT NULL,
      cid TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 255),
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL CHECK(size_bytes >= 0),
      storage_key TEXT NOT NULL UNIQUE,
      pinned INTEGER NOT NULL DEFAULT 1 CHECK(pinned IN (0, 1)),
      created_at INTEGER NOT NULL,
      FOREIGN KEY(owner_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS file_server_shards (
      file_id TEXT NOT NULL,
      server_id TEXT NOT NULL,
      server_label TEXT NOT NULL,
      region TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'Mirror',
      chunk_indices_json TEXT NOT NULL DEFAULT '[]',
      total_bytes INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'healthy' CHECK(status IN ('healthy', 'degraded', 'missing')),
      verified_at INTEGER NOT NULL,
      PRIMARY KEY(file_id, server_id),
      FOREIGN KEY(file_id) REFERENCES files(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS sites (
      domain TEXT PRIMARY KEY NOT NULL CHECK(length(domain) BETWEEN 5 AND 100),
      owner_id TEXT NOT NULL,
      title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 120),
      description TEXT NOT NULL DEFAULT '' CHECK(length(description) <= 400),
      category TEXT NOT NULL DEFAULT 'General' CHECK(length(category) <= 48),
      html TEXT NOT NULL CHECK(length(html) <= 200000),
      cid TEXT NOT NULL,
      signature TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY(owner_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS apps (
      id TEXT PRIMARY KEY NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
      category TEXT NOT NULL CHECK(length(category) <= 40),
      description TEXT NOT NULL CHECK(length(description) <= 600),
      version TEXT NOT NULL CHECK(length(version) <= 24),
      author_id TEXT NOT NULL,
      price_minor INTEGER NOT NULL DEFAULT 0 CHECK(price_minor >= 0),
      launch_type TEXT NOT NULL CHECK(launch_type IN ('awe', 'external')),
      launch_target TEXT NOT NULL CHECK(length(launch_target) <= 300),
      permissions_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'flagged', 'suspended')),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY(author_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS app_installs (
      awe_id TEXT NOT NULL,
      app_id TEXT NOT NULL,
      granted_permissions_json TEXT NOT NULL DEFAULT '[]',
      installed_at INTEGER NOT NULL,
      PRIMARY KEY(awe_id, app_id),
      FOREIGN KEY(awe_id) REFERENCES identities(awe_id) ON DELETE CASCADE,
      FOREIGN KEY(app_id) REFERENCES apps(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS app_ratings (
      app_id TEXT NOT NULL,
      awe_id TEXT NOT NULL,
      rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
      comment TEXT NOT NULL DEFAULT '' CHECK(length(comment) <= 400),
      updated_at INTEGER NOT NULL,
      PRIMARY KEY(app_id, awe_id),
      FOREIGN KEY(app_id) REFERENCES apps(id) ON DELETE CASCADE,
      FOREIGN KEY(awe_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS app_reports (
      id TEXT PRIMARY KEY NOT NULL,
      app_id TEXT NOT NULL,
      reporter_id TEXT NOT NULL,
      reason TEXT NOT NULL CHECK(length(reason) BETWEEN 3 AND 400),
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'reviewed', 'dismissed')),
      created_at INTEGER NOT NULL,
      FOREIGN KEY(app_id) REFERENCES apps(id) ON DELETE CASCADE,
      FOREIGN KEY(reporter_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS work_docs (
      id TEXT PRIMARY KEY NOT NULL,
      owner_id TEXT NOT NULL,
      title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 160),
      content TEXT NOT NULL CHECK(length(content) <= 200000),
      doc_type TEXT NOT NULL DEFAULT 'document' CHECK(doc_type IN ('document', 'slides', 'sheet')),
      meta_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY(owner_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS work_tasks (
      id TEXT PRIMARY KEY NOT NULL,
      owner_id TEXT NOT NULL,
      title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 160),
      description TEXT NOT NULL DEFAULT '' CHECK(length(description) <= 600),
      status TEXT NOT NULL CHECK(status IN ('todo', 'in_progress', 'done')),
      priority TEXT NOT NULL CHECK(priority IN ('Low', 'Normal', 'High')),
      assignee_id TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY(owner_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS proposals (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL CHECK(length(title) BETWEEN 3 AND 160),
      summary TEXT NOT NULL CHECK(length(summary) BETWEEN 5 AND 1200),
      category TEXT NOT NULL CHECK(category IN ('Protocol', 'Economy', 'Security', 'Ecosystem')),
      author_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'adopted', 'rejected')),
      created_at INTEGER NOT NULL,
      FOREIGN KEY(author_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS proposal_votes (
      proposal_id TEXT NOT NULL,
      awe_id TEXT NOT NULL,
      choice TEXT NOT NULL CHECK(choice IN ('for', 'against', 'abstain')),
      signature TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY(proposal_id, awe_id),
      FOREIGN KEY(proposal_id) REFERENCES proposals(id) ON DELETE CASCADE,
      FOREIGN KEY(awe_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS message_reactions (
      message_id TEXT NOT NULL,
      awe_id TEXT NOT NULL,
      emoji TEXT NOT NULL CHECK(length(emoji) BETWEEN 1 AND 16),
      created_at INTEGER NOT NULL,
      PRIMARY KEY(message_id, awe_id, emoji),
      FOREIGN KEY(message_id) REFERENCES messages(id) ON DELETE CASCADE,
      FOREIGN KEY(awe_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_reactions_msg ON message_reactions(message_id);

    CREATE TABLE IF NOT EXISTS passkeys (
      id TEXT PRIMARY KEY NOT NULL,
      awe_id TEXT NOT NULL,
      credential_id TEXT UNIQUE NOT NULL,
      label TEXT NOT NULL CHECK(length(label) BETWEEN 1 AND 80),
      transports TEXT NOT NULL DEFAULT '[]',
      counter INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      FOREIGN KEY(awe_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS teams (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL CHECK(length(name) BETWEEN 2 AND 80),
      description TEXT NOT NULL DEFAULT '' CHECK(length(description) <= 400),
      owner_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY(owner_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS team_members (
      team_id TEXT NOT NULL,
      awe_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('owner', 'maintainer', 'member')),
      joined_at INTEGER NOT NULL,
      PRIMARY KEY(team_id, awe_id),
      FOREIGN KEY(team_id) REFERENCES teams(id) ON DELETE CASCADE,
      FOREIGN KEY(awe_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS market_listings (
      id TEXT PRIMARY KEY NOT NULL,
      seller_id TEXT NOT NULL,
      title TEXT NOT NULL CHECK(length(title) BETWEEN 2 AND 120),
      description TEXT NOT NULL DEFAULT '' CHECK(length(description) <= 1200),
      category TEXT NOT NULL CHECK(length(category) BETWEEN 1 AND 48),
      item_type TEXT NOT NULL CHECK(item_type IN ('digital', 'service', 'physical', 'compute')),
      price_minor INTEGER NOT NULL CHECK(price_minor > 0),
      stock INTEGER NOT NULL DEFAULT 1 CHECK(stock >= 0),
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'paused', 'sold_out', 'removed')),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY(seller_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS market_orders (
      id TEXT PRIMARY KEY NOT NULL,
      listing_id TEXT NOT NULL,
      buyer_id TEXT NOT NULL,
      seller_id TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK(quantity > 0),
      gross_minor INTEGER NOT NULL CHECK(gross_minor > 0),
      fee_minor INTEGER NOT NULL CHECK(fee_minor >= 0),
      net_minor INTEGER NOT NULL CHECK(net_minor >= 0),
      note TEXT NOT NULL DEFAULT '' CHECK(length(note) <= 300),
      status TEXT NOT NULL DEFAULT 'completed' CHECK(status IN ('completed', 'delivered', 'disputed')),
      ledger_entry_id TEXT,
      created_at INTEGER NOT NULL,
      FOREIGN KEY(listing_id) REFERENCES market_listings(id) ON DELETE CASCADE,
      FOREIGN KEY(buyer_id) REFERENCES identities(awe_id) ON DELETE CASCADE,
      FOREIGN KEY(seller_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS bounties (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL CHECK(length(title) BETWEEN 3 AND 160),
      description TEXT NOT NULL CHECK(length(description) BETWEEN 5 AND 1600),
      category TEXT NOT NULL DEFAULT 'Ecosystem' CHECK(length(category) <= 48),
      reward_minor INTEGER NOT NULL CHECK(reward_minor > 0),
      max_winners INTEGER NOT NULL DEFAULT 1 CHECK(max_winners >= 1),
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'closed')),
      created_by TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY(created_by) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS bounty_submissions (
      id TEXT PRIMARY KEY NOT NULL,
      bounty_id TEXT NOT NULL,
      submitter_id TEXT NOT NULL,
      proof_text TEXT NOT NULL CHECK(length(proof_text) BETWEEN 3 AND 1200),
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
      reviewed_by TEXT,
      ledger_entry_id TEXT,
      created_at INTEGER NOT NULL,
      reviewed_at INTEGER,
      FOREIGN KEY(bounty_id) REFERENCES bounties(id) ON DELETE CASCADE,
      FOREIGN KEY(submitter_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS exchange_rates (
      symbol TEXT PRIMARY KEY NOT NULL,
      label TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('fiat', 'crypto', 'metal')),
      rate_per_onecoin REAL NOT NULL DEFAULT 0 CHECK(rate_per_onecoin >= 0),
      updated_by TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS network_rules (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL CHECK(length(title) BETWEEN 3 AND 140),
      body TEXT NOT NULL CHECK(length(body) BETWEEN 5 AND 2000),
      category TEXT NOT NULL DEFAULT 'General' CHECK(length(category) <= 40),
      active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0, 1)),
      updated_by TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS staff_roles (
      awe_id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL CHECK(length(title) BETWEEN 2 AND 64),
      permissions_json TEXT NOT NULL DEFAULT '[]',
      appointed_by TEXT NOT NULL,
      appointed_at INTEGER NOT NULL,
      FOREIGN KEY(awe_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY NOT NULL,
      actor_id TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      detail_json TEXT NOT NULL DEFAULT '{}',
      ip_bucket TEXT NOT NULL DEFAULT 'local',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_time ON audit_logs(created_at DESC);

    CREATE TABLE IF NOT EXISTS distributed_objects (
      cid TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 255),
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL CHECK(size_bytes >= 0),
      total_chunks INTEGER NOT NULL CHECK(total_chunks >= 1),
      owner_id TEXT NOT NULL,
      storage_key TEXT NOT NULL,
      replication_factor INTEGER NOT NULL DEFAULT 3,
      pinned INTEGER NOT NULL DEFAULT 1 CHECK(pinned IN (0, 1)),
      magnet_uri TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY(owner_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS object_chunks (
      cid TEXT NOT NULL,
      chunk_index INTEGER NOT NULL CHECK(chunk_index >= 0),
      chunk_hash TEXT NOT NULL,
      size_bytes INTEGER NOT NULL CHECK(size_bytes >= 0),
      PRIMARY KEY(cid, chunk_index),
      FOREIGN KEY(cid) REFERENCES distributed_objects(cid) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS object_replicas (
      cid TEXT NOT NULL,
      node_id TEXT NOT NULL,
      holder_type TEXT NOT NULL CHECK(holder_type IN ('node', 'vault')),
      status TEXT NOT NULL DEFAULT 'healthy' CHECK(status IN ('healthy', 'degraded')),
      verified_at INTEGER NOT NULL,
      PRIMARY KEY(cid, node_id),
      FOREIGN KEY(cid) REFERENCES distributed_objects(cid) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS infra_clusters (
      id TEXT PRIMARY KEY NOT NULL,
      owner_id TEXT NOT NULL,
      name TEXT NOT NULL CHECK(length(name) BETWEEN 2 AND 80),
      kind TEXT NOT NULL CHECK(kind IN ('datacenter', 'dgroup', 'center')),
      region TEXT NOT NULL DEFAULT 'Global Mesh',
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      created_at INTEGER NOT NULL,
      FOREIGN KEY(owner_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS infra_cluster_members (
      cluster_id TEXT NOT NULL,
      member_id TEXT NOT NULL,
      member_kind TEXT NOT NULL CHECK(member_kind IN ('node', 'datacenter', 'dgroup')),
      PRIMARY KEY(cluster_id, member_id),
      FOREIGN KEY(cluster_id) REFERENCES infra_clusters(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS cloud_instances (
      id TEXT PRIMARY KEY NOT NULL,
      owner_id TEXT NOT NULL,
      provider_id TEXT NOT NULL,
      name TEXT NOT NULL CHECK(length(name) BETWEEN 2 AND 64),
      kind TEXT NOT NULL CHECK(kind IN ('compute', 'database', 'bucket', 'function', 'dns', 'cdn')),
      plan TEXT NOT NULL DEFAULT 'standard',
      cpu_cores INTEGER NOT NULL,
      ram_gb INTEGER NOT NULL,
      storage_gb INTEGER NOT NULL,
      bandwidth_gb INTEGER NOT NULL,
      region TEXT NOT NULL DEFAULT 'Global Mesh',
      host_cluster_id TEXT,
      host_node_id TEXT,
      endpoint_url TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'running' CHECK(status IN ('running', 'stopped')),
      rate_per_unit_minor INTEGER NOT NULL,
      usage_units INTEGER NOT NULL DEFAULT 0,
      total_paid_minor INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      last_billed_at INTEGER,
      FOREIGN KEY(owner_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS usage_metering (
      id TEXT PRIMARY KEY NOT NULL,
      instance_id TEXT NOT NULL,
      provider_id TEXT NOT NULL,
      consumer_id TEXT NOT NULL,
      units INTEGER NOT NULL CHECK(units > 0),
      amount_minor INTEGER NOT NULL CHECK(amount_minor >= 0),
      fee_minor INTEGER NOT NULL CHECK(fee_minor >= 0),
      ledger_entry_id TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS works_tasks (
      id TEXT PRIMARY KEY NOT NULL,
      creator_id TEXT NOT NULL,
      funding_source TEXT NOT NULL CHECK(funding_source IN ('user', 'network')),
      title TEXT NOT NULL CHECK(length(title) BETWEEN 3 AND 160),
      description TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'General',
      reward_minor INTEGER NOT NULL CHECK(reward_minor > 0),
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'submitted', 'completed', 'cancelled')),
      worker_id TEXT,
      submission_text TEXT NOT NULL DEFAULT '',
      ledger_entry_id TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY(creator_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS cloud_bucket_objects (
      id TEXT PRIMARY KEY NOT NULL,
      instance_id TEXT NOT NULL,
      cid TEXT NOT NULL,
      name TEXT NOT NULL,
      mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
      size_bytes INTEGER NOT NULL DEFAULT 0,
      owner_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY(instance_id) REFERENCES cloud_instances(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS cloud_events (
      id TEXT PRIMARY KEY NOT NULL,
      instance_id TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      summary TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY(instance_id) REFERENCES cloud_instances(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS founder_ai_messages (
      id TEXT PRIMARY KEY NOT NULL,
      founder_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('founder', 'ai')),
      content TEXT NOT NULL,
      model TEXT NOT NULL DEFAULT 'gemini-helium',
      created_at INTEGER NOT NULL,
      FOREIGN KEY(founder_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_founder_ai_messages_created ON founder_ai_messages(founder_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS founder_broadcasts (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL CHECK(length(title) BETWEEN 2 AND 140),
      message TEXT NOT NULL CHECK(length(message) BETWEEN 2 AND 1000),
      severity TEXT NOT NULL DEFAULT 'info' CHECK(severity IN ('info', 'warning', 'critical')),
      active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0, 1)),
      created_by TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);

  // Safe additive column migrations for existing databases
  const ensureColumn = (table: string, col: string, ddl: string) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some(c => c.name === col)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl};`);
    }
  };
  ensureColumn("channel_members", "pinned", "pinned INTEGER NOT NULL DEFAULT 0");
  ensureColumn("channel_members", "last_read_at", "last_read_at INTEGER NOT NULL DEFAULT 0");
  ensureColumn("channel_members", "muted", "muted INTEGER NOT NULL DEFAULT 0");
  ensureColumn("messages", "reply_to_id", "reply_to_id TEXT");
  ensureColumn("messages", "edited_at", "edited_at INTEGER");
  ensureColumn("messages", "deleted_at", "deleted_at INTEGER");
  ensureColumn("identities", "passcode_hash", "passcode_hash TEXT");
  ensureColumn("identities", "netskl_issued_at", "netskl_issued_at INTEGER");
  ensureColumn("identities", "uid", "uid TEXT");
  ensureColumn("nodes", "tier", "tier TEXT NOT NULL DEFAULT 'standard'");
  ensureColumn("nodes", "removed_at", "removed_at INTEGER");
  ensureColumn("sites", "tld", "tld TEXT NOT NULL DEFAULT 'awe'");
  ensureColumn("sites", "aweid_auth_enabled", "aweid_auth_enabled INTEGER NOT NULL DEFAULT 0");
  ensureColumn("sites", "entry_cid", "entry_cid TEXT");
  ensureColumn("sites", "bundle_cids_json", "bundle_cids_json TEXT NOT NULL DEFAULT '[]'");
  ensureColumn("apps", "entry_cid", "entry_cid TEXT");
  ensureColumn("apps", "tld", "tld TEXT NOT NULL DEFAULT 'appx'");
  ensureColumn("cloud_instances", "custom_domain", "custom_domain TEXT");
  ensureColumn("cloud_instances", "env_encrypted", "env_encrypted TEXT");
  ensureColumn("cloud_instances", "autoscale_enabled", "autoscale_enabled INTEGER NOT NULL DEFAULT 0");
  ensureColumn("cloud_instances", "last_migrated_at", "last_migrated_at INTEGER");
  ensureColumn("work_docs", "doc_type", "doc_type TEXT NOT NULL DEFAULT 'document'");
  ensureColumn("work_docs", "meta_json", "meta_json TEXT NOT NULL DEFAULT '{}'");

  // Backfill unique 8–10 char UIDs for existing identities missing a UID (never assigning reserved 'ararat33')
  const uidMissing = db
    .prepare("SELECT awe_id, role, uid FROM identities")
    .all() as Array<{ awe_id: string; role: string; uid: string | null }>;
  const uidAlphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const makeUniqueFallbackUid = (seedBase: string) => {
    for (let i = 0; i < 60; i++) {
      let buf = "";
      const seed = `${seedBase}:${i}:${Date.now()}`;
      for (let j = 0; j < 9; j++) {
        buf += uidAlphabet[(seed.charCodeAt(j % seed.length) + j * 17 + i * 7) % uidAlphabet.length];
      }
      if (buf !== "ararat33" && !db.prepare("SELECT 1 FROM identities WHERE lower(uid) = lower(?)").get(buf)) {
        return buf;
      }
    }
    return `u${Date.now().toString(36).slice(-8)}`;
  };
  const seenUids = new Set<string>();
  for (const row of uidMissing) {
    const clean = (row.uid || "").trim().toLowerCase();
    const needsReassign =
      clean.length < 8 ||
      (clean === "ararat33" && row.role !== "founder") ||
      seenUids.has(clean);
    if (needsReassign) {
      const candidate = makeUniqueFallbackUid(row.awe_id);
      seenUids.add(candidate.toLowerCase());
      db.prepare("UPDATE identities SET uid = ? WHERE awe_id = ?").run(candidate, row.awe_id);
    } else {
      seenUids.add(clean);
      if (clean !== row.uid) {
        db.prepare("UPDATE identities SET uid = ? WHERE awe_id = ?").run(clean, row.awe_id);
      }
    }
  }
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_identities_uid ON identities(uid);");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_identities_uid_lower ON identities(lower(uid));");

  // Non-destructively disambiguate any legacy duplicate aliases or reserved non-founder 'ararat33' alias
  const allIdentities = db
    .prepare("SELECT awe_id, role, alias FROM identities ORDER BY created_at ASC")
    .all() as Array<{ awe_id: string; role: string; alias: string }>;
  const seenAliases = new Set<string>();
  for (const row of allIdentities) {
    const trimmed = row.alias.trim() || "Operator";
    let candidate = trimmed;
    let suffix = 2;
    while (
      seenAliases.has(candidate.toLowerCase()) ||
      (candidate.toLowerCase() === "ararat33" && row.role !== "founder")
    ) {
      const tag = `_${suffix++}`;
      candidate = `${trimmed.slice(0, Math.max(1, 64 - tag.length))}${tag}`;
    }
    seenAliases.add(candidate.toLowerCase());
    if (candidate !== row.alias) {
      db.prepare("UPDATE identities SET alias = ? WHERE awe_id = ?").run(candidate, row.awe_id);
    }
  }
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_identities_alias_lower ON identities(lower(alias));");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_identities_fingerprint ON identities(fingerprint);");

  // Single-Admin Guarantee: clear any legacy delegated staff rows and enforce single-Founder + permanent ID immutability
  db.exec(`
    DELETE FROM staff_roles;

    CREATE TRIGGER IF NOT EXISTS trg_single_founder_insert
    BEFORE INSERT ON identities
    WHEN NEW.role = 'founder'
    BEGIN
      SELECT CASE
        WHEN (SELECT COUNT(*) FROM identities WHERE role = 'founder') > 0
          OR EXISTS(SELECT 1 FROM system_config WHERE key = 'founder_lock')
        THEN RAISE(ABORT, 'Founder Admin is permanently locked; additional admins cannot register.')
      END;
    END;

    CREATE TRIGGER IF NOT EXISTS trg_single_founder_update
    BEFORE UPDATE OF role ON identities
    WHEN NEW.role = 'founder' AND OLD.role != 'founder'
    BEGIN
      SELECT CASE
        WHEN (SELECT COUNT(*) FROM identities WHERE role = 'founder' AND awe_id != NEW.awe_id) > 0
          OR EXISTS(
            SELECT 1 FROM system_config
            WHERE key = 'founder_lock'
              AND COALESCE(json_extract(value_json, '$.founderAweId'), '') != NEW.awe_id
          )
        THEN RAISE(ABORT, 'Founder Admin is permanently locked; no other identity can be promoted to Founder.')
      END;
    END;

    CREATE TRIGGER IF NOT EXISTS trg_founder_never_demoted
    BEFORE UPDATE ON identities
    WHEN OLD.role = 'founder' AND (NEW.role != 'founder' OR NEW.status != 'active')
    BEGIN
      SELECT RAISE(ABORT, 'Single Founder Admin cannot be demoted or suspended.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_founder_lock_no_duplicate_insert
    BEFORE INSERT ON system_config
    WHEN NEW.key = 'founder_lock' AND EXISTS(SELECT 1 FROM system_config WHERE key = 'founder_lock')
    BEGIN
      SELECT RAISE(ABORT, 'founder_lock already exists and cannot be overwritten.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_founder_lock_no_update
    BEFORE UPDATE ON system_config
    WHEN OLD.key = 'founder_lock' OR NEW.key = 'founder_lock'
    BEGIN
      SELECT RAISE(ABORT, 'founder_lock is permanently immutable.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_founder_lock_no_delete
    BEFORE DELETE ON system_config
    WHEN OLD.key = 'founder_lock'
    BEGIN
      SELECT RAISE(ABORT, 'founder_lock cannot be deleted.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_founder_hash_no_delete
    BEFORE DELETE ON system_config
    WHEN OLD.key = 'founder_passcode_hash'
    BEGIN
      SELECT RAISE(ABORT, 'founder_passcode_hash cannot be deleted.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_staff_roles_disabled
    BEFORE INSERT ON staff_roles
    BEGIN
      SELECT RAISE(ABORT, 'Exclusive single-admin mode: delegated staff roles are permanently disabled.');
    END;

    -- Permanent ID & ownership immutability triggers (ONLY non-founder UID is user-editable)
    CREATE TRIGGER IF NOT EXISTS trg_identities_immutable_ids
    BEFORE UPDATE ON identities
    WHEN NEW.awe_id != OLD.awe_id
      OR NEW.fingerprint != OLD.fingerprint
      OR NEW.public_key_jwk != OLD.public_key_jwk
      OR NEW.algorithm != OLD.algorithm
      OR NEW.created_at != OLD.created_at
    BEGIN
      SELECT RAISE(ABORT, 'AWE-ID, fingerprint, public key, algorithm, and creation timestamp are permanently fixed (only UID may be changed).');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_reserved_ararat33_uid_insert
    BEFORE INSERT ON identities
    WHEN (lower(COALESCE(NEW.uid, '')) = 'ararat33' OR lower(NEW.alias) = 'ararat33')
      AND NEW.role != 'founder'
    BEGIN
      SELECT RAISE(ABORT, 'Permanent Admin ID ararat33 is exclusively reserved for the Founder Admin.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_reserved_ararat33_uid_update
    BEFORE UPDATE ON identities
    WHEN (lower(COALESCE(NEW.uid, '')) = 'ararat33' OR lower(NEW.alias) = 'ararat33')
      AND NEW.role != 'founder'
    BEGIN
      SELECT RAISE(ABORT, 'Permanent Admin ID ararat33 is exclusively reserved for the Founder Admin.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_founder_ararat33_uid_immutable
    BEFORE UPDATE OF uid ON identities
    WHEN OLD.role = 'founder'
      AND lower(COALESCE(OLD.uid, '')) = 'ararat33'
      AND lower(COALESCE(NEW.uid, '')) != 'ararat33'
    BEGIN
      SELECT RAISE(ABORT, 'Founder Admin permanent ID ararat33 cannot be changed.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_devices_immutable_ids
    BEFORE UPDATE ON devices
    WHEN NEW.id != OLD.id OR NEW.awe_id != OLD.awe_id OR NEW.created_at != OLD.created_at
    BEGIN
      SELECT RAISE(ABORT, 'Device ID and owner AWE-ID are permanently immutable.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_accounts_immutable_ids
    BEFORE UPDATE ON accounts
    WHEN NEW.id != OLD.id
      OR COALESCE(NEW.owner_id, '') != COALESCE(OLD.owner_id, '')
      OR NEW.kind != OLD.kind
      OR NEW.currency != OLD.currency
      OR NEW.created_at != OLD.created_at
    BEGIN
      SELECT RAISE(ABORT, 'Account ID and metadata are permanently immutable.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_journal_entries_immutable_update
    BEFORE UPDATE ON journal_entries
    BEGIN
      SELECT RAISE(ABORT, 'Journal entries are append-only and permanently immutable.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_journal_entries_immutable_delete
    BEFORE DELETE ON journal_entries
    BEGIN
      SELECT RAISE(ABORT, 'Journal entries cannot be deleted.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_journal_lines_immutable_update
    BEFORE UPDATE ON journal_lines
    BEGIN
      SELECT RAISE(ABORT, 'Journal lines are append-only and permanently immutable.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_journal_lines_immutable_delete
    BEFORE DELETE ON journal_lines
    BEGIN
      SELECT RAISE(ABORT, 'Journal lines cannot be deleted.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_nodes_immutable_ids
    BEFORE UPDATE ON nodes
    WHEN NEW.node_id != OLD.node_id OR NEW.owner_id != OLD.owner_id OR NEW.created_at != OLD.created_at
    BEGIN
      SELECT RAISE(ABORT, 'Node ID and owner AWE-ID are permanently immutable.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_files_immutable_ids
    BEFORE UPDATE ON files
    WHEN NEW.id != OLD.id OR NEW.cid != OLD.cid OR NEW.owner_id != OLD.owner_id OR NEW.storage_key != OLD.storage_key OR NEW.created_at != OLD.created_at
    BEGIN
      SELECT RAISE(ABORT, 'File ID, CID, storage key, and owner AWE-ID are permanently immutable.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_distributed_objects_immutable_ids
    BEFORE UPDATE ON distributed_objects
    WHEN NEW.cid != OLD.cid OR NEW.owner_id != OLD.owner_id OR NEW.storage_key != OLD.storage_key OR NEW.created_at != OLD.created_at
    BEGIN
      SELECT RAISE(ABORT, 'Object CID, storage key, and owner AWE-ID are permanently immutable.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_work_docs_immutable_ids
    BEFORE UPDATE ON work_docs
    WHEN NEW.id != OLD.id OR NEW.owner_id != OLD.owner_id OR NEW.created_at != OLD.created_at
    BEGIN
      SELECT RAISE(ABORT, 'Document ID and owner AWE-ID are permanently immutable.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_work_tasks_immutable_ids
    BEFORE UPDATE ON work_tasks
    WHEN NEW.id != OLD.id OR NEW.owner_id != OLD.owner_id OR NEW.created_at != OLD.created_at
    BEGIN
      SELECT RAISE(ABORT, 'Task ID and owner AWE-ID are permanently immutable.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_sites_immutable_ids
    BEFORE UPDATE ON sites
    WHEN NEW.domain != OLD.domain OR NEW.owner_id != OLD.owner_id OR NEW.created_at != OLD.created_at
    BEGIN
      SELECT RAISE(ABORT, 'Site domain and owner AWE-ID are permanently immutable.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_apps_immutable_ids
    BEFORE UPDATE ON apps
    WHEN NEW.id != OLD.id OR NEW.slug != OLD.slug OR NEW.author_id != OLD.author_id OR NEW.created_at != OLD.created_at
    BEGIN
      SELECT RAISE(ABORT, 'App ID, slug, and author AWE-ID are permanently immutable.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_channels_immutable_ids
    BEFORE UPDATE ON channels
    WHEN NEW.id != OLD.id OR NEW.created_by != OLD.created_by OR NEW.created_at != OLD.created_at
    BEGIN
      SELECT RAISE(ABORT, 'Channel ID and creator AWE-ID are permanently immutable.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_messages_immutable_ids
    BEFORE UPDATE ON messages
    WHEN NEW.id != OLD.id OR NEW.channel_id != OLD.channel_id OR NEW.sender_id != OLD.sender_id OR NEW.created_at != OLD.created_at
    BEGIN
      SELECT RAISE(ABORT, 'Message ID, channel ID, and sender AWE-ID are permanently immutable.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_cloud_instances_immutable_ids
    BEFORE UPDATE ON cloud_instances
    WHEN NEW.id != OLD.id OR NEW.owner_id != OLD.owner_id OR NEW.kind != OLD.kind OR NEW.created_at != OLD.created_at
    BEGIN
      SELECT RAISE(ABORT, 'Cloud instance ID, kind, and owner AWE-ID are permanently immutable.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_infra_clusters_immutable_ids
    BEFORE UPDATE ON infra_clusters
    WHEN NEW.id != OLD.id OR NEW.owner_id != OLD.owner_id OR NEW.kind != OLD.kind OR NEW.created_at != OLD.created_at
    BEGIN
      SELECT RAISE(ABORT, 'Infrastructure cluster ID, kind, and owner AWE-ID are permanently immutable.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_works_tasks_immutable_ids
    BEFORE UPDATE ON works_tasks
    WHEN NEW.id != OLD.id OR NEW.creator_id != OLD.creator_id OR NEW.funding_source != OLD.funding_source OR NEW.created_at != OLD.created_at
    BEGIN
      SELECT RAISE(ABORT, 'WORKS task ID, creator AWE-ID, and funding source are permanently immutable.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_bounties_immutable_ids
    BEFORE UPDATE ON bounties
    WHEN NEW.id != OLD.id OR NEW.created_by != OLD.created_by OR NEW.created_at != OLD.created_at
    BEGIN
      SELECT RAISE(ABORT, 'Bounty ID and creator AWE-ID are permanently immutable.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_teams_immutable_ids
    BEFORE UPDATE ON teams
    WHEN NEW.id != OLD.id OR NEW.owner_id != OLD.owner_id OR NEW.created_at != OLD.created_at
    BEGIN
      SELECT RAISE(ABORT, 'Team ID and owner AWE-ID are permanently immutable.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_market_listings_immutable_ids
    BEFORE UPDATE ON market_listings
    WHEN NEW.id != OLD.id OR NEW.seller_id != OLD.seller_id OR NEW.created_at != OLD.created_at
    BEGIN
      SELECT RAISE(ABORT, 'Listing ID and seller AWE-ID are permanently immutable.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_proposals_immutable_ids
    BEFORE UPDATE ON proposals
    WHEN NEW.id != OLD.id OR NEW.author_id != OLD.author_id OR NEW.created_at != OLD.created_at
    BEGIN
      SELECT RAISE(ABORT, 'Proposal ID and author AWE-ID are permanently immutable.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_passkeys_immutable_ids
    BEFORE UPDATE ON passkeys
    WHEN NEW.id != OLD.id OR NEW.awe_id != OLD.awe_id OR NEW.credential_id != OLD.credential_id OR NEW.created_at != OLD.created_at
    BEGIN
      SELECT RAISE(ABORT, 'Passkey ID, credential ID, and owner AWE-ID are permanently immutable.');
    END;

    -- v8: Open Protocol Replay Protection, Decentralized Knowledge Network, Site Analytics, Peer Reputation
    CREATE TABLE IF NOT EXISTS protocol_nonces (
      nonce TEXT PRIMARY KEY NOT NULL,
      sender_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_protocol_nonces_exp ON protocol_nonces(expires_at);

    CREATE TABLE IF NOT EXISTS knowledge_entries (
      id TEXT PRIMARY KEY NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL CHECK(length(title) BETWEEN 3 AND 160),
      summary TEXT NOT NULL DEFAULT '' CHECK(length(summary) <= 500),
      body TEXT NOT NULL CHECK(length(body) <= 200000),
      category TEXT NOT NULL CHECK(category IN ('Encyclopedia', 'Science', 'Education', 'Dataset', 'Archive', 'Media', 'Protocol')),
      license TEXT NOT NULL DEFAULT 'CC-BY-4.0' CHECK(length(license) <= 64),
      tags_json TEXT NOT NULL DEFAULT '[]',
      author_id TEXT NOT NULL,
      cid TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1 CHECK(version >= 1),
      signature TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY(author_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_knowledge_category ON knowledge_entries(category);

    CREATE TABLE IF NOT EXISTS knowledge_revisions (
      id TEXT PRIMARY KEY NOT NULL,
      entry_id TEXT NOT NULL,
      version INTEGER NOT NULL CHECK(version >= 1),
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      cid TEXT NOT NULL,
      editor_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY(entry_id) REFERENCES knowledge_entries(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_knowledge_rev_entry ON knowledge_revisions(entry_id, version DESC);

    CREATE TRIGGER IF NOT EXISTS trg_knowledge_entries_immutable_ids
    BEFORE UPDATE ON knowledge_entries
    WHEN NEW.id != OLD.id OR NEW.author_id != OLD.author_id OR NEW.created_at != OLD.created_at
    BEGIN
      SELECT RAISE(ABORT, 'Knowledge entry ID, author AWE-ID, and creation timestamp are permanently immutable.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_knowledge_revisions_immutable_update
    BEFORE UPDATE ON knowledge_revisions
    BEGIN
      SELECT RAISE(ABORT, 'Knowledge revisions are append-only and permanently immutable.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_knowledge_revisions_immutable_delete
    BEFORE DELETE ON knowledge_revisions
    BEGIN
      SELECT RAISE(ABORT, 'Knowledge revisions cannot be deleted.');
    END;

    CREATE TABLE IF NOT EXISTS site_analytics (
      domain TEXT NOT NULL,
      day_bucket TEXT NOT NULL,
      views INTEGER NOT NULL DEFAULT 0 CHECK(views >= 0),
      unique_visitors INTEGER NOT NULL DEFAULT 0 CHECK(unique_visitors >= 0),
      updated_at INTEGER NOT NULL,
      PRIMARY KEY(domain, day_bucket),
      FOREIGN KEY(domain) REFERENCES sites(domain) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS peer_reputation_reports (
      id TEXT PRIMARY KEY NOT NULL,
      target_type TEXT NOT NULL CHECK(target_type IN ('node', 'identity', 'site')),
      target_id TEXT NOT NULL,
      reporter_id TEXT NOT NULL,
      signal TEXT NOT NULL CHECK(signal IN ('positive', 'spam', 'malicious', 'downtime')),
      reason TEXT NOT NULL DEFAULT '' CHECK(length(reason) <= 400),
      created_at INTEGER NOT NULL,
      FOREIGN KEY(reporter_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_rep_target ON peer_reputation_reports(target_type, target_id);

    -- v9: Social Graph, Public Discussion Forums, Verifiable Compute Jobs, Site Versioning & Subscriptions
    CREATE TABLE IF NOT EXISTS social_follows (
      follower_id TEXT NOT NULL,
      following_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY(follower_id, following_id),
      CHECK(follower_id != following_id),
      FOREIGN KEY(follower_id) REFERENCES identities(awe_id) ON DELETE CASCADE,
      FOREIGN KEY(following_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_follows_following ON social_follows(following_id);

    CREATE TABLE IF NOT EXISTS community_posts (
      id TEXT PRIMARY KEY NOT NULL,
      post_type TEXT NOT NULL CHECK(post_type IN ('post', 'forum_thread')),
      title TEXT NOT NULL DEFAULT '' CHECK(length(title) <= 160),
      body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 20000),
      category TEXT NOT NULL CHECK(category IN ('General', 'Engineering', 'Governance', 'Knowledge', 'Showcase', 'Marketplace')),
      tags_json TEXT NOT NULL DEFAULT '[]',
      linked_ref TEXT,
      author_id TEXT NOT NULL,
      cid TEXT NOT NULL,
      pinned INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY(author_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_posts_created ON community_posts(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_posts_type_cat ON community_posts(post_type, category);

    CREATE TRIGGER IF NOT EXISTS trg_community_posts_immutable_ids
    BEFORE UPDATE ON community_posts
    WHEN NEW.id != OLD.id OR NEW.author_id != OLD.author_id OR NEW.created_at != OLD.created_at
    BEGIN
      SELECT RAISE(ABORT, 'Post ID, author AWE-ID, and creation timestamp are permanently immutable.');
    END;

    CREATE TABLE IF NOT EXISTS community_comments (
      id TEXT PRIMARY KEY NOT NULL,
      post_id TEXT NOT NULL,
      parent_comment_id TEXT,
      author_id TEXT NOT NULL,
      body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 4000),
      cid TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY(post_id) REFERENCES community_posts(id) ON DELETE CASCADE,
      FOREIGN KEY(author_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_comments_post ON community_comments(post_id, created_at ASC);

    CREATE TRIGGER IF NOT EXISTS trg_community_comments_immutable_update
    BEFORE UPDATE ON community_comments
    BEGIN
      SELECT RAISE(ABORT, 'Community comments are append-only and permanently immutable.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_community_comments_immutable_delete
    BEFORE DELETE ON community_comments
    BEGIN
      SELECT RAISE(ABORT, 'Community comments cannot be deleted.');
    END;

    CREATE TABLE IF NOT EXISTS community_votes (
      post_id TEXT NOT NULL,
      voter_id TEXT NOT NULL,
      value INTEGER NOT NULL CHECK(value IN (-1, 1)),
      created_at INTEGER NOT NULL,
      PRIMARY KEY(post_id, voter_id),
      FOREIGN KEY(post_id) REFERENCES community_posts(id) ON DELETE CASCADE,
      FOREIGN KEY(voter_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS compute_jobs (
      id TEXT PRIMARY KEY NOT NULL,
      requester_id TEXT NOT NULL,
      workload TEXT NOT NULL CHECK(workload IN ('sha256_pow_batch', 'merkle_tree_build', 'text_index_stats', 'matrix_multiply')),
      title TEXT NOT NULL CHECK(length(title) BETWEEN 2 AND 140),
      input_json TEXT NOT NULL,
      input_cid TEXT NOT NULL,
      reward_minor INTEGER NOT NULL DEFAULT 0 CHECK(reward_minor >= 0),
      escrow_entry_id TEXT,
      status TEXT NOT NULL CHECK(status IN ('queued', 'completed', 'cancelled')) DEFAULT 'queued',
      worker_node_id TEXT,
      worker_owner_id TEXT,
      result_json TEXT,
      result_hash TEXT,
      duration_ms REAL,
      payout_entry_id TEXT,
      verified_at INTEGER,
      created_at INTEGER NOT NULL,
      completed_at INTEGER,
      FOREIGN KEY(requester_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_compute_jobs_status ON compute_jobs(status, created_at DESC);

    CREATE TRIGGER IF NOT EXISTS trg_compute_jobs_immutable_spec
    BEFORE UPDATE ON compute_jobs
    WHEN NEW.id != OLD.id OR NEW.requester_id != OLD.requester_id OR NEW.workload != OLD.workload OR NEW.input_json != OLD.input_json OR NEW.input_cid != OLD.input_cid OR NEW.reward_minor != OLD.reward_minor OR NEW.created_at != OLD.created_at
    BEGIN
      SELECT RAISE(ABORT, 'Compute job specification, requester, reward, and timestamp are permanently immutable.');
    END;

    CREATE TABLE IF NOT EXISTS site_versions (
      id TEXT PRIMARY KEY NOT NULL,
      domain TEXT NOT NULL,
      version INTEGER NOT NULL CHECK(version >= 1),
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'General',
      html TEXT NOT NULL,
      cid TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '' CHECK(length(note) <= 240),
      author_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      UNIQUE(domain, version),
      FOREIGN KEY(domain) REFERENCES sites(domain) ON DELETE CASCADE,
      FOREIGN KEY(author_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_site_versions_domain ON site_versions(domain, version DESC);

    CREATE TRIGGER IF NOT EXISTS trg_site_versions_immutable_update
    BEFORE UPDATE ON site_versions
    BEGIN
      SELECT RAISE(ABORT, 'Site version snapshots are append-only and permanently immutable.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_site_versions_immutable_delete
    BEFORE DELETE ON site_versions
    BEGIN
      SELECT RAISE(ABORT, 'Site version snapshots cannot be deleted.');
    END;

    CREATE TABLE IF NOT EXISTS site_subscriptions (
      domain TEXT NOT NULL,
      subscriber_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY(domain, subscriber_id),
      FOREIGN KEY(domain) REFERENCES sites(domain) ON DELETE CASCADE,
      FOREIGN KEY(subscriber_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    -- =====================================================================
    -- SCHEMA v10: Genesis Authority, PQC Keys, Recovery/QR, ONECOIN Payments
    -- =====================================================================
    CREATE TABLE IF NOT EXISTS genesis_authority (
      id TEXT PRIMARY KEY NOT NULL CHECK(id = 'genesis_root'),
      root_awe_id TEXT NOT NULL,
      algorithm TEXT NOT NULL,
      root_public_key_json TEXT NOT NULL,
      pqc_public_key_b64 TEXT NOT NULL,
      manifest_json TEXT NOT NULL,
      manifest_hash TEXT NOT NULL,
      classical_signature TEXT NOT NULL,
      pqc_signature TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY(root_awe_id) REFERENCES identities(awe_id) ON DELETE RESTRICT
    );

    CREATE TRIGGER IF NOT EXISTS trg_genesis_authority_no_update
    BEFORE UPDATE ON genesis_authority
    BEGIN
      SELECT RAISE(ABORT, 'Genesis authority manifest is permanently immutable once anchored.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_genesis_authority_no_delete
    BEFORE DELETE ON genesis_authority
    BEGIN
      SELECT RAISE(ABORT, 'Genesis authority manifest cannot be deleted.');
    END;

    CREATE TABLE IF NOT EXISTS operational_keys (
      id TEXT PRIMARY KEY NOT NULL,
      awe_id TEXT NOT NULL,
      purpose TEXT NOT NULL CHECK(purpose IN ('signing', 'encryption', 'kem', 'admin_ops', 'recovery')),
      algorithm TEXT NOT NULL,
      public_key_b64 TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'rotated', 'revoked')),
      replaces_key_id TEXT,
      created_at INTEGER NOT NULL,
      revoked_at INTEGER,
      FOREIGN KEY(awe_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_op_keys_awe ON operational_keys(awe_id, status);

    CREATE TABLE IF NOT EXISTS revoked_keys (
      key_fingerprint TEXT PRIMARY KEY NOT NULL,
      awe_id TEXT NOT NULL,
      reason TEXT NOT NULL CHECK(length(reason) <= 240),
      revoked_by TEXT NOT NULL,
      revoked_at INTEGER NOT NULL
    );

    CREATE TRIGGER IF NOT EXISTS trg_revoked_keys_no_delete
    BEFORE DELETE ON revoked_keys
    BEGIN
      SELECT RAISE(ABORT, 'Revoked key records are permanently retained for security auditing.');
    END;

    CREATE TABLE IF NOT EXISTS signed_network_rules (
      id TEXT PRIMARY KEY NOT NULL,
      version INTEGER NOT NULL,
      rules_json TEXT NOT NULL,
      rules_hash TEXT NOT NULL,
      classical_signature TEXT NOT NULL,
      pqc_signature TEXT NOT NULL,
      signer_awe_id TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TRIGGER IF NOT EXISTS trg_signed_rules_no_update
    BEFORE UPDATE ON signed_network_rules
    BEGIN
      SELECT RAISE(ABORT, 'Signed network rule snapshots are append-only.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_signed_rules_no_delete
    BEFORE DELETE ON signed_network_rules
    BEGIN
      SELECT RAISE(ABORT, 'Signed network rule snapshots cannot be deleted.');
    END;

    CREATE TABLE IF NOT EXISTS recovery_codes (
      id TEXT PRIMARY KEY NOT NULL,
      awe_id TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      hint TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      used_at INTEGER,
      FOREIGN KEY(awe_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_recovery_codes_awe ON recovery_codes(awe_id, used_at);

    CREATE TABLE IF NOT EXISTS qr_login_challenges (
      code TEXT PRIMARY KEY NOT NULL,
      device_label TEXT NOT NULL CHECK(length(device_label) BETWEEN 1 AND 80),
      platform TEXT NOT NULL CHECK(length(platform) BETWEEN 1 AND 64),
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'consumed', 'expired')),
      approved_by_awe_id TEXT,
      session_token_enc TEXT,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      consumed_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS user_security_limits (
      awe_id TEXT PRIMARY KEY NOT NULL,
      daily_limit_minor INTEGER NOT NULL DEFAULT 10000000 CHECK(daily_limit_minor >= 1000),
      updated_at INTEGER NOT NULL,
      FOREIGN KEY(awe_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS merchant_accounts (
      id TEXT PRIMARY KEY NOT NULL,
      owner_id TEXT NOT NULL,
      name TEXT NOT NULL CHECK(length(name) BETWEEN 2 AND 80),
      domain TEXT NOT NULL DEFAULT '' CHECK(length(domain) <= 120),
      environment TEXT NOT NULL DEFAULT 'sandbox' CHECK(environment IN ('sandbox', 'production')),
      api_key_prefix TEXT NOT NULL,
      api_key_hash TEXT UNIQUE NOT NULL,
      webhook_url TEXT NOT NULL DEFAULT '' CHECK(length(webhook_url) <= 300),
      webhook_secret TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'suspended')),
      created_at INTEGER NOT NULL,
      FOREIGN KEY(owner_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_merchants_owner ON merchant_accounts(owner_id);

    CREATE TABLE IF NOT EXISTS payment_intents (
      id TEXT PRIMARY KEY NOT NULL,
      idempotency_key TEXT UNIQUE NOT NULL,
      merchant_id TEXT NOT NULL,
      buyer_id TEXT,
      environment TEXT NOT NULL CHECK(environment IN ('sandbox', 'production')),
      payment_type TEXT NOT NULL DEFAULT 'checkout' CHECK(payment_type IN ('checkout', 'subscription', 'invoice', 'qr')),
      description TEXT NOT NULL DEFAULT '' CHECK(length(description) <= 240),
      amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
      fee_bps INTEGER NOT NULL CHECK(fee_bps BETWEEN 100 AND 500),
      fee_minor INTEGER NOT NULL CHECK(fee_minor >= 0),
      net_minor INTEGER NOT NULL CHECK(net_minor > 0),
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'paid', 'refunded', 'disputed', 'cancelled')),
      finality_status TEXT NOT NULL DEFAULT 'pending' CHECK(finality_status IN ('pending', 'locally_verified')),
      qr_payload TEXT NOT NULL,
      ledger_entry_id TEXT,
      refund_entry_id TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      paid_at INTEGER,
      FOREIGN KEY(merchant_id) REFERENCES merchant_accounts(id) ON DELETE RESTRICT
    );
    CREATE INDEX IF NOT EXISTS idx_pay_intents_merchant ON payment_intents(merchant_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_pay_intents_buyer ON payment_intents(buyer_id, created_at DESC);

    CREATE TRIGGER IF NOT EXISTS trg_payment_intents_amounts_immutable
    BEFORE UPDATE ON payment_intents
    WHEN NEW.id != OLD.id
      OR NEW.merchant_id != OLD.merchant_id
      OR NEW.environment != OLD.environment
      OR NEW.payment_type != OLD.payment_type
      OR NEW.amount_minor != OLD.amount_minor
      OR NEW.fee_bps != OLD.fee_bps
      OR NEW.fee_minor != OLD.fee_minor
      OR NEW.net_minor != OLD.net_minor
      OR NEW.created_at != OLD.created_at
    BEGIN
      SELECT RAISE(ABORT, 'Payment intent amount, fee, and identity fields are permanently immutable.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_payment_intents_no_delete
    BEFORE DELETE ON payment_intents
    BEGIN
      SELECT RAISE(ABORT, 'Payment intents cannot be deleted.');
    END;

    CREATE TABLE IF NOT EXISTS payment_subscriptions (
      id TEXT PRIMARY KEY NOT NULL,
      merchant_id TEXT NOT NULL,
      subscriber_id TEXT NOT NULL,
      plan_name TEXT NOT NULL CHECK(length(plan_name) BETWEEN 2 AND 80),
      amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
      fee_bps INTEGER NOT NULL CHECK(fee_bps BETWEEN 100 AND 500),
      interval_days INTEGER NOT NULL CHECK(interval_days BETWEEN 1 AND 365),
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'paused', 'cancelled')),
      next_charge_at INTEGER NOT NULL,
      last_charged_at INTEGER,
      charge_count INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      FOREIGN KEY(merchant_id) REFERENCES merchant_accounts(id) ON DELETE CASCADE,
      FOREIGN KEY(subscriber_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS payment_disputes (
      id TEXT PRIMARY KEY NOT NULL,
      payment_intent_id TEXT NOT NULL,
      opened_by TEXT NOT NULL,
      reason TEXT NOT NULL CHECK(length(reason) BETWEEN 3 AND 600),
      evidence TEXT NOT NULL DEFAULT '' CHECK(length(evidence) <= 1200),
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'resolved_refund', 'resolved_release', 'rejected')),
      resolution_note TEXT NOT NULL DEFAULT '' CHECK(length(resolution_note) <= 600),
      resolved_by TEXT,
      created_at INTEGER NOT NULL,
      resolved_at INTEGER,
      FOREIGN KEY(payment_intent_id) REFERENCES payment_intents(id) ON DELETE RESTRICT,
      FOREIGN KEY(opened_by) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS payment_webhooks (
      id TEXT PRIMARY KEY NOT NULL,
      merchant_id TEXT NOT NULL,
      payment_intent_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      signature_hmac TEXT NOT NULL,
      delivery_status TEXT NOT NULL CHECK(delivery_status IN ('sandbox_logged', 'delivered', 'blocked_ssrf', 'failed')),
      http_status INTEGER,
      created_at INTEGER NOT NULL,
      FOREIGN KEY(merchant_id) REFERENCES merchant_accounts(id) ON DELETE CASCADE
    );

    -- =====================================================================
    -- SCHEMA v11: Full Messenger (Channels, Roles, Invites, Polls, Saved,
    --             Calls/WebRTC, Bots, Node Replication) & Developer Ecosystem
    -- =====================================================================
    CREATE TABLE IF NOT EXISTS channel_settings (
      channel_id TEXT PRIMARY KEY NOT NULL,
      visibility TEXT NOT NULL DEFAULT 'public' CHECK(visibility IN ('public', 'private')),
      channel_type TEXT NOT NULL DEFAULT 'group' CHECK(channel_type IN ('dm', 'group', 'channel', 'community')),
      topic TEXT NOT NULL DEFAULT '' CHECK(length(topic) <= 160),
      parent_channel_id TEXT,
      pinned_message_id TEXT,
      invite_code TEXT UNIQUE,
      slow_mode_sec INTEGER NOT NULL DEFAULT 0 CHECK(slow_mode_sec BETWEEN 0 AND 300),
      archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0, 1)),
      updated_at INTEGER NOT NULL,
      FOREIGN KEY(channel_id) REFERENCES channels(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS channel_member_roles (
      channel_id TEXT NOT NULL,
      awe_id TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('owner', 'admin', 'moderator', 'member')),
      muted INTEGER NOT NULL DEFAULT 0 CHECK(muted IN (0, 1)),
      updated_at INTEGER NOT NULL,
      PRIMARY KEY(channel_id, awe_id),
      FOREIGN KEY(channel_id) REFERENCES channels(id) ON DELETE CASCADE,
      FOREIGN KEY(awe_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS channel_replicas (
      channel_id TEXT NOT NULL,
      node_id TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'replica' CHECK(role IN ('primary', 'replica')),
      digest_sha256 TEXT NOT NULL DEFAULT '',
      message_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'synced' CHECK(status IN ('synced', 'pending', 'degraded')),
      synced_at INTEGER NOT NULL,
      PRIMARY KEY(channel_id, node_id),
      FOREIGN KEY(channel_id) REFERENCES channels(id) ON DELETE CASCADE,
      FOREIGN KEY(node_id) REFERENCES nodes(node_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS message_bookmarks (
      awe_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '' CHECK(length(note) <= 240),
      remind_at INTEGER,
      created_at INTEGER NOT NULL,
      PRIMARY KEY(awe_id, message_id),
      FOREIGN KEY(awe_id) REFERENCES identities(awe_id) ON DELETE CASCADE,
      FOREIGN KEY(message_id) REFERENCES messages(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_blocks (
      blocker_id TEXT NOT NULL,
      blocked_id TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '' CHECK(length(reason) <= 200),
      created_at INTEGER NOT NULL,
      PRIMARY KEY(blocker_id, blocked_id),
      FOREIGN KEY(blocker_id) REFERENCES identities(awe_id) ON DELETE CASCADE,
      FOREIGN KEY(blocked_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS chat_polls (
      id TEXT PRIMARY KEY NOT NULL,
      channel_id TEXT NOT NULL,
      message_id TEXT,
      created_by TEXT NOT NULL,
      question TEXT NOT NULL CHECK(length(question) BETWEEN 2 AND 240),
      options_json TEXT NOT NULL,
      multi_select INTEGER NOT NULL DEFAULT 0 CHECK(multi_select IN (0, 1)),
      closed INTEGER NOT NULL DEFAULT 0 CHECK(closed IN (0, 1)),
      created_at INTEGER NOT NULL,
      FOREIGN KEY(channel_id) REFERENCES channels(id) ON DELETE CASCADE,
      FOREIGN KEY(created_by) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS chat_poll_votes (
      poll_id TEXT NOT NULL,
      option_index INTEGER NOT NULL CHECK(option_index >= 0),
      voter_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY(poll_id, option_index, voter_id),
      FOREIGN KEY(poll_id) REFERENCES chat_polls(id) ON DELETE CASCADE,
      FOREIGN KEY(voter_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS call_sessions (
      id TEXT PRIMARY KEY NOT NULL,
      channel_id TEXT NOT NULL,
      join_code TEXT UNIQUE NOT NULL,
      call_type TEXT NOT NULL CHECK(call_type IN ('audio', 'video', 'room', 'screen')),
      started_by TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'ended')),
      participants_json TEXT NOT NULL DEFAULT '[]',
      started_at INTEGER NOT NULL,
      ended_at INTEGER,
      FOREIGN KEY(channel_id) REFERENCES channels(id) ON DELETE CASCADE,
      FOREIGN KEY(started_by) REFERENCES identities(awe_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_call_sessions_channel ON call_sessions(channel_id, started_at DESC);

    CREATE TABLE IF NOT EXISTS chat_bots (
      id TEXT PRIMARY KEY NOT NULL,
      owner_id TEXT NOT NULL,
      name TEXT NOT NULL CHECK(length(name) BETWEEN 2 AND 60),
      handle TEXT UNIQUE NOT NULL CHECK(length(handle) BETWEEN 3 AND 40),
      description TEXT NOT NULL DEFAULT '' CHECK(length(description) <= 300),
      token_prefix TEXT NOT NULL,
      token_hash TEXT UNIQUE NOT NULL,
      webhook_url TEXT NOT NULL DEFAULT '' CHECK(length(webhook_url) <= 300),
      webhook_secret TEXT NOT NULL,
      commands_json TEXT NOT NULL DEFAULT '[]',
      auto_replies_json TEXT NOT NULL DEFAULT '[]',
      enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0, 1)),
      created_at INTEGER NOT NULL,
      FOREIGN KEY(owner_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS chat_bot_channels (
      bot_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      added_by TEXT NOT NULL,
      added_at INTEGER NOT NULL,
      PRIMARY KEY(bot_id, channel_id),
      FOREIGN KEY(bot_id) REFERENCES chat_bots(id) ON DELETE CASCADE,
      FOREIGN KEY(channel_id) REFERENCES channels(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS file_share_links (
      token TEXT PRIMARY KEY NOT NULL,
      file_id TEXT NOT NULL,
      created_by TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      downloads INTEGER NOT NULL DEFAULT 0,
      max_downloads INTEGER,
      created_at INTEGER NOT NULL,
      FOREIGN KEY(file_id) REFERENCES files(id) ON DELETE CASCADE,
      FOREIGN KEY(created_by) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS developer_api_keys (
      id TEXT PRIMARY KEY NOT NULL,
      owner_id TEXT NOT NULL,
      label TEXT NOT NULL CHECK(length(label) BETWEEN 2 AND 64),
      key_prefix TEXT NOT NULL,
      key_hash TEXT UNIQUE NOT NULL,
      scopes_json TEXT NOT NULL DEFAULT '["read"]',
      rate_limit_per_min INTEGER NOT NULL DEFAULT 60 CHECK(rate_limit_per_min BETWEEN 1 AND 1000),
      usage_count INTEGER NOT NULL DEFAULT 0,
      last_used_at INTEGER,
      revoked_at INTEGER,
      created_at INTEGER NOT NULL,
      FOREIGN KEY(owner_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS developer_projects (
      id TEXT PRIMARY KEY NOT NULL,
      owner_id TEXT NOT NULL,
      name TEXT NOT NULL CHECK(length(name) BETWEEN 2 AND 80),
      repo_url TEXT NOT NULL DEFAULT '' CHECK(length(repo_url) <= 240),
      branch TEXT NOT NULL DEFAULT 'main' CHECK(length(branch) <= 64),
      runtime TEXT NOT NULL DEFAULT 'web' CHECK(runtime IN ('web', 'node', 'rust', 'python', 'android', 'desktop')),
      deploy_domain TEXT NOT NULL DEFAULT '' CHECK(length(deploy_domain) <= 120),
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'building', 'deployed', 'paused')),
      last_commit TEXT NOT NULL DEFAULT '' CHECK(length(last_commit) <= 80),
      description TEXT NOT NULL DEFAULT '' CHECK(length(description) <= 400),
      updated_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY(owner_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS federation_peers (
      id TEXT PRIMARY KEY NOT NULL,
      label TEXT NOT NULL CHECK(length(label) BETWEEN 2 AND 80),
      peer_url TEXT NOT NULL UNIQUE CHECK(length(peer_url) BETWEEN 8 AND 260),
      node_id TEXT NOT NULL DEFAULT '',
      region TEXT NOT NULL DEFAULT 'global',
      status TEXT NOT NULL DEFAULT 'unknown' CHECK(status IN ('unknown', 'online', 'degraded', 'offline')),
      schema_version INTEGER NOT NULL DEFAULT 0,
      peer_digest TEXT NOT NULL DEFAULT '',
      latency_ms INTEGER,
      last_error TEXT NOT NULL DEFAULT '',
      added_by TEXT NOT NULL,
      last_sync_at INTEGER,
      created_at INTEGER NOT NULL,
      FOREIGN KEY(added_by) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    -- =====================================================================
    -- SCHEMA v13: Server-Hosted Declarative Bot Studio, Bot Execution Logs,
    --             Channel Bans, Messenger Manager Controls & User Prefs
    -- =====================================================================
    CREATE TABLE IF NOT EXISTS bot_execution_logs (
      id TEXT PRIMARY KEY NOT NULL,
      bot_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      node_id TEXT NOT NULL,
      trigger_text TEXT NOT NULL,
      action_summary TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ok' CHECK(status IN ('ok', 'blocked', 'failover', 'error')),
      latency_ms INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      FOREIGN KEY(bot_id) REFERENCES chat_bots(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_bot_exec_logs_bot ON bot_execution_logs(bot_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS channel_bans (
      channel_id TEXT NOT NULL,
      awe_id TEXT NOT NULL,
      banned_by TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '' CHECK(length(reason) <= 240),
      created_at INTEGER NOT NULL,
      PRIMARY KEY(channel_id, awe_id),
      FOREIGN KEY(channel_id) REFERENCES channels(id) ON DELETE CASCADE,
      FOREIGN KEY(awe_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS messenger_user_prefs (
      awe_id TEXT PRIMARY KEY NOT NULL,
      read_receipts INTEGER NOT NULL DEFAULT 1 CHECK(read_receipts IN (0, 1)),
      typing_indicators INTEGER NOT NULL DEFAULT 1 CHECK(typing_indicators IN (0, 1)),
      offline_auto_cache INTEGER NOT NULL DEFAULT 1 CHECK(offline_auto_cache IN (0, 1)),
      compact_mode INTEGER NOT NULL DEFAULT 0 CHECK(compact_mode IN (0, 1)),
      sound_enabled INTEGER NOT NULL DEFAULT 1 CHECK(sound_enabled IN (0, 1)),
      bot_hints INTEGER NOT NULL DEFAULT 1 CHECK(bot_hints IN (0, 1)),
      updated_at INTEGER NOT NULL,
      FOREIGN KEY(awe_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );
  `);

  // Safe additive v13 columns for existing v12 databases
  ensureColumn("channel_settings", "rules_text", "rules_text TEXT NOT NULL DEFAULT ''");
  ensureColumn("channel_settings", "read_only", "read_only INTEGER NOT NULL DEFAULT 0");
  ensureColumn("channel_settings", "banned_words_json", "banned_words_json TEXT NOT NULL DEFAULT '[]'");
  ensureColumn("channel_settings", "allow_bots", "allow_bots INTEGER NOT NULL DEFAULT 1");
  ensureColumn("channel_settings", "welcome_message", "welcome_message TEXT NOT NULL DEFAULT ''");

  ensureColumn("chat_bots", "runtime_type", "runtime_type TEXT NOT NULL DEFAULT 'manifest'");
  ensureColumn("chat_bots", "status", "status TEXT NOT NULL DEFAULT 'running'");
  ensureColumn("chat_bots", "script_filename", "script_filename TEXT NOT NULL DEFAULT ''");
  ensureColumn("chat_bots", "script_content", "script_content TEXT NOT NULL DEFAULT ''");
  ensureColumn("chat_bots", "script_sha256", "script_sha256 TEXT NOT NULL DEFAULT ''");
  ensureColumn("chat_bots", "rules_json", "rules_json TEXT NOT NULL DEFAULT '[]'");
  ensureColumn("chat_bots", "target_node_ids_json", "target_node_ids_json TEXT NOT NULL DEFAULT '[]'");
  ensureColumn("chat_bots", "active_node_id", "active_node_id TEXT NOT NULL DEFAULT ''");
  ensureColumn("chat_bots", "last_heartbeat_at", "last_heartbeat_at INTEGER NOT NULL DEFAULT 0");
  ensureColumn("chat_bots", "runs_count", "runs_count INTEGER NOT NULL DEFAULT 0");

  // =====================================================================
  // SCHEMA v14: Hierarchical Node Groups, Node Share/Access Entitlements,
  //             Site↔Node Bindings, Declarative Backend Services & KV
  // =====================================================================
  ensureColumn("nodes", "network_share_percent", "network_share_percent INTEGER NOT NULL DEFAULT 100");
  ensureColumn("nodes", "access_mode", "access_mode TEXT NOT NULL DEFAULT 'public'");

  db.exec(`
    CREATE TABLE IF NOT EXISTS node_groups (
      id TEXT PRIMARY KEY NOT NULL,
      owner_id TEXT NOT NULL,
      name TEXT NOT NULL CHECK(length(name) BETWEEN 2 AND 80),
      description TEXT NOT NULL DEFAULT '' CHECK(length(description) <= 300),
      parent_group_id TEXT,
      visibility TEXT NOT NULL DEFAULT 'private' CHECK(visibility IN ('private', 'public')),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY(owner_id) REFERENCES identities(awe_id) ON DELETE CASCADE,
      FOREIGN KEY(parent_group_id) REFERENCES node_groups(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS idx_node_groups_parent ON node_groups(parent_group_id);

    CREATE TABLE IF NOT EXISTS node_group_members (
      group_id TEXT NOT NULL,
      node_id TEXT NOT NULL,
      added_at INTEGER NOT NULL,
      PRIMARY KEY(group_id, node_id),
      FOREIGN KEY(group_id) REFERENCES node_groups(id) ON DELETE CASCADE,
      FOREIGN KEY(node_id) REFERENCES nodes(node_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS site_node_bindings (
      domain TEXT PRIMARY KEY NOT NULL,
      target_type TEXT NOT NULL CHECK(target_type IN ('node', 'group')),
      target_id TEXT NOT NULL,
      failover_enabled INTEGER NOT NULL DEFAULT 1 CHECK(failover_enabled IN (0, 1)),
      bound_by TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY(bound_by) REFERENCES identities(awe_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS backend_services (
      id TEXT PRIMARY KEY NOT NULL,
      owner_id TEXT NOT NULL,
      name TEXT NOT NULL CHECK(length(name) BETWEEN 2 AND 80),
      slug TEXT UNIQUE NOT NULL CHECK(length(slug) BETWEEN 2 AND 64),
      service_type TEXT NOT NULL DEFAULT 'api' CHECK(service_type IN ('api', 'site_backend', 'bot_backend', 'worker', 'webhook', 'cron')),
      description TEXT NOT NULL DEFAULT '' CHECK(length(description) <= 300),
      routes_json TEXT NOT NULL DEFAULT '[]',
      target_type TEXT NOT NULL DEFAULT 'auto' CHECK(target_type IN ('auto', 'node', 'group')),
      target_id TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'running' CHECK(status IN ('running', 'paused', 'stopped')),
      runs_count INTEGER NOT NULL DEFAULT 0,
      last_invoked_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY(owner_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_backend_services_owner ON backend_services(owner_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS service_kv (
      service_id TEXT NOT NULL,
      kv_key TEXT NOT NULL CHECK(length(kv_key) BETWEEN 1 AND 128),
      kv_value TEXT NOT NULL CHECK(length(kv_value) <= 65536),
      updated_at INTEGER NOT NULL,
      PRIMARY KEY(service_id, kv_key),
      FOREIGN KEY(service_id) REFERENCES backend_services(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS backend_service_logs (
      id TEXT PRIMARY KEY NOT NULL,
      service_id TEXT NOT NULL,
      route_path TEXT NOT NULL,
      method TEXT NOT NULL,
      node_id TEXT NOT NULL,
      status_code INTEGER NOT NULL,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      summary TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY(service_id) REFERENCES backend_services(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_backend_service_logs_svc ON backend_service_logs(service_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS user_complaints (
      id TEXT PRIMARY KEY NOT NULL,
      author_id TEXT NOT NULL,
      author_alias TEXT NOT NULL,
      author_uid TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL CHECK(category IN ('network', 'payments', 'abuse', 'bug', 'access', 'other')),
      target_ref TEXT NOT NULL DEFAULT '' CHECK(length(target_ref) <= 160),
      subject TEXT NOT NULL CHECK(length(subject) BETWEEN 3 AND 160),
      body TEXT NOT NULL CHECK(length(body) BETWEEN 5 AND 4000),
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'under_review', 'resolved', 'declined')),
      admin_note TEXT NOT NULL DEFAULT '' CHECK(length(admin_note) <= 1200),
      resolution_guaranteed INTEGER NOT NULL DEFAULT 0 CHECK(resolution_guaranteed IN (0, 1)),
      reviewed_by TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      reviewed_at INTEGER,
      FOREIGN KEY(author_id) REFERENCES identities(awe_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_user_complaints_author ON user_complaints(author_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_user_complaints_status ON user_complaints(status, created_at DESC);

    CREATE TABLE IF NOT EXISTS geo_policies (
      region_code TEXT PRIMARY KEY NOT NULL,
      region_type TEXT NOT NULL CHECK(region_type IN ('global', 'continent', 'country')),
      region_name TEXT NOT NULL,
      continent_code TEXT NOT NULL,
      access_mode TEXT NOT NULL DEFAULT 'allow' CHECK(access_mode IN ('allow', 'read_only', 'block_requests', 'privileged_vip')),
      restrictions_json TEXT NOT NULL DEFAULT '{}',
      privileges_json TEXT NOT NULL DEFAULT '{}',
      ui_theme_json TEXT NOT NULL DEFAULT '{}',
      updated_by TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS geo_request_logs (
      id TEXT PRIMARY KEY NOT NULL,
      country_code TEXT NOT NULL,
      continent_code TEXT NOT NULL,
      policy_code TEXT,
      method TEXT NOT NULL,
      path TEXT NOT NULL,
      action_taken TEXT NOT NULL CHECK(action_taken IN ('allowed', 'blocked', 'restricted')),
      actor_id TEXT NOT NULL DEFAULT 'anon',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_geo_logs_region ON geo_request_logs(country_code, created_at DESC);
  `);

  db.prepare(
    "INSERT INTO schema_meta(key, value) VALUES('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  ).run(String(SCHEMA_VERSION));

  // Ensure system treasury, fees, and WORKS escrow accounting accounts exist (double-entry counterparties)
  const now = Date.now();
  db.prepare(
    "INSERT OR IGNORE INTO accounts(id, owner_id, kind, currency, created_at) VALUES('acct_treasury', NULL, 'treasury', 'ONECOIN', ?)"
  ).run(now);
  db.prepare(
    "INSERT OR IGNORE INTO accounts(id, owner_id, kind, currency, created_at) VALUES('acct_fees', NULL, 'fees', 'ONECOIN', ?)"
  ).run(now);
  db.prepare(
    "INSERT OR IGNORE INTO accounts(id, owner_id, kind, currency, created_at) VALUES('acct_works_escrow', NULL, 'escrow', 'ONECOIN', ?)"
  ).run(now);
  db.prepare(
    "INSERT OR IGNORE INTO accounts(id, owner_id, kind, currency, created_at) VALUES('acct_compute_escrow', NULL, 'escrow', 'ONECOIN', ?)"
  ).run(now);

  // Ensure default protocol & appearance configs exist
  db.prepare(
    "INSERT OR IGNORE INTO system_config(key, value_json, updated_by, updated_at) VALUES('protocol', ?, 'system', ?)"
  ).run(JSON.stringify(DEFAULT_PROTOCOL_CONFIG), now);
  db.prepare(
    "INSERT OR IGNORE INTO system_config(key, value_json, updated_by, updated_at) VALUES('appearance', ?, 'system', ?)"
  ).run(JSON.stringify(DEFAULT_APPEARANCE_CONFIG), now);
  // Upgrade untouched system-default appearance from legacy dark theme to calm warm light theme
  const currentAppRow = db
    .prepare("SELECT value_json, updated_by FROM system_config WHERE key = 'appearance'")
    .get() as { value_json: string; updated_by: string } | undefined;
  if (currentAppRow && currentAppRow.updated_by === "system") {
    try {
      const parsed = JSON.parse(currentAppRow.value_json) as { defaultTheme?: string };
      if (parsed.defaultTheme !== "light") {
        db.prepare("UPDATE system_config SET value_json = ?, updated_at = ? WHERE key = 'appearance' AND updated_by = 'system'").run(
          JSON.stringify({ ...parsed, defaultTheme: "light" }),
          now
        );
      }
    } catch {
      // Leave intact if unparseable
    }
  }
  db.prepare(
    "INSERT OR IGNORE INTO system_config(key, value_json, updated_by, updated_at) VALUES('builtin_apps', '[]', 'system', ?)"
  ).run(now);

  // Ensure official reference exchange rate rows exist (rates default to 0 until Founder sets them)
  const insertRate = db.prepare(
    "INSERT OR IGNORE INTO exchange_rates(symbol, label, kind, rate_per_onecoin, updated_by, updated_at) VALUES(?, ?, ?, ?, 'system', ?)"
  );
  for (const r of DEFAULT_EXCHANGE_RATES) {
    insertRate.run(r.symbol, r.label, r.kind, r.ratePerOnecoin, now);
  }

  // Verify SQLite integrity before marking ready
  const integrity = db.prepare("PRAGMA integrity_check").get() as { integrity_check: string } | undefined;
  if (!integrity || integrity.integrity_check !== "ok") {
    db.close();
    throw new Error("SQLite integrity check failed on startup.");
  }

  try {
    fs.chmodSync(dbPath, 0o600);
  } catch {
    // non-fatal on filesystems ignoring POSIX modes
  }

  const withTransaction = <T>(fn: () => T): T => {
    db.exec("BEGIN IMMEDIATE;");
    try {
      const result = fn();
      db.exec("COMMIT;");
      return result;
    } catch (err) {
      db.exec("ROLLBACK;");
      throw err;
    }
  };

  const getConfig = <T>(key: string, fallback: T): T => {
    const row = db.prepare("SELECT value_json FROM system_config WHERE key = ?").get(key) as
      | { value_json: string }
      | undefined;
    if (!row) return fallback;
    try {
      return JSON.parse(row.value_json) as T;
    } catch {
      return fallback;
    }
  };

  const setConfig = (key: string, value: unknown, updatedBy: string): void => {
    db.prepare(
      `INSERT INTO system_config(key, value_json, updated_by, updated_at)
       VALUES(?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
    ).run(key, JSON.stringify(value), updatedBy, Date.now());
  };

  const audit = (
    actorId: string,
    action: string,
    targetType: string,
    targetId: string,
    detail: Record<string, unknown>,
    ipBucket = "local"
  ) => {
    const id = `aud_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    db.prepare(
      `INSERT INTO audit_logs(id, actor_id, action, target_type, target_id, detail_json, ip_bucket, created_at)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, actorId, action, targetType, targetId, JSON.stringify(detail), ipBucket, Date.now());
  };

  const backupsDir = path.join(path.dirname(dbPath), "backups");
  try {
    fs.mkdirSync(backupsDir, { recursive: true, mode: 0o700 });
  } catch {
    // ignore if readonly filesystem
  }

  const pruneBackups = () => {
    try {
      const files = fs
        .readdirSync(backupsDir)
        .filter(f => f.endsWith(".sqlite3"))
        .map(name => ({
          name,
          mtime: fs.statSync(path.join(backupsDir, name)).mtimeMs
        }))
        .sort((a, b) => b.mtime - a.mtime);
      for (const stale of files.slice(10)) {
        try {
          fs.unlinkSync(path.join(backupsDir, stale.name));
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
  };

  const createBackup = (label = "auto"): { name: string; sizeBytes: number; createdAt: number } => {
    fs.mkdirSync(backupsDir, { recursive: true, mode: 0o700 });
    const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24) || "snap";
    const ts = new Date().toISOString().replace(/[:.]/g, "-");
    const name = `awenet-${safeLabel}-${ts}.sqlite3`;
    const target = path.join(backupsDir, name);
    const escapedTarget = target.replace(/'/g, "''");
    db.exec(`VACUUM INTO '${escapedTarget}';`);
    try {
      fs.chmodSync(target, 0o600);
    } catch {
      // ignore
    }
    pruneBackups();
    const st = fs.statSync(target);
    return { name, sizeBytes: st.size, createdAt: st.mtimeMs };
  };

  const listBackups = (): Array<{ name: string; sizeBytes: number; createdAt: number }> => {
    try {
      return fs
        .readdirSync(backupsDir)
        .filter(f => f.endsWith(".sqlite3"))
        .map(name => {
          const st = fs.statSync(path.join(backupsDir, name));
          return { name, sizeBytes: st.size, createdAt: st.mtimeMs };
        })
        .sort((a, b) => b.createdAt - a.createdAt);
    } catch {
      return [];
    }
  };

  const getBackupPath = (name: string): string | null => {
    if (!/^[a-zA-Z0-9._-]+\.sqlite3$/.test(name)) return null;
    const resolved = path.resolve(backupsDir, name);
    const root = path.resolve(backupsDir) + path.sep;
    if (!resolved.startsWith(root)) return null;
    return fs.existsSync(resolved) ? resolved : null;
  };

  // Automatic zero-loss boot snapshot whenever DB already holds real data
  try {
    const idCount = Number((db.prepare("SELECT COUNT(*) AS c FROM identities").get() as { c: number }).c);
    if (idCount > 0) {
      createBackup("boot");
    }
  } catch {
    // non-fatal on startup
  }

  return {
    db,
    dbPath,
    uploadsDir,
    backupsDir,
    schemaVersion: SCHEMA_VERSION,
    withTransaction,
    getConfig,
    setConfig,
    audit,
    createBackup,
    listBackups,
    getBackupPath,
    close: () => db.close()
  };
}
