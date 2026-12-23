import crypto from "node:crypto";
import fs from "node:fs";
import type { Express, RequestHandler } from "express";
import { z } from "zod";
import { GoogleGenAI } from "@google/genai";
import { DEFAULT_APPEARANCE_CONFIG, DEFAULT_PROTOCOL_CONFIG, type AwenetDatabase } from "./db.ts";
import { ensureUserAccount, getAccountBalanceMinor, LedgerError, MINOR_PER_ONECOIN, postJournalEntry, verifyLedgerIntegrity } from "./ledger.ts";
import type { RealtimeHub } from "./ws.ts";
import {
  createDefaultGeoPolicy,
  findRegionDescriptor,
  SEASONAL_UI_PRESETS
} from "../src/core/geoControlEngine.ts";
import { APP_ICON_PRESETS, type AppIconVariant } from "../src/core/appIconEngine.ts";

export function registerAdminCommandCenter(
  app: Express,
  store: AwenetDatabase,
  hub: RealtimeHub,
  requireAuth: RequestHandler,
  requireFounder: RequestHandler
) {
  const getProtocolConfig = () => store.getConfig("protocol", DEFAULT_PROTOCOL_CONFIG);
  const getAppearanceConfig = () => store.getConfig("appearance", DEFAULT_APPEARANCE_CONFIG);

  const buildLiveNetworkSnapshot = () => {
    const idStats = store.db
      .prepare(
        `SELECT
           COUNT(*) AS total_users,
           SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active_users,
           SUM(CASE WHEN status = 'suspended' THEN 1 ELSE 0 END) AS suspended_users
         FROM identities`
      )
      .get() as Record<string, number>;

    const nodeStats = store.db
      .prepare(
        `SELECT
           COUNT(*) AS total_nodes,
           SUM(CASE WHEN status = 'online' THEN 1 ELSE 0 END) AS online_nodes,
           COALESCE(SUM(cpu_cores), 0) AS total_cpu,
           COALESCE(SUM(ram_gb), 0) AS total_ram_gb,
           COALESCE(SUM(storage_gb), 0) AS total_storage_gb,
           COALESCE(SUM(bandwidth_mbps), 0) AS total_bandwidth_mbps,
           COALESCE(AVG(reputation_score), 0) AS avg_rep
         FROM nodes WHERE removed_at IS NULL`
      )
      .get() as Record<string, number>;

    const activeSessions = Number(
      (store.db.prepare("SELECT COUNT(*) AS c FROM sessions WHERE revoked_at IS NULL AND expires_at > ?").get(Date.now()) as { c: number }).c
    );
    const totalDevices = Number(
      (store.db.prepare("SELECT COUNT(*) AS c FROM devices WHERE revoked_at IS NULL").get() as { c: number }).c
    );
    const totalPasskeys = Number((store.db.prepare("SELECT COUNT(*) AS c FROM passkeys").get() as { c: number }).c);
    const totalClusters = Number((store.db.prepare("SELECT COUNT(*) AS c FROM infra_clusters").get() as { c: number }).c);
    const cloudAgg = store.db
      .prepare(
        `SELECT
           COUNT(*) AS total_instances,
           SUM(CASE WHEN status = 'running' THEN 1 ELSE 0 END) AS running_instances,
           COALESCE(SUM(total_paid_minor), 0) AS cloud_revenue_minor
         FROM cloud_instances`
      )
      .get() as Record<string, number>;
    const totalSites = Number((store.db.prepare("SELECT COUNT(*) AS c FROM sites").get() as { c: number }).c);
    const appAgg = store.db
      .prepare(
        `SELECT COUNT(*) AS total_apps, SUM(CASE WHEN status = 'flagged' THEN 1 ELSE 0 END) AS flagged_apps FROM apps`
      )
      .get() as Record<string, number>;
    const openReports = Number((store.db.prepare("SELECT COUNT(*) AS c FROM app_reports WHERE status = 'open'").get() as { c: number }).c);
    const totalChannels = Number((store.db.prepare("SELECT COUNT(*) AS c FROM channels").get() as { c: number }).c);
    const totalMessages = Number((store.db.prepare("SELECT COUNT(*) AS c FROM messages WHERE deleted_at IS NULL").get() as { c: number }).c);
    const totalFiles = Number((store.db.prepare("SELECT COUNT(*) AS c FROM files").get() as { c: number }).c);
    const totalDistributedObjects = Number((store.db.prepare("SELECT COUNT(*) AS c FROM distributed_objects").get() as { c: number }).c);
    const activeListings = Number((store.db.prepare("SELECT COUNT(*) AS c FROM market_listings WHERE status = 'active'").get() as { c: number }).c);
    const completedOrders = Number((store.db.prepare("SELECT COUNT(*) AS c FROM market_orders").get() as { c: number }).c);
    const openBounties = Number((store.db.prepare("SELECT COUNT(*) AS c FROM bounties WHERE status = 'open'").get() as { c: number }).c);
    const pendingSubmissions = Number(
      (store.db.prepare("SELECT COUNT(*) AS c FROM bounty_submissions WHERE status = 'pending'").get() as { c: number }).c
    );
    const openWorks = Number((store.db.prepare("SELECT COUNT(*) AS c FROM works_tasks WHERE status IN ('open', 'submitted')").get() as { c: number }).c);
    const openProposals = Number((store.db.prepare("SELECT COUNT(*) AS c FROM proposals WHERE status = 'open'").get() as { c: number }).c);

    const circulatingSupply = -getAccountBalanceMinor(store, "acct_treasury") / MINOR_PER_ONECOIN;
    const onebankFeeRevenue = getAccountBalanceMinor(store, "acct_fees") / MINOR_PER_ONECOIN;
    const totalJournalEntries = Number((store.db.prepare("SELECT COUNT(*) AS c FROM journal_entries").get() as { c: number }).c);
    const totalLedgerVolume =
      Number((store.db.prepare("SELECT COALESCE(SUM(amount_minor), 0) AS s FROM journal_lines WHERE direction = 'credit'").get() as { s: number }).s) /
      MINOR_PER_ONECOIN;

    let dbFileSizeBytes = 0;
    let walFileSizeBytes = 0;
    try {
      dbFileSizeBytes = fs.statSync(store.dbPath).size;
      if (fs.existsSync(`${store.dbPath}-wal`)) walFileSizeBytes = fs.statSync(`${store.dbPath}-wal`).size;
    } catch {
      // ignore stat errors
    }
    const integrity = store.db.prepare("PRAGMA integrity_check").get() as { integrity_check: string } | undefined;

    return {
      totalUsers: Number(idStats.total_users || 0),
      activeUsers: Number(idStats.active_users || 0),
      suspendedUsers: Number(idStats.suspended_users || 0),
      activeSessions,
      totalDevices,
      totalPasskeys,
      totalNodes: Number(nodeStats.total_nodes || 0),
      onlineNodes: Number(nodeStats.online_nodes || 0),
      totalCpu: Number(nodeStats.total_cpu || 0),
      totalRamGb: Number(nodeStats.total_ram_gb || 0),
      totalStorageGb: Number(nodeStats.total_storage_gb || 0),
      totalBandwidthMbps: Number(nodeStats.total_bandwidth_mbps || 0),
      avgReputation: Math.round(Number(nodeStats.avg_rep || 0)),
      totalClusters,
      totalCloudInstances: Number(cloudAgg.total_instances || 0),
      runningCloudInstances: Number(cloudAgg.running_instances || 0),
      cloudRevenueOnecoin: Number(cloudAgg.cloud_revenue_minor || 0) / MINOR_PER_ONECOIN,
      totalSites,
      totalApps: Number(appAgg.total_apps || 0),
      flaggedApps: Number(appAgg.flagged_apps || 0),
      openReports,
      totalChannels,
      totalMessages,
      totalFiles,
      totalDistributedObjects,
      activeListings,
      completedOrders,
      openBounties,
      pendingSubmissions,
      openWorks,
      openProposals,
      circulatingSupply,
      onebankFeeRevenue,
      totalLedgerVolume,
      totalJournalEntries,
      dbFileSizeBytes,
      walFileSizeBytes,
      integrityOk: integrity?.integrity_check === "ok",
      wsConnections: hub.connectionCount()
    };
  };

  // =========================================================================
  // 1. Public Auth Users: Active Founder Broadcasts
  // =========================================================================
  app.get("/api/broadcasts/active", requireAuth, (_req, res) => {
    const rows = store.db
      .prepare("SELECT * FROM founder_broadcasts WHERE active = 1 ORDER BY created_at DESC LIMIT 5")
      .all() as Array<Record<string, unknown>>;
    res.json({
      broadcasts: rows.map(b => ({
        id: String(b.id),
        title: String(b.title),
        message: String(b.message),
        severity: String(b.severity),
        createdAt: Number(b.created_at)
      }))
    });
  });

  // =========================================================================
  // 2. Comprehensive Admin Command Center Snapshot
  // =========================================================================
  app.get("/api/admin/command-center", requireAuth, requireFounder, (_req, res) => {
    const metrics = buildLiveNetworkSnapshot();
    const now = Date.now();

    const usersRows = store.db
      .prepare(
        `SELECT i.awe_id, i.uid, i.alias, i.bio, i.algorithm, i.fingerprint, i.role, i.status,
                i.passcode_hash, i.netskl_issued_at, i.created_at, i.updated_at,
                (SELECT COUNT(*) FROM sessions s WHERE s.awe_id = i.awe_id AND s.revoked_at IS NULL AND s.expires_at > ?) AS active_sessions,
                (SELECT COUNT(*) FROM devices d WHERE d.awe_id = i.awe_id AND d.revoked_at IS NULL) AS device_count,
                (SELECT COUNT(*) FROM nodes n WHERE n.owner_id = i.awe_id AND n.removed_at IS NULL) AS node_count,
                (SELECT COUNT(*) FROM sites st WHERE st.owner_id = i.awe_id) AS site_count,
                (SELECT COUNT(*) FROM apps ap WHERE ap.author_id = i.awe_id) AS app_count
         FROM identities i
         ORDER BY CASE WHEN i.role = 'founder' THEN 0 ELSE 1 END, i.created_at DESC
         LIMIT 250`
      )
      .all(now) as Array<Record<string, unknown>>;

    const users = usersRows.map(u => {
      const acctId = `acct_user_${String(u.awe_id)}`;
      const balMinor = store.db.prepare("SELECT 1 FROM accounts WHERE id = ?").get(acctId)
        ? getAccountBalanceMinor(store, acctId)
        : 0;
      return {
        aweId: String(u.awe_id),
        uid: u.uid ? String(u.uid) : "",
        alias: String(u.alias),
        bio: String(u.bio || ""),
        algorithm: String(u.algorithm),
        fingerprint: String(u.fingerprint),
        role: String(u.role),
        status: String(u.status),
        hasPasscode: Boolean(u.passcode_hash),
        netsklIssuedAt: u.netskl_issued_at ? Number(u.netskl_issued_at) : null,
        createdAt: Number(u.created_at),
        activeSessions: Number(u.active_sessions || 0),
        deviceCount: Number(u.device_count || 0),
        nodeCount: Number(u.node_count || 0),
        siteCount: Number(u.site_count || 0),
        appCount: Number(u.app_count || 0),
        balance: balMinor / MINOR_PER_ONECOIN
      };
    });

    const sites = (
      store.db
        .prepare(
          `SELECT s.domain, s.tld, s.title, s.category, s.owner_id, s.aweid_auth_enabled, s.cid, s.updated_at, i.alias AS owner_alias
           FROM sites s JOIN identities i ON i.awe_id = s.owner_id
           ORDER BY s.updated_at DESC LIMIT 200`
        )
        .all() as Array<Record<string, unknown>>
    ).map(s => ({
      domain: String(s.domain),
      tld: String(s.tld || "awe"),
      title: String(s.title),
      category: String(s.category),
      ownerId: String(s.owner_id),
      ownerAlias: String(s.owner_alias),
      aweidAuthEnabled: Boolean(s.aweid_auth_enabled),
      cid: String(s.cid),
      updatedAt: Number(s.updated_at)
    }));

    const apps = (
      store.db
        .prepare(
          `SELECT a.*, i.alias AS author_alias,
                  (SELECT COUNT(*) FROM app_installs ai WHERE ai.app_id = a.id) AS install_count
           FROM apps a JOIN identities i ON i.awe_id = a.author_id
           ORDER BY a.updated_at DESC LIMIT 200`
        )
        .all() as Array<Record<string, unknown>>
    ).map(a => ({
      id: String(a.id),
      slug: String(a.slug),
      name: String(a.name),
      category: String(a.category),
      version: String(a.version),
      authorId: String(a.author_id),
      authorAlias: String(a.author_alias),
      price: Number(a.price_minor) / MINOR_PER_ONECOIN,
      launchTarget: String(a.launch_target),
      status: String(a.status),
      installCount: Number(a.install_count || 0),
      createdAt: Number(a.created_at)
    }));

    const cloudInstances = (
      store.db
        .prepare(
          `SELECT c.*, i.alias AS owner_alias
           FROM cloud_instances c JOIN identities i ON i.awe_id = c.owner_id
           ORDER BY c.created_at DESC LIMIT 150`
        )
        .all() as Array<Record<string, unknown>>
    ).map(c => ({
      id: String(c.id),
      name: String(c.name),
      kind: String(c.kind),
      plan: String(c.plan),
      status: String(c.status),
      ownerId: String(c.owner_id),
      ownerAlias: String(c.owner_alias),
      hostNodeId: c.host_node_id ? String(c.host_node_id) : null,
      customDomain: c.custom_domain ? String(c.custom_domain) : null,
      cpuCores: Number(c.cpu_cores),
      ramGb: Number(c.ram_gb),
      storageGb: Number(c.storage_gb),
      usageUnits: Number(c.usage_units),
      totalPaid: Number(c.total_paid_minor) / MINOR_PER_ONECOIN,
      createdAt: Number(c.created_at)
    }));

    const clusters = (
      store.db
        .prepare(
          `SELECT ic.*, i.alias AS owner_alias,
                  (SELECT COUNT(*) FROM infra_cluster_members m WHERE m.cluster_id = ic.id) AS member_count
           FROM infra_clusters ic JOIN identities i ON i.awe_id = ic.owner_id
           ORDER BY ic.created_at DESC LIMIT 120`
        )
        .all() as Array<Record<string, unknown>>
    ).map(c => ({
      id: String(c.id),
      name: String(c.name),
      kind: String(c.kind),
      region: String(c.region),
      ownerId: String(c.owner_id),
      ownerAlias: String(c.owner_alias),
      status: String(c.status),
      memberCount: Number(c.member_count || 0),
      createdAt: Number(c.created_at)
    }));

    const marketListings = (
      store.db
        .prepare(
          `SELECT l.*, i.alias AS seller_alias
           FROM market_listings l JOIN identities i ON i.awe_id = l.seller_id
           WHERE l.status != 'removed'
           ORDER BY l.created_at DESC LIMIT 150`
        )
        .all() as Array<Record<string, unknown>>
    ).map(l => ({
      id: String(l.id),
      title: String(l.title),
      category: String(l.category),
      itemType: String(l.item_type),
      sellerId: String(l.seller_id),
      sellerAlias: String(l.seller_alias),
      price: Number(l.price_minor) / MINOR_PER_ONECOIN,
      stock: Number(l.stock),
      status: String(l.status),
      createdAt: Number(l.created_at)
    }));

    const channels = (
      store.db
        .prepare(
          `SELECT c.id, c.name, c.kind, c.description, c.created_at,
                  (SELECT COUNT(*) FROM channel_members cm WHERE cm.channel_id = c.id) AS member_count,
                  (SELECT COUNT(*) FROM messages m WHERE m.channel_id = c.id AND m.deleted_at IS NULL) AS msg_count
           FROM channels c ORDER BY c.created_at DESC LIMIT 100`
        )
        .all() as Array<Record<string, unknown>>
    ).map(c => ({
      id: String(c.id),
      name: String(c.name),
      kind: String(c.kind),
      description: String(c.description || ""),
      memberCount: Number(c.member_count || 0),
      messageCount: Number(c.msg_count || 0),
      createdAt: Number(c.created_at)
    }));

    const broadcasts = (
      store.db.prepare("SELECT * FROM founder_broadcasts ORDER BY created_at DESC LIMIT 50").all() as Array<Record<string, unknown>>
    ).map(b => ({
      id: String(b.id),
      title: String(b.title),
      message: String(b.message),
      severity: String(b.severity),
      active: Boolean(b.active),
      createdAt: Number(b.created_at)
    }));

    const recentLedger = (
      store.db.prepare("SELECT * FROM journal_entries ORDER BY entry_index DESC LIMIT 35").all() as Array<Record<string, unknown>>
    ).map(e => {
      const lines = store.db
        .prepare("SELECT account_id, direction, amount_minor FROM journal_lines WHERE entry_id = ?")
        .all(String(e.id)) as Array<{ account_id: string; direction: string; amount_minor: number }>;
      const grossMinor = lines.filter(l => l.direction === "credit").reduce((s, l) => s + Number(l.amount_minor), 0);
      return {
        id: String(e.id),
        entryIndex: Number(e.entry_index),
        entryType: String(e.entry_type),
        memo: String(e.memo),
        createdBy: String(e.created_by),
        amount: grossMinor / MINOR_PER_ONECOIN,
        createdAt: Number(e.created_at)
      };
    });

    const distributedObjects = (
      store.db
        .prepare(
          `SELECT o.*,
                  (SELECT COUNT(*) FROM object_replicas r WHERE r.cid = o.cid AND r.status = 'healthy') AS healthy_replicas
           FROM distributed_objects o ORDER BY o.created_at DESC LIMIT 80`
        )
        .all() as Array<Record<string, unknown>>
    ).map(o => ({
      cid: String(o.cid),
      name: String(o.name),
      sizeBytes: Number(o.size_bytes),
      totalChunks: Number(o.total_chunks),
      replicationFactor: Number(o.replication_factor),
      healthyReplicas: Number(o.healthy_replicas || 0),
      createdAt: Number(o.created_at)
    }));

    res.json({
      metrics,
      ledgerIntegrity: verifyLedgerIntegrity(store),
      config: getProtocolConfig(),
      users,
      sites,
      apps,
      cloudInstances,
      clusters,
      marketListings,
      channels,
      broadcasts,
      recentLedger,
      distributedObjects
    });
  });

  // =========================================================================
  // 3. Deep User Inspector + Device & Session Revocation
  // =========================================================================
  app.get("/api/admin/users/:aweId/inspect", requireAuth, requireFounder, (req, res) => {
    const targetId = String(req.params.aweId);
    const user = store.db
      .prepare("SELECT awe_id, uid, alias, bio, algorithm, fingerprint, role, status, netskl_issued_at, passcode_hash, created_at FROM identities WHERE awe_id = ?")
      .get(targetId) as Record<string, unknown> | undefined;
    if (!user) {
      res.status(404).json({ error: "not_found" });
      return;
    }

    const devices = store.db
      .prepare("SELECT id, label, platform, created_at, last_seen_at, revoked_at FROM devices WHERE awe_id = ? ORDER BY created_at DESC")
      .all(targetId) as Array<Record<string, unknown>>;
    const sessions = store.db
      .prepare("SELECT token_hash, device_id, created_at, expires_at, revoked_at FROM sessions WHERE awe_id = ? ORDER BY created_at DESC LIMIT 30")
      .all(targetId) as Array<Record<string, unknown>>;
    const nodes = store.db
      .prepare("SELECT node_id, cluster_name, status, tier, cpu_cores, ram_gb, reputation_score FROM nodes WHERE owner_id = ? AND removed_at IS NULL")
      .all(targetId) as Array<Record<string, unknown>>;
    const sites = store.db
      .prepare("SELECT domain, title, tld, updated_at FROM sites WHERE owner_id = ?")
      .all(targetId) as Array<Record<string, unknown>>;

    const acctId = `acct_user_${targetId}`;
    const balanceMinor = store.db.prepare("SELECT 1 FROM accounts WHERE id = ?").get(acctId) ? getAccountBalanceMinor(store, acctId) : 0;

    res.json({
      identity: {
        aweId: String(user.awe_id),
        uid: user.uid ? String(user.uid) : "",
        alias: String(user.alias),
        bio: String(user.bio || ""),
        algorithm: String(user.algorithm),
        fingerprint: String(user.fingerprint),
        role: String(user.role),
        status: String(user.status),
        hasPasscode: Boolean(user.passcode_hash),
        netsklIssuedAt: user.netskl_issued_at ? Number(user.netskl_issued_at) : null,
        createdAt: Number(user.created_at),
        balance: balanceMinor / MINOR_PER_ONECOIN
      },
      devices: devices.map(d => ({
        id: String(d.id),
        label: String(d.label),
        platform: String(d.platform),
        createdAt: Number(d.created_at),
        lastSeenAt: Number(d.last_seen_at),
        revokedAt: d.revoked_at ? Number(d.revoked_at) : null
      })),
      sessions: sessions.map(s => ({
        idPrefix: String(s.token_hash).slice(0, 12),
        deviceId: s.device_id ? String(s.device_id) : null,
        createdAt: Number(s.created_at),
        expiresAt: Number(s.expires_at),
        revokedAt: s.revoked_at ? Number(s.revoked_at) : null,
        active: !s.revoked_at && Number(s.expires_at) > Date.now()
      })),
      nodes: nodes.map(n => ({
        nodeId: String(n.node_id),
        clusterName: String(n.cluster_name),
        status: String(n.status),
        tier: String(n.tier || "standard"),
        cpuCores: Number(n.cpu_cores),
        ramGb: Number(n.ram_gb),
        reputationScore: Number(n.reputation_score)
      })),
      sites: sites.map(s => ({
        domain: String(s.domain),
        title: String(s.title),
        tld: String(s.tld || "awe"),
        updatedAt: Number(s.updated_at)
      }))
    });
  });

  app.post("/api/admin/users/:aweId/revoke-sessions", requireAuth, requireFounder, (req, res) => {
    const targetId = String(req.params.aweId);
    const now = Date.now();
    const info =
      targetId === req.authUser!.aweId
        ? store.db
            .prepare("UPDATE sessions SET revoked_at = ? WHERE awe_id = ? AND token_hash != ? AND revoked_at IS NULL")
            .run(now, targetId, req.authUser!.tokenHash)
        : store.db.prepare("UPDATE sessions SET revoked_at = ? WHERE awe_id = ? AND revoked_at IS NULL").run(now, targetId);
    store.audit(req.authUser!.aweId, "founder.sessions_revoked", "identity", targetId, { count: Number(info.changes) });
    res.json({ ok: true, revokedCount: Number(info.changes) });
  });

  app.delete("/api/admin/users/:aweId/devices/:deviceId", requireAuth, requireFounder, (req, res) => {
    const targetId = String(req.params.aweId);
    const deviceId = String(req.params.deviceId);
    const now = Date.now();
    const info = store.db
      .prepare("UPDATE devices SET revoked_at = ? WHERE id = ? AND awe_id = ? AND revoked_at IS NULL")
      .run(now, deviceId, targetId);
    if (!info.changes) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    store.db.prepare("UPDATE sessions SET revoked_at = ? WHERE device_id = ? AND awe_id = ?").run(now, deviceId, targetId);
    store.audit(req.authUser!.aweId, "founder.device_revoked", "device", deviceId, { targetId });
    res.json({ ok: true });
  });

  // =========================================================================
  // 4. Ecosystem Moderation (Reports, Proposals, Sites, Cloud, Market, Bounties, Treasury Grants)
  // =========================================================================
  app.patch("/api/admin/reports/:id", requireAuth, requireFounder, (req, res) => {
    const parsed = z.object({ status: z.enum(["open", "reviewed", "dismissed"]) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const id = String(req.params.id);
    const info = store.db.prepare("UPDATE app_reports SET status = ? WHERE id = ?").run(parsed.data.status, id);
    if (!info.changes) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    store.audit(req.authUser!.aweId, "founder.report_updated", "app_report", id, { status: parsed.data.status });
    res.json({ ok: true });
  });

  app.patch("/api/admin/proposals/:id", requireAuth, requireFounder, (req, res) => {
    const parsed = z.object({ status: z.enum(["open", "adopted", "rejected"]) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const id = String(req.params.id);
    const info = store.db.prepare("UPDATE proposals SET status = ? WHERE id = ?").run(parsed.data.status, id);
    if (!info.changes) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    store.audit(req.authUser!.aweId, "founder.proposal_resolved", "proposal", id, { status: parsed.data.status });
    hub.broadcast("governance:changed", { proposalId: id, status: parsed.data.status });
    res.json({ ok: true });
  });

  app.patch("/api/admin/bounties/:id", requireAuth, requireFounder, (req, res) => {
    const parsed = z.object({ status: z.enum(["open", "closed"]) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const id = String(req.params.id);
    const info = store.db.prepare("UPDATE bounties SET status = ? WHERE id = ?").run(parsed.data.status, id);
    if (!info.changes) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    store.audit(req.authUser!.aweId, "founder.bounty_status", "bounty", id, { status: parsed.data.status });
    res.json({ ok: true });
  });

  app.delete("/api/admin/sites/:domain", requireAuth, requireFounder, (req, res) => {
    const domain = String(req.params.domain).toLowerCase();
    const info = store.db.prepare("DELETE FROM sites WHERE lower(domain) = ?").run(domain);
    if (!info.changes) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    store.audit(req.authUser!.aweId, "founder.site_removed", "site", domain, {});
    hub.broadcast("site:published", { domain, deleted: true });
    res.json({ ok: true });
  });

  app.post("/api/admin/cloud/:id/status", requireAuth, requireFounder, (req, res) => {
    const parsed = z.object({ status: z.enum(["running", "stopped"]) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const id = String(req.params.id);
    const info = store.db.prepare("UPDATE cloud_instances SET status = ? WHERE id = ?").run(parsed.data.status, id);
    if (!info.changes) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    store.db
      .prepare("INSERT INTO cloud_events(id, instance_id, actor_id, event_type, summary, created_at) VALUES(?, ?, ?, 'admin_status', ?, ?)")
      .run(`cev_${crypto.randomBytes(6).toString("hex")}`, id, req.authUser!.aweId, `Founder set instance ${parsed.data.status}`, Date.now());
    store.audit(req.authUser!.aweId, "founder.cloud_status", "cloud_instance", id, { status: parsed.data.status });
    res.json({ ok: true });
  });

  app.patch("/api/admin/market/:id", requireAuth, requireFounder, (req, res) => {
    const parsed = z.object({ status: z.enum(["active", "paused", "removed"]) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const id = String(req.params.id);
    const info = store.db
      .prepare("UPDATE market_listings SET status = ?, updated_at = ? WHERE id = ?")
      .run(parsed.data.status, Date.now(), id);
    if (!info.changes) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    store.audit(req.authUser!.aweId, "founder.listing_moderated", "market_listing", id, { status: parsed.data.status });
    res.json({ ok: true });
  });

  app.post("/api/admin/treasury/grant", requireAuth, requireFounder, (req, res) => {
    const parsed = z
      .object({
        toAweId: z.string().trim().min(4).max(64),
        amount: z.number().positive().max(100_000),
        memo: z.string().trim().min(3).max(200)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", message: "Valid recipient, positive amount, and memo are required." });
      return;
    }
    const recipient = store.db
      .prepare("SELECT awe_id, alias FROM identities WHERE awe_id = ? OR lower(uid) = lower(?) OR lower(alias) = lower(?)")
      .get(parsed.data.toAweId, parsed.data.toAweId, parsed.data.toAweId) as { awe_id: string; alias: string } | undefined;
    if (!recipient) {
      res.status(404).json({ error: "recipient_not_found", message: "Recipient identity not found." });
      return;
    }
    const amountMinor = Math.round(parsed.data.amount * MINOR_PER_ONECOIN);
    if (amountMinor <= 0) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    try {
      const targetAcct = ensureUserAccount(store, recipient.awe_id);
      const je = postJournalEntry(store, {
        idempotencyKey: `grant_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`,
        entryType: "reward",
        memo: `Founder Treasury Grant: ${parsed.data.memo}`,
        referenceId: recipient.awe_id,
        createdBy: req.authUser!.aweId,
        lines: [
          { accountId: "acct_treasury", direction: "debit", amountMinor },
          { accountId: targetAcct, direction: "credit", amountMinor }
        ]
      });
      store.audit(req.authUser!.aweId, "founder.treasury_grant", "identity", recipient.awe_id, {
        alias: recipient.alias,
        amount: amountMinor / MINOR_PER_ONECOIN,
        memo: parsed.data.memo
      });
      hub.broadcast("ledger:updated", {});
      res.status(201).json({
        ok: true,
        recipientAweId: recipient.awe_id,
        recipientAlias: recipient.alias,
        amount: amountMinor / MINOR_PER_ONECOIN,
        ledgerEntryId: je.id
      });
    } catch (err) {
      if (err instanceof LedgerError) {
        res.status(409).json({ error: err.code, message: err.message });
        return;
      }
      throw err;
    }
  });

  // =========================================================================
  // 5. Global Broadcasts & Security Audit Export
  // =========================================================================
  app.post("/api/admin/broadcasts", requireAuth, requireFounder, (req, res) => {
    const parsed = z
      .object({
        title: z.string().trim().min(2).max(140),
        message: z.string().trim().min(2).max(1000),
        severity: z.enum(["info", "warning", "critical"]).default("info"),
        pinBanner: z.boolean().optional().default(true)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const id = `brd_${crypto.randomBytes(6).toString("hex")}`;
    const now = Date.now();
    store.db
      .prepare("INSERT INTO founder_broadcasts(id, title, message, severity, active, created_by, created_at) VALUES(?, ?, ?, ?, 1, ?, ?)")
      .run(id, parsed.data.title, parsed.data.message, parsed.data.severity, req.authUser!.aweId, now);
    if (parsed.data.pinBanner) {
      const nextAppearance = { ...getAppearanceConfig(), announcement: `${parsed.data.title}: ${parsed.data.message}`.slice(0, 300) };
      store.setConfig("appearance", nextAppearance, req.authUser!.aweId);
      hub.broadcast("appearance:changed", nextAppearance);
    }
    store.audit(req.authUser!.aweId, "founder.broadcast_sent", "broadcast", id, { title: parsed.data.title, severity: parsed.data.severity });
    hub.broadcast("founder:broadcast", { id, title: parsed.data.title, message: parsed.data.message, severity: parsed.data.severity, createdAt: now });
    res.status(201).json({ ok: true, id });
  });

  app.patch("/api/admin/broadcasts/:id", requireAuth, requireFounder, (req, res) => {
    const parsed = z.object({ active: z.boolean() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const id = String(req.params.id);
    store.db.prepare("UPDATE founder_broadcasts SET active = ? WHERE id = ?").run(parsed.data.active ? 1 : 0, id);
    hub.broadcast("founder:broadcast", { id, active: parsed.data.active });
    res.json({ ok: true });
  });

  app.delete("/api/admin/broadcasts/:id", requireAuth, requireFounder, (req, res) => {
    const id = String(req.params.id);
    store.db.prepare("DELETE FROM founder_broadcasts WHERE id = ?").run(id);
    hub.broadcast("founder:broadcast", { id, deleted: true });
    res.json({ ok: true });
  });

  app.get("/api/admin/audit/export", requireAuth, requireFounder, (_req, res) => {
    const logs = store.db.prepare("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 500").all() as Array<Record<string, unknown>>;
    const payload = {
      exportedAt: new Date().toISOString(),
      count: logs.length,
      logs: logs.map(l => ({
        id: String(l.id),
        actorId: String(l.actor_id),
        action: String(l.action),
        targetType: String(l.target_type),
        targetId: String(l.target_id),
        detail: JSON.parse(String(l.detail_json || "{}")),
        ipBucket: String(l.ip_bucket),
        createdAt: Number(l.created_at)
      }))
    };
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="awenet-audit-${Date.now()}.json"`);
    res.send(JSON.stringify(payload, null, 2));
  });

  // =========================================================================
  // 6. Upgraded Persistent Founder-Only Private AI Chatbot (Gemini API)
  // =========================================================================
  const buildSystemInstruction = (focusMode: string) => {
    const snap = buildLiveNetworkSnapshot();
    const cfg = getProtocolConfig();
    const recentAudits = store.db
      .prepare("SELECT action, target_type, target_id, created_at FROM audit_logs ORDER BY created_at DESC LIMIT 8")
      .all() as Array<{ action: string; target_type: string; target_id: string; created_at: number }>;

    return [
      "You are the private executive AI advisor exclusively inside the AWENET Founder ADMIN Dash.",
      "Reply clearly, directly, and practically in the exact language the Founder uses (Armenian or English).",
      "Respect strict AWENET user sovereignty: NEVER suggest confiscating, freezing, or deducting personal ONECOIN user balances.",
      `Current focus mode: ${focusMode}.`,
      "Live AWENET SQLite Telemetry Snapshot:",
      `- Identities: ${snap.totalUsers} total (${snap.activeUsers} active, ${snap.suspendedUsers} suspended), ${snap.activeSessions} active sessions, ${snap.totalDevices} devices, ${snap.wsConnections} live WebSocket peers.`,
      `- Mesh Infrastructure: ${snap.totalNodes} nodes (${snap.onlineNodes} online), ${snap.totalCpu} CPU cores, ${snap.totalRamGb} GB RAM, ${snap.totalStorageGb} GB storage, ${snap.totalBandwidthMbps} Mbps bandwidth, ${snap.totalClusters} infra clusters.`,
      `- Decontrol Cloud & Sites: ${snap.runningCloudInstances}/${snap.totalCloudInstances} running cloud instances (${snap.cloudRevenueOnecoin.toFixed(3)} ONE billed), ${snap.totalSites} AWETLD sites, ${snap.totalApps} apps (${snap.flaggedApps} flagged, ${snap.openReports} open reports).`,
      `- ONEBANK & Economy: ${snap.circulatingSupply.toFixed(3)} ONE circulating supply, ${snap.onebankFeeRevenue.toFixed(3)} ONE fee revenue (${cfg.marketplaceFeePercent}% fee rate), ${snap.totalJournalEntries} verified journal entries (${snap.totalLedgerVolume.toFixed(2)} ONE volume), ${snap.openBounties} open bounties (${snap.pendingSubmissions} pending review), ${snap.openWorks} active WORKS tasks, ${snap.activeListings} store listings.`,
      `- Policy & Integrity: openRegistration=${cfg.openRegistration}, maintenanceMode=${cfg.maintenanceMode}, requireSignedMessages=${cfg.requireSignedMessages}, minKey=${cfg.minKeyAlgorithm}, dbIntegrity=${snap.integrityOk ? "OK" : "CHECK"}.`,
      `- Recent Audit Events: ${recentAudits.map(a => `${a.action}(${a.target_type}:${a.target_id})`).join(", ") || "none"}.`,
      "",
      "LIVE CONTROL ACTIONS:",
      "When the Founder explicitly asks you to CHANGE the app's UI theme, seasonal look, app icon, favicon, brand title, logo badge, or a country's geo policy/theme/block/VIP status on the World Map, append a single action block at the very end of your reply in this exact format:",
      "<<<AWENET_ACTION",
      '{"appearance":{"seasonalPreset":"winter|spring|summer|autumn|new_year|vardavar|armenian_heritage|cyber_aurora|default","appIconVariant":"default|winter|spring|summer|autumn|new_year|vardavar|armenian_heritage|cyber_aurora|custom","appIconSymbol":"mesh|snowflake|blossom|sun|leaf|star|droplet|ararat|aurora|shield","appIconColorA":"#HEX","appIconColorB":"#HEX","appIconBg":"#HEX","brandTitle":"optional","badgeText":"optional","announcement":"optional"},"country":{"code":"ISO2 e.g. AM/JP/US","accessMode":"allow|read_only|block_requests|privileged_vip","presetId":"optional seasonal preset","greeting":"optional banner","quarantine":false}}',
      "AWENET_ACTION>>>",
      "Only include the keys the Founder requested. Never invent destructive actions they didn't ask for."
    ].join("\n");
  };

  app.get("/api/admin/ai/history", requireAuth, requireFounder, (req, res) => {
    const rows = store.db
      .prepare("SELECT id, role, content, model, created_at FROM founder_ai_messages WHERE founder_id = ? ORDER BY created_at ASC LIMIT 120")
      .all(req.authUser!.aweId) as Array<Record<string, unknown>>;
    res.json({
      messages: rows.map(r => ({
        id: String(r.id),
        role: String(r.role) as "founder" | "ai",
        content: String(r.content),
        model: String(r.model),
        createdAt: Number(r.created_at)
      }))
    });
  });

  app.delete("/api/admin/ai/history", requireAuth, requireFounder, (req, res) => {
    store.db.prepare("DELETE FROM founder_ai_messages WHERE founder_id = ?").run(req.authUser!.aweId);
    store.audit(req.authUser!.aweId, "founder.ai_history_cleared", "ai", req.authUser!.aweId, {});
    res.json({ ok: true });
  });

  app.post("/api/admin/ai", requireAuth, requireFounder, async (req, res) => {
    const parsed = z
      .object({
        prompt: z.string().trim().min(1).max(4000),
        mode: z.enum(["executive", "security", "economy", "strategy"]).optional().default("executive")
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", message: "Prompt must be 1–4000 characters." });
      return;
    }
    const apiKey = (process.env.GEMINI_API_KEY || "").trim();
    if (!apiKey || apiKey === "undefined" || apiKey === "null") {
      res.status(503).json({
        error: "ai_not_configured",
        message: "GEMINI_API_KEY is not configured in Settings > Secrets."
      });
      return;
    }

    const founderId = req.authUser!.aweId;
    const historyRows = store.db
      .prepare("SELECT role, content FROM founder_ai_messages WHERE founder_id = ? ORDER BY created_at DESC LIMIT 16")
      .all(founderId) as Array<{ role: string; content: string }>;
    const chronological = historyRows.reverse();

    const interactionInput =
      chronological.length === 0
        ? parsed.data.prompt
        : [
            ...chronological.map(m =>
              m.role === "founder"
                ? { type: "user_input" as const, content: [{ type: "text" as const, text: m.content }] }
                : { type: "model_output" as const, content: [{ type: "text" as const, text: m.content }] }
            ),
            { type: "user_input" as const, content: [{ type: "text" as const, text: parsed.data.prompt }] }
          ];

    try {
      const ai = new GoogleGenAI({
        apiKey,
        apiVersion: "v1beta",
        httpOptions: { headers: { "User-Agent": "aistudio-build" } }
      });
      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        system_instruction: buildSystemInstruction(parsed.data.mode),
        input: interactionInput,
        store: false
      });

      const rawReplyText = interaction.output_text || "No response text returned.";
      const appliedActions: string[] = [];

      // Parse & safely execute optional structured AWENET_ACTION emitted by Founder AI
      let replyText = rawReplyText;
      const actionMatch = rawReplyText.match(/<<<AWENET_ACTION\s*([\s\S]*?)\s*AWENET_ACTION>>>/);
      if (actionMatch) {
        replyText = rawReplyText.replace(actionMatch[0], "").trim();
        try {
          const parsedActionJson = JSON.parse(actionMatch[1]);
          const actionSchema = z.object({
            appearance: z
              .object({
                seasonalPreset: z.string().trim().max(48).optional(),
                appIconVariant: z.string().trim().max(48).optional(),
                appIconSymbol: z
                  .enum(["mesh", "snowflake", "blossom", "sun", "leaf", "star", "droplet", "ararat", "aurora", "shield"])
                  .optional(),
                appIconColorA: z.string().regex(/^#[0-9a-fA-F]{3,6}$/).optional(),
                appIconColorB: z.string().regex(/^#[0-9a-fA-F]{3,6}$/).optional(),
                appIconBg: z.string().regex(/^#[0-9a-fA-F]{3,6}$/).optional(),
                brandTitle: z.string().trim().min(1).max(32).optional(),
                badgeText: z.string().trim().max(12).optional(),
                announcement: z.string().trim().max(300).optional()
              })
              .optional(),
            country: z
              .object({
                code: z.string().trim().min(2).max(6),
                accessMode: z.enum(["allow", "read_only", "block_requests", "privileged_vip"]).optional(),
                presetId: z.string().trim().max(48).optional(),
                greeting: z.string().trim().max(200).optional(),
                quarantine: z.boolean().optional()
              })
              .optional()
          });
          const valid = actionSchema.safeParse(parsedActionJson);
          if (valid.success) {
            if (valid.data.appearance) {
              const appPatch = valid.data.appearance;
              const current = getAppearanceConfig();
              const nextApp = { ...current, ...appPatch };
              if (appPatch.seasonalPreset && !appPatch.appIconVariant) {
                const iconPreset =
                  APP_ICON_PRESETS[appPatch.seasonalPreset as Exclude<AppIconVariant, "custom">];
                if (iconPreset) {
                  nextApp.appIconVariant = iconPreset.variant;
                  nextApp.appIconSymbol = appPatch.appIconSymbol || iconPreset.symbol;
                  nextApp.appIconColorA = appPatch.appIconColorA || iconPreset.colorA;
                  nextApp.appIconColorB = appPatch.appIconColorB || iconPreset.colorB;
                  nextApp.appIconBg = appPatch.appIconBg || iconPreset.bgHex;
                }
              }
              store.setConfig("appearance", nextApp, founderId);
              hub.broadcast("appearance:changed", nextApp);
              store.audit(founderId, "founder.ai_appearance_changed", "appearance", "global", appPatch);
              appliedActions.push(
                `Global UI & App Icon updated (${nextApp.seasonalPreset || nextApp.appIconVariant || "custom"})`
              );
            }
            if (valid.data.country) {
              const c = valid.data.country;
              const desc = findRegionDescriptor(c.code);
              if (desc) {
                const base = createDefaultGeoPolicy(desc);
                const preset = c.presetId ? SEASONAL_UI_PRESETS.find(p => p.id === c.presetId) : undefined;
                const existingRow = store.db
                  .prepare("SELECT * FROM geo_policies WHERE region_code = ?")
                  .get(desc.code) as Record<string, unknown> | undefined;
                const existingRestr = existingRow
                  ? { ...base.restrictions, ...JSON.parse(String(existingRow.restrictions_json || "{}")) }
                  : base.restrictions;
                const existingPriv = existingRow
                  ? { ...base.privileges, ...JSON.parse(String(existingRow.privileges_json || "{}")) }
                  : base.privileges;
                const existingTheme = existingRow
                  ? { ...base.uiTheme, ...JSON.parse(String(existingRow.ui_theme_json || "{}")) }
                  : base.uiTheme;

                const nextMode = c.quarantine
                  ? "block_requests"
                  : c.accessMode || (existingRow ? String(existingRow.access_mode) : base.accessMode);
                const nextRestr = c.quarantine
                  ? {
                      ...existingRestr,
                      disableApps: true,
                      disablePublishing: true,
                      disableStore: true,
                      disableMessenger: true,
                      disableCloud: true
                    }
                  : existingRestr;
                const nextTheme = preset
                  ? {
                      ...existingTheme,
                      presetId: preset.id,
                      customName: preset.label,
                      accentHex: preset.accentHex,
                      tealHex: preset.tealHex,
                      canvasBgHex: preset.canvasBgHex,
                      surfaceBgHex: preset.surfaceBgHex,
                      textHex: preset.textHex,
                      particleEffect: preset.particleEffect,
                      greeting: c.greeting ?? preset.greeting,
                      customCss: preset.customCss
                    }
                  : c.greeting !== undefined
                    ? { ...existingTheme, greeting: c.greeting }
                    : existingTheme;

                const nowTs = Date.now();
                store.db
                  .prepare(
                    `INSERT INTO geo_policies(
                       region_code, region_type, region_name, continent_code, access_mode,
                       restrictions_json, privileges_json, ui_theme_json, updated_by, updated_at
                     ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                     ON CONFLICT(region_code) DO UPDATE SET
                       access_mode = excluded.access_mode,
                       restrictions_json = excluded.restrictions_json,
                       privileges_json = excluded.privileges_json,
                       ui_theme_json = excluded.ui_theme_json,
                       updated_by = excluded.updated_by,
                       updated_at = excluded.updated_at`
                  )
                  .run(
                    desc.code,
                    desc.type,
                    desc.name,
                    desc.continentCode,
                    nextMode,
                    JSON.stringify(nextRestr),
                    JSON.stringify(existingPriv),
                    JSON.stringify(nextTheme),
                    founderId,
                    nowTs
                  );
                hub.broadcast({ type: "geo:policy-updated", regionCode: desc.code, updatedAt: nowTs });
                store.audit(founderId, "founder.ai_geo_policy_updated", "geo", desc.code, c);
                appliedActions.push(`${desc.name} (${desc.code}) updated → ${nextMode}`);
              }
            }
          }
        } catch {
          // ignore malformed optional action block
        }
      }

      const now = Date.now();
      const userMsgId = `fai_${crypto.randomBytes(6).toString("hex")}`;
      const aiMsgId = `fai_${crypto.randomBytes(6).toString("hex")}`;

      store.withTransaction(() => {
        store.db
          .prepare("INSERT INTO founder_ai_messages(id, founder_id, role, content, model, created_at) VALUES(?, ?, 'founder', ?, 'gemini-helium', ?)")
          .run(userMsgId, founderId, parsed.data.prompt, now);
        store.db
          .prepare("INSERT INTO founder_ai_messages(id, founder_id, role, content, model, created_at) VALUES(?, ?, 'ai', ?, 'gemini-helium', ?)")
          .run(aiMsgId, founderId, replyText, now + 1);
      });

      res.json({
        ok: true,
        reply: replyText,
        appliedActions,
        userMessage: { id: userMsgId, role: "founder", content: parsed.data.prompt, model: "gemini-helium", createdAt: now },
        aiMessage: { id: aiMsgId, role: "ai", content: replyText, model: "gemini-helium", createdAt: now + 1 }
      });
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : "Failed to reach AI service.";
      const rawBody =
        err && typeof err === "object" && "body" in err ? String((err as { body?: unknown }).body || "") : "";
      const combined = `${rawMsg} ${rawBody}`.trim();
      if (/API key not valid|API_KEY_INVALID|invalid api key|PERMISSION_DENIED/i.test(combined)) {
        res.status(503).json({
          error: "ai_not_configured",
          message: "GEMINI_API_KEY is missing or invalid in Settings > Secrets."
        });
        return;
      }
      res.status(502).json({
        error: "ai_upstream_error",
        message: rawBody ? `${rawMsg}: ${rawBody.slice(0, 200)}` : rawMsg
      });
    }
  });
}
