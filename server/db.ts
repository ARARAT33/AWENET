import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const SCHEMA_VERSION = 5;

export interface AwenetDatabase {
  db: DatabaseSync;
  dbPath: string;
  uploadsDir: string;
  withTransaction<T>(fn: () => T): T;
  getConfig<T>(key: string, fallback: T): T;
  setConfig(key: string, value: unknown, updatedBy: string): void;
  audit(actorId: string, action: string, targetType: string, targetId: string, detail: Record<string, unknown>, ipBucket?: string): void;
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
  announcement: ""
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

  // Backfill unique 8–10 char UIDs for existing identities missing a UID
  const uidMissing = db
    .prepare("SELECT awe_id FROM identities WHERE uid IS NULL OR length(uid) < 8")
    .all() as Array<{ awe_id: string }>;
  const uidAlphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  for (const row of uidMissing) {
    let candidate = "";
    for (let i = 0; i < 40; i++) {
      let buf = "";
      const seed = `${row.awe_id}:${i}:${Date.now()}`;
      for (let j = 0; j < 9; j++) {
        buf += uidAlphabet[(seed.charCodeAt(j % seed.length) + j * 17 + i * 7) % uidAlphabet.length];
      }
      if (!db.prepare("SELECT 1 FROM identities WHERE uid = ?").get(buf)) {
        candidate = buf;
        break;
      }
    }
    if (candidate) {
      db.prepare("UPDATE identities SET uid = ? WHERE awe_id = ?").run(candidate, row.awe_id);
    }
  }
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_identities_uid ON identities(uid);");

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

  return {
    db,
    dbPath,
    uploadsDir,
    withTransaction,
    getConfig,
    setConfig,
    audit,
    close: () => db.close()
  };
}
