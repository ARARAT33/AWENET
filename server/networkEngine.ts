import crypto from "node:crypto";
import type { Express, RequestHandler } from "express";
import { z } from "zod";
import { sha256Hex } from "./crypto.ts";
import type { AwenetDatabase } from "./db.ts";
import type { RealtimeHub } from "./ws.ts";

export type NodeAccessMode = "public" | "hybrid" | "private";

export interface NodeEntitlements {
  networkSharePercent: number;
  privateReservePercent: number;
  accessMode: NodeAccessMode;
  networkAccessAllowed: boolean;
  selfHostedOnly: boolean;
  autoDns: boolean;
  autoDnsTier: "full" | "proportional" | "disabled";
  edgeCachePercent: number;
  securityShieldPercent: number;
  replicationPercent: number;
  computeQuotaPercent: number;
  /** Sign with AWE-ID is ALWAYS enabled regardless of node sharing or private mode */
  signWithAweId: true;
  summary: string;
}

export interface BackendRouteSpec {
  method: "GET" | "POST" | "PUT" | "DELETE" | "ANY";
  path: string;
  handler: "json" | "kv_get" | "kv_set" | "kv_list" | "kv_delete" | "echo" | "health";
  kvKey?: string;
  responseTemplate?: unknown;
  statusCode?: number;
  requireAuth?: boolean;
}

/**
 * Deterministic entitlement engine enforcing the owner's sharing split:
 * - 100% (public): Full network DNS, cache, security shield, replication & compute quota
 * - 1..99% (hybrid): Proportional network benefits matching share %, remainder reserved for owner's projects
 * - 0% (private): Network access blocked — self-hosted only (no auto DNS, cache, security shield or replication)
 * - signWithAweId is ALWAYS true under every mode and share percentage.
 */
export function computeNodeEntitlements(
  rawPercent: number,
  rawMode?: string | null
): NodeEntitlements {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(rawPercent) ? Math.round(rawPercent) : 100));
  const mode: NodeAccessMode =
    rawMode === "private" || clamped === 0
      ? "private"
      : clamped === 100 && rawMode !== "hybrid"
      ? "public"
      : "hybrid";
  const effectiveShare = mode === "private" ? 0 : clamped;
  const autoDns = effectiveShare > 0;
  const autoDnsTier = effectiveShare === 100 ? "full" : effectiveShare > 0 ? "proportional" : "disabled";

  const summary =
    mode === "private"
      ? "Private self-hosted node: network access blocked; auto DNS, cache & security disabled. Sign with AWE-ID remains active."
      : mode === "public"
      ? "Full public mesh contributor: 100% auto DNS, edge cache, security shield, replication & Sign with AWE-ID."
      : `Hybrid ${effectiveShare}%/${100 - effectiveShare}% split: ${effectiveShare}% network DNS/cache/security & ${100 - effectiveShare}% reserved for private projects. Sign with AWE-ID always active.`;

  return {
    networkSharePercent: effectiveShare,
    privateReservePercent: 100 - effectiveShare,
    accessMode: mode,
    networkAccessAllowed: effectiveShare > 0,
    selfHostedOnly: effectiveShare === 0,
    autoDns,
    autoDnsTier,
    edgeCachePercent: effectiveShare,
    securityShieldPercent: effectiveShare,
    replicationPercent: effectiveShare,
    computeQuotaPercent: effectiveShare,
    signWithAweId: true,
    summary
  };
}

const backendRouteSchema = z.object({
  method: z.enum(["GET", "POST", "PUT", "DELETE", "ANY"]).default("GET"),
  path: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .transform(p => (p.startsWith("/") ? p : `/${p}`)),
  handler: z.enum(["json", "kv_get", "kv_set", "kv_list", "kv_delete", "echo", "health"]).default("json"),
  kvKey: z.string().trim().max(128).optional(),
  responseTemplate: z.unknown().optional(),
  statusCode: z.number().int().min(200).max(599).default(200),
  requireAuth: z.boolean().optional().default(false)
});

function parseGroupRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    ownerId: String(r.owner_id),
    name: String(r.name),
    description: String(r.description || ""),
    parentGroupId: r.parent_group_id ? String(r.parent_group_id) : null,
    visibility: String(r.visibility || "private"),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at)
  };
}

/**
 * Recursively collects a group ID and all nested descendant subgroup IDs (cycle-safe).
 */
export function resolveGroupTreeIds(store: AwenetDatabase, rootGroupId: string): string[] {
  const allGroups = store.db.prepare("SELECT id, parent_group_id FROM node_groups").all() as Array<{
    id: string;
    parent_group_id: string | null;
  }>;
  const childrenMap = new Map<string, string[]>();
  for (const g of allGroups) {
    if (!g.parent_group_id) continue;
    const arr = childrenMap.get(g.parent_group_id) || [];
    arr.push(g.id);
    childrenMap.set(g.parent_group_id, arr);
  }
  const visited = new Set<string>();
  const queue = [rootGroupId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (visited.has(cur)) continue;
    visited.add(cur);
    for (const childId of childrenMap.get(cur) || []) {
      if (!visited.has(childId)) queue.push(childId);
    }
  }
  return Array.from(visited);
}

/**
 * Checks whether setting group.parent_group_id = proposedParentId would introduce a cycle.
 */
export function wouldCreateGroupCycle(store: AwenetDatabase, groupId: string, proposedParentId: string | null): boolean {
  if (!proposedParentId) return false;
  if (proposedParentId === groupId) return true;
  const descendants = new Set(resolveGroupTreeIds(store, groupId));
  return descendants.has(proposedParentId);
}

export function resolveGroupNodes(store: AwenetDatabase, rootGroupId: string) {
  const treeIds = resolveGroupTreeIds(store, rootGroupId);
  if (treeIds.length === 0) {
    return {
      groupIds: [] as string[],
      nodes: [] as Array<Record<string, unknown>>,
      onlineCount: 0,
      totalCount: 0,
      totalCpu: 0,
      totalRamGb: 0,
      totalStorageGb: 0,
      totalBandwidthMbps: 0,
      avgSharePercent: 0,
      entitlements: computeNodeEntitlements(0, "private")
    };
  }
  const ph = treeIds.map(() => "?").join(",");
  const rows = store.db
    .prepare(
      `SELECT DISTINCT n.node_id, n.cluster_name, n.region_bucket, n.status, n.cpu_cores, n.ram_gb,
              n.storage_gb, n.bandwidth_mbps, n.reputation_score, n.tier,
              COALESCE(n.network_share_percent, 100) AS network_share_percent,
              COALESCE(n.access_mode, 'public') AS access_mode
       FROM node_group_members gm
       JOIN nodes n ON n.node_id = gm.node_id
       WHERE gm.group_id IN (${ph}) AND n.removed_at IS NULL`
    )
    .all(...treeIds) as Array<Record<string, unknown>>;

  const totalCount = rows.length;
  const onlineCount = rows.filter(r => r.status === "online").length;
  const totalCpu = rows.reduce((s, r) => s + Number(r.cpu_cores || 0), 0);
  const totalRamGb = rows.reduce((s, r) => s + Number(r.ram_gb || 0), 0);
  const totalStorageGb = rows.reduce((s, r) => s + Number(r.storage_gb || 0), 0);
  const totalBandwidthMbps = rows.reduce((s, r) => s + Number(r.bandwidth_mbps || 0), 0);
  const avgSharePercent =
    totalCount > 0
      ? Math.round(rows.reduce((s, r) => s + computeNodeEntitlements(Number(r.network_share_percent ?? 100), String(r.access_mode || "public")).networkSharePercent, 0) / totalCount)
      : 0;
  const groupMode: NodeAccessMode =
    totalCount === 0 || avgSharePercent === 0 ? "private" : avgSharePercent === 100 ? "public" : "hybrid";

  return {
    groupIds: treeIds,
    nodes: rows.map(r => ({
      nodeId: String(r.node_id),
      clusterName: String(r.cluster_name),
      region: String(r.region_bucket),
      status: String(r.status),
      cpuCores: Number(r.cpu_cores || 0),
      ramGb: Number(r.ram_gb || 0),
      storageGb: Number(r.storage_gb || 0),
      bandwidthMbps: Number(r.bandwidth_mbps || 0),
      reputationScore: Number(r.reputation_score || 0),
      tier: String(r.tier || "standard"),
      entitlements: computeNodeEntitlements(Number(r.network_share_percent ?? 100), String(r.access_mode || "public"))
    })),
    onlineCount,
    totalCount,
    totalCpu,
    totalRamGb,
    totalStorageGb,
    totalBandwidthMbps,
    avgSharePercent,
    entitlements: computeNodeEntitlements(avgSharePercent, groupMode)
  };
}

export function resolveSiteEffectiveBinding(store: AwenetDatabase, domain: string) {
  const row = store.db.prepare("SELECT * FROM site_node_bindings WHERE domain = ?").get(domain) as
    | Record<string, unknown>
    | undefined;
  if (!row) {
    return {
      domain,
      bound: false,
      targetType: "auto" as const,
      targetId: "",
      failoverEnabled: true,
      activeNodeId: "",
      onlineNodes: 0,
      entitlements: computeNodeEntitlements(100, "public")
    };
  }
  const targetType = String(row.target_type) as "node" | "group";
  const targetId = String(row.target_id);
  const failoverEnabled = Boolean(row.failover_enabled);

  if (targetType === "node") {
    const node = store.db
      .prepare(
        "SELECT node_id, cluster_name, status, COALESCE(network_share_percent, 100) AS network_share_percent, COALESCE(access_mode, 'public') AS access_mode FROM nodes WHERE node_id = ? AND removed_at IS NULL"
      )
      .get(targetId) as Record<string, unknown> | undefined;
    if (!node) {
      return {
        domain,
        bound: true,
        targetType,
        targetId,
        failoverEnabled,
        activeNodeId: "",
        onlineNodes: 0,
        entitlements: computeNodeEntitlements(0, "private")
      };
    }
    return {
      domain,
      bound: true,
      targetType,
      targetId,
      targetLabel: String(node.cluster_name),
      failoverEnabled,
      activeNodeId: String(node.node_id),
      onlineNodes: node.status === "online" ? 1 : 0,
      entitlements: computeNodeEntitlements(Number(node.network_share_percent ?? 100), String(node.access_mode || "public"))
    };
  }

  const grp = store.db.prepare("SELECT name FROM node_groups WHERE id = ?").get(targetId) as { name: string } | undefined;
  const agg = resolveGroupNodes(store, targetId);
  const firstOnline = agg.nodes.find(n => n.status === "online");
  return {
    domain,
    bound: true,
    targetType,
    targetId,
    targetLabel: grp?.name || targetId,
    failoverEnabled,
    activeNodeId: firstOnline?.nodeId || agg.nodes[0]?.nodeId || "",
    onlineNodes: agg.onlineCount,
    totalNodes: agg.totalCount,
    entitlements: agg.entitlements
  };
}

const DEVELOPER_TOOLS_CATALOG = [
  { id: "backend-studio", category: "Hosting", title: "Backend Services & KV Studio", description: "Deploy declarative REST APIs, site backends, bot webhooks, cron jobs & persistent KV stores pinned to AWENET nodes or nested groups.", cli: "awenet dev services" },
  { id: "site-bindings", category: "Networking", title: "Site ↔ Node Binding & Entitlements", description: "Pin .awe/.netx sites directly to a node or hierarchical group and preview live DNS/cache/security entitlements.", cli: "awenet dev bindings" },
  { id: "api-explorer", category: "API", title: "Live API Request Runner", description: "Execute authenticated HTTP calls against any AWENET endpoint with latency & status inspection.", cli: "awenet health --json" },
  { id: "crypto-hash", category: "Crypto", title: "SHA-256 / SHA-512 / HMAC Workbench", description: "Compute verifiable cryptographic digests & HMAC signatures directly in the browser.", cli: "awenet pqc self-test" },
  { id: "encoding-lab", category: "Data", title: "Base64 / Hex / URL / JWT Decoder", description: "Decode tokens, inspect payloads safely, and convert encodings instantly offline.", cli: "awenet identity whoami" },
  { id: "json-lab", category: "Data", title: "JSON Formatter / Validator / Minifier", description: "Validate, prettify, minify, and hash JSON manifests & bot rule files.", cli: "awenet dev openapi" },
  { id: "regex-lab", category: "Data", title: "Safe Regex Tester", description: "Test regular expressions with ReDoS-guard protection against sample payloads.", cli: "awenet dev tools" },
  { id: "diff-lab", category: "Data", title: "Config Diff & Integrity Hasher", description: "Compare two payloads line-by-line and verify matching SHA-256 checksums.", cli: "awenet federation info" },
  { id: "sdk-gen", category: "SDK", title: "cURL / Fetch / Python / CLI Snippet Generator", description: "Generate ready-to-run client code for any AWENET API endpoint.", cli: "awenet dev openapi --json" },
  { id: "cron-lab", category: "Automation", title: "Cron & Schedule Expression Helper", description: "Preview cron schedules for backend worker and bot automation jobs.", cli: "awenet dev services" },
  { id: "node-groups", category: "Infrastructure", title: "Hierarchical Node Groups CLI", description: "Join nodes into groups and nest groups inside super-groups recursively.", cli: "awenet nodes groups" },
  { id: "node-sharing", category: "Infrastructure", title: "Node Share Split & Private Mode", description: "Control exact 0–100% network sharing vs private self-hosted reserve while keeping Sign with AWE-ID always active.", cli: "awenet nodes share <nodeId> <percent>" },
  { id: "cicd", category: "CI/CD", title: "GitHub Actions Pipeline Inspector", description: "Inspect multi-platform build workflows across Android, Linux, macOS, and Windows.", cli: "awenet dev workflows" },
  { id: "api-keys", category: "Security", title: "Scoped API Keys & Token Vault", description: "Issue SHA-256 hashed developer keys with granular scope limits.", cli: "awenet dev keys" },
  { id: "bot-studio", category: "Bots", title: "Server-Hosted Bot File Deployer", description: "Deploy declarative bot rule files (.bot.json / .awescript) with auto-failover across mesh nodes.", cli: "awenet chat bot-send <ch> <text>" },
  { id: "pqc-lab", category: "Security", title: "Post-Quantum Crypto Self-Test", description: "Verify ML-KEM-768, ML-DSA-65, SLH-DSA, and hybrid signatures live.", cli: "awenet pqc self-test" },
  { id: "dns-lab", category: "Networking", title: "AWENET DNS Resolver", description: "Resolve sovereign .awe/.netx/.cloudx domains and inspect ownership digests.", cli: "awenet sites resolve <domain>" },
  { id: "admin-fabric", category: "Governance", title: "Admin Network Fabric Monitor", description: "Founder oversight of nested groups, hybrid/private nodes, bindings, and backend services.", cli: "awenet admin fabric" }
];

function computeGroupDepth(allGroups: Array<{ id: string; parent_group_id: string | null }>, groupId: string): number {
  const byId = new Map(allGroups.map(g => [g.id, g.parent_group_id]));
  let depth = 0;
  const seen = new Set<string>();
  let cur: string | null | undefined = byId.get(groupId);
  while (cur && !seen.has(cur) && depth < 32) {
    seen.add(cur);
    depth++;
    cur = byId.get(cur);
  }
  return depth;
}

export function registerNetworkPlatformRoutes(
  app: Express,
  store: AwenetDatabase,
  hub: RealtimeHub,
  requireAuth: RequestHandler,
  requireFounder: RequestHandler
) {
  // =========================================================================
  // 1. Node Sharing Split (0-100%) & Access Mode (public / hybrid / private)
  // =========================================================================
  app.get("/api/nodes/:nodeId/entitlements", requireAuth, (req, res) => {
    const nodeId = String(req.params.nodeId);
    const node = store.db
      .prepare(
        "SELECT node_id, cluster_name, owner_id, status, COALESCE(network_share_percent, 100) AS network_share_percent, COALESCE(access_mode, 'public') AS access_mode FROM nodes WHERE node_id = ? AND removed_at IS NULL"
      )
      .get(nodeId) as Record<string, unknown> | undefined;
    if (!node) {
      res.status(404).json({ error: "node_not_found" });
      return;
    }
    const entitlements = computeNodeEntitlements(Number(node.network_share_percent ?? 100), String(node.access_mode || "public"));
    res.json({ nodeId, clusterName: String(node.cluster_name), status: String(node.status), entitlements });
  });

  app.patch("/api/nodes/:nodeId/sharing", requireAuth, (req, res) => {
    const nodeId = String(req.params.nodeId);
    const node = store.db
      .prepare("SELECT node_id, owner_id, cluster_name FROM nodes WHERE node_id = ? AND removed_at IS NULL")
      .get(nodeId) as { node_id: string; owner_id: string; cluster_name: string } | undefined;
    if (!node) {
      res.status(404).json({ error: "node_not_found" });
      return;
    }
    if (node.owner_id !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden", message: "Only the node owner or Founder can change sharing settings." });
      return;
    }
    const parsed = z
      .object({
        networkSharePercent: z.number().min(0).max(100),
        accessMode: z.enum(["public", "hybrid", "private"]).optional()
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", message: "networkSharePercent must be between 0 and 100." });
      return;
    }
    const ent = computeNodeEntitlements(parsed.data.networkSharePercent, parsed.data.accessMode);
    store.db
      .prepare("UPDATE nodes SET network_share_percent = ?, access_mode = ? WHERE node_id = ?")
      .run(ent.networkSharePercent, ent.accessMode, nodeId);

    store.audit(req.authUser!.aweId, "node.sharing_updated", "node", nodeId, {
      networkSharePercent: ent.networkSharePercent,
      accessMode: ent.accessMode,
      signWithAweId: true
    });
    hub.broadcast("nodes:changed", { nodeId, accessMode: ent.accessMode, networkSharePercent: ent.networkSharePercent });
    res.json({ ok: true, nodeId, entitlements: ent });
  });

  // =========================================================================
  // 2. Hierarchical Node Groups (groups inside groups inside super-groups!)
  // =========================================================================
  app.get("/api/nodes/groups", requireAuth, (_req, res) => {
    const rawGroups = store.db.prepare("SELECT * FROM node_groups ORDER BY created_at DESC").all() as Array<Record<string, unknown>>;
    const links = rawGroups.map(g => ({ id: String(g.id), parent_group_id: g.parent_group_id ? String(g.parent_group_id) : null }));
    const groups = rawGroups.map(g => {
      const parsed = parseGroupRow(g);
      const directRows = store.db
        .prepare("SELECT node_id FROM node_group_members WHERE group_id = ?")
        .all(parsed.id) as Array<{ node_id: string }>;
      const childIds = links.filter(l => l.parent_group_id === parsed.id).map(l => l.id);
      const agg = resolveGroupNodes(store, parsed.id);
      return {
        ...parsed,
        depth: computeGroupDepth(links, parsed.id),
        directNodeIds: directRows.map(d => d.node_id),
        childGroupIds: childIds,
        recursiveGroupCount: agg.groupIds.length,
        totalNodes: agg.totalCount,
        onlineNodes: agg.onlineCount,
        totalCpu: agg.totalCpu,
        totalRamGb: agg.totalRamGb,
        totalStorageGb: agg.totalStorageGb,
        totalBandwidthMbps: agg.totalBandwidthMbps,
        avgSharePercent: agg.avgSharePercent,
        entitlements: agg.entitlements,
        nodes: agg.nodes
      };
    });
    res.json({ groups });
  });

  app.post("/api/nodes/groups", requireAuth, (req, res) => {
    const parsed = z
      .object({
        name: z.string().trim().min(2).max(80),
        description: z.string().trim().max(300).optional().default(""),
        parentGroupId: z.string().trim().max(80).nullable().optional().default(null),
        visibility: z.enum(["private", "public"]).optional().default("private"),
        nodeIds: z.array(z.string().trim().min(2).max(80)).max(50).optional().default([])
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", message: "Group name must be 2–80 characters." });
      return;
    }
    if (parsed.data.parentGroupId) {
      const parent = store.db.prepare("SELECT id FROM node_groups WHERE id = ?").get(parsed.data.parentGroupId);
      if (!parent) {
        res.status(404).json({ error: "parent_group_not_found" });
        return;
      }
    }
    const id = `ngrp_${crypto.randomBytes(6).toString("hex")}`;
    const now = Date.now();
    store.db
      .prepare(
        `INSERT INTO node_groups(id, owner_id, name, description, parent_group_id, visibility, created_at, updated_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, req.authUser!.aweId, parsed.data.name, parsed.data.description, parsed.data.parentGroupId, parsed.data.visibility, now, now);

    const ins = store.db.prepare("INSERT OR IGNORE INTO node_group_members(group_id, node_id, added_at) VALUES(?, ?, ?)");
    for (const nodeId of parsed.data.nodeIds) {
      if (store.db.prepare("SELECT node_id FROM nodes WHERE node_id = ? AND removed_at IS NULL").get(nodeId)) {
        ins.run(id, nodeId, now);
      }
    }
    hub.broadcast("nodes:changed", { groupId: id });
    res.status(201).json({ ok: true, id, agg: resolveGroupNodes(store, id) });
  });

  app.patch("/api/nodes/groups/:id", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const cur = store.db.prepare("SELECT * FROM node_groups WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!cur) {
      res.status(404).json({ error: "group_not_found" });
      return;
    }
    if (String(cur.owner_id) !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const parsed = z
      .object({
        name: z.string().trim().min(2).max(80).optional(),
        description: z.string().trim().max(300).optional(),
        parentGroupId: z.string().trim().max(80).nullable().optional(),
        visibility: z.enum(["private", "public"]).optional()
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const nextParent = parsed.data.parentGroupId !== undefined ? parsed.data.parentGroupId : (cur.parent_group_id ? String(cur.parent_group_id) : null);
    if (nextParent && !store.db.prepare("SELECT id FROM node_groups WHERE id = ?").get(nextParent)) {
      res.status(404).json({ error: "parent_group_not_found" });
      return;
    }
    if (wouldCreateGroupCycle(store, id, nextParent)) {
      res.status(409).json({ error: "group_cycle_detected", message: "Cannot nest a group inside itself or one of its subgroups." });
      return;
    }
    store.db
      .prepare("UPDATE node_groups SET name = ?, description = ?, parent_group_id = ?, visibility = ?, updated_at = ? WHERE id = ?")
      .run(
        parsed.data.name ?? String(cur.name),
        parsed.data.description ?? String(cur.description || ""),
        nextParent,
        parsed.data.visibility ?? String(cur.visibility || "private"),
        Date.now(),
        id
      );
    hub.broadcast("nodes:changed", { groupId: id });
    res.json({ ok: true, id, agg: resolveGroupNodes(store, id) });
  });

  app.post("/api/nodes/groups/:id/members", requireAuth, (req, res) => {
    const groupId = String(req.params.id);
    const cur = store.db.prepare("SELECT owner_id FROM node_groups WHERE id = ?").get(groupId) as { owner_id: string } | undefined;
    if (!cur) {
      res.status(404).json({ error: "group_not_found" });
      return;
    }
    if (cur.owner_id !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const parsed = z.object({ nodeId: z.string().trim().min(2).max(80) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    if (!store.db.prepare("SELECT node_id FROM nodes WHERE node_id = ? AND removed_at IS NULL").get(parsed.data.nodeId)) {
      res.status(404).json({ error: "node_not_found" });
      return;
    }
    store.db
      .prepare("INSERT OR IGNORE INTO node_group_members(group_id, node_id, added_at) VALUES(?, ?, ?)")
      .run(groupId, parsed.data.nodeId, Date.now());
    hub.broadcast("nodes:changed", { groupId });
    res.json({ ok: true, agg: resolveGroupNodes(store, groupId) });
  });

  app.delete("/api/nodes/groups/:id/members/:nodeId", requireAuth, (req, res) => {
    const groupId = String(req.params.id);
    const cur = store.db.prepare("SELECT owner_id FROM node_groups WHERE id = ?").get(groupId) as { owner_id: string } | undefined;
    if (!cur || (cur.owner_id !== req.authUser!.aweId && req.authUser!.role !== "founder")) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    store.db
      .prepare("DELETE FROM node_group_members WHERE group_id = ? AND node_id = ?")
      .run(groupId, String(req.params.nodeId));
    hub.broadcast("nodes:changed", { groupId });
    res.json({ ok: true });
  });

  app.delete("/api/nodes/groups/:id", requireAuth, (req, res) => {
    const groupId = String(req.params.id);
    const cur = store.db.prepare("SELECT owner_id FROM node_groups WHERE id = ?").get(groupId) as { owner_id: string } | undefined;
    if (!cur) {
      res.status(404).json({ error: "group_not_found" });
      return;
    }
    if (cur.owner_id !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    store.db.prepare("DELETE FROM node_groups WHERE id = ?").run(groupId);
    store.db.prepare("DELETE FROM site_node_bindings WHERE target_type = 'group' AND target_id = ?").run(groupId);
    hub.broadcast("nodes:changed", { groupId, deleted: true });
    res.json({ ok: true });
  });

  // =========================================================================
  // 3. Site ↔ Node / Group Binding & Effective Entitlements
  // =========================================================================
  app.get("/api/sites/bindings", requireAuth, (req, res) => {
    const rows =
      req.authUser!.role === "founder"
        ? (store.db.prepare("SELECT * FROM site_node_bindings ORDER BY updated_at DESC").all() as Array<Record<string, unknown>>)
        : (store.db
            .prepare("SELECT * FROM site_node_bindings WHERE bound_by = ? ORDER BY updated_at DESC")
            .all(req.authUser!.aweId) as Array<Record<string, unknown>>);
    res.json({
      bindings: rows.map(r => resolveSiteEffectiveBinding(store, String(r.domain)))
    });
  });

  app.get("/api/sites/:domain/entitlements", requireAuth, (req, res) => {
    const domain = String(req.params.domain).trim().toLowerCase();
    res.json(resolveSiteEffectiveBinding(store, domain));
  });

  app.put("/api/sites/:domain/binding", requireAuth, (req, res) => {
    const domain = String(req.params.domain).trim().toLowerCase();
    const site = store.db.prepare("SELECT domain, owner_id FROM sites WHERE domain = ?").get(domain) as
      | { domain: string; owner_id: string }
      | undefined;
    if (!site) {
      res.status(404).json({ error: "site_not_found", message: `Site "${domain}" not found.` });
      return;
    }
    if (site.owner_id !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden", message: "Only the site owner can bind this site to a node or group." });
      return;
    }
    const parsed = z
      .object({
        targetType: z.enum(["node", "group"]),
        targetId: z.string().trim().min(2).max(80),
        failoverEnabled: z.boolean().optional().default(true)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    if (parsed.data.targetType === "node") {
      const exists = store.db.prepare("SELECT node_id FROM nodes WHERE node_id = ? AND removed_at IS NULL").get(parsed.data.targetId);
      if (!exists) {
        res.status(404).json({ error: "node_not_found" });
        return;
      }
    } else {
      const exists = store.db.prepare("SELECT id FROM node_groups WHERE id = ?").get(parsed.data.targetId);
      if (!exists) {
        res.status(404).json({ error: "group_not_found" });
        return;
      }
    }
    const now = Date.now();
    store.db
      .prepare(
        `INSERT INTO site_node_bindings(domain, target_type, target_id, failover_enabled, bound_by, created_at, updated_at)
         VALUES(?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(domain) DO UPDATE SET
           target_type = excluded.target_type,
           target_id = excluded.target_id,
           failover_enabled = excluded.failover_enabled,
           updated_at = excluded.updated_at`
      )
      .run(domain, parsed.data.targetType, parsed.data.targetId, parsed.data.failoverEnabled ? 1 : 0, req.authUser!.aweId, now, now);

    const effective = resolveSiteEffectiveBinding(store, domain);
    store.audit(req.authUser!.aweId, "site.node_bound", "site", domain, {
      targetType: parsed.data.targetType,
      targetId: parsed.data.targetId,
      accessMode: effective.entitlements.accessMode,
      sharePercent: effective.entitlements.networkSharePercent
    });
    hub.broadcast("site:published", { domain });
    res.json({ ok: true, binding: effective });
  });

  app.delete("/api/sites/:domain/binding", requireAuth, (req, res) => {
    const domain = String(req.params.domain).trim().toLowerCase();
    const site = store.db.prepare("SELECT owner_id FROM sites WHERE domain = ?").get(domain) as { owner_id: string } | undefined;
    if (!site || (site.owner_id !== req.authUser!.aweId && req.authUser!.role !== "founder")) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    store.db.prepare("DELETE FROM site_node_bindings WHERE domain = ?").run(domain);
    res.json({ ok: true, binding: resolveSiteEffectiveBinding(store, domain) });
  });

  // =========================================================================
  // 4. Declarative Backend Services, Persistent KV Store & Live HTTP Dispatch
  // =========================================================================
  const formatServiceRow = (s: Record<string, unknown>) => {
    let routes: BackendRouteSpec[] = [];
    try {
      const parsed = JSON.parse(String(s.routes_json || "[]"));
      if (Array.isArray(parsed)) routes = parsed as BackendRouteSpec[];
    } catch {
      routes = [];
    }
    const targetType = String(s.target_type || "auto");
    const targetId = String(s.target_id || "");
    let hostingNode = "auto-mesh-pool";
    let entitlements = computeNodeEntitlements(100, "public");
    if (targetType === "node" && targetId) {
      const node = store.db
        .prepare("SELECT cluster_name, COALESCE(network_share_percent, 100) AS network_share_percent, COALESCE(access_mode, 'public') AS access_mode FROM nodes WHERE node_id = ? AND removed_at IS NULL")
        .get(targetId) as Record<string, unknown> | undefined;
      if (node) {
        hostingNode = String(node.cluster_name);
        entitlements = computeNodeEntitlements(Number(node.network_share_percent ?? 100), String(node.access_mode || "public"));
      }
    } else if (targetType === "group" && targetId) {
      const grp = store.db.prepare("SELECT name FROM node_groups WHERE id = ?").get(targetId) as { name: string } | undefined;
      const agg = resolveGroupNodes(store, targetId);
      hostingNode = grp ? `Group: ${grp.name} (${agg.onlineCount}/${agg.totalCount} online)` : targetId;
      entitlements = agg.entitlements;
    }
    const kvCount = Number(
      (store.db.prepare("SELECT COUNT(*) AS c FROM service_kv WHERE service_id = ?").get(String(s.id)) as { c: number }).c
    );
    return {
      id: String(s.id),
      ownerId: String(s.owner_id),
      name: String(s.name),
      slug: String(s.slug),
      serviceType: String(s.service_type),
      description: String(s.description || ""),
      routes,
      targetType,
      targetId,
      hostingNode,
      entitlements,
      endpointBase: `/api/backend/${String(s.slug)}`,
      status: String(s.status),
      kvCount,
      runsCount: Number(s.runs_count || 0),
      lastInvokedAt: s.last_invoked_at ? Number(s.last_invoked_at) : null,
      createdAt: Number(s.created_at),
      updatedAt: Number(s.updated_at)
    };
  };

  const executeServiceRoute = (
    svcRow: Record<string, unknown>,
    method: string,
    reqPath: string,
    inputBody: Record<string, unknown>,
    query: Record<string, unknown>
  ) => {
    const startMs = Date.now();
    const svcId = String(svcRow.id);
    const slug = String(svcRow.slug);
    let routes: BackendRouteSpec[] = [];
    try {
      const arr = JSON.parse(String(svcRow.routes_json || "[]"));
      if (Array.isArray(arr)) routes = arr as BackendRouteSpec[];
    } catch {
      routes = [];
    }
    const cleanPath = reqPath.startsWith("/") ? reqPath : `/${reqPath}`;
    const route =
      routes.find(r => (r.method === "ANY" || r.method === method.toUpperCase()) && r.path === cleanPath) ||
      routes.find(r => r.path === "/" || r.path === "*");

    if (!route) {
      return {
        statusCode: 404,
        latencyMs: Math.max(1, Date.now() - startMs),
        payload: { error: "route_not_found", slug, path: cleanPath, method }
      };
    }

    const kvKey = String(inputBody.key || query.key || route.kvKey || "default").slice(0, 128);
    let payload: unknown;
    let statusCode = route.statusCode || 200;

    if (route.handler === "health") {
      payload = { ok: true, service: slug, status: String(svcRow.status), timestamp: Date.now() };
    } else if (route.handler === "echo") {
      payload = { ok: true, slug, method, path: cleanPath, query, body: inputBody, timestamp: Date.now() };
    } else if (route.handler === "kv_list") {
      const rows = store.db
        .prepare("SELECT kv_key, kv_value, updated_at FROM service_kv WHERE service_id = ? ORDER BY updated_at DESC LIMIT 100")
        .all(svcId) as Array<{ kv_key: string; kv_value: string; updated_at: number }>;
      payload = { ok: true, items: rows.map(r => ({ key: r.kv_key, value: r.kv_value, updatedAt: r.updated_at })) };
    } else if (route.handler === "kv_get") {
      const row = store.db
        .prepare("SELECT kv_value, updated_at FROM service_kv WHERE service_id = ? AND kv_key = ?")
        .get(svcId, kvKey) as { kv_value: string; updated_at: number } | undefined;
      if (!row) {
        statusCode = 404;
        payload = { ok: false, key: kvKey, value: null };
      } else {
        payload = { ok: true, key: kvKey, value: row.kv_value, updatedAt: row.updated_at };
      }
    } else if (route.handler === "kv_set") {
      const rawVal = inputBody.value !== undefined ? (typeof inputBody.value === "string" ? inputBody.value : JSON.stringify(inputBody.value)) : "";
      if (rawVal.length > 65536) {
        statusCode = 400;
        payload = { error: "value_too_large" };
      } else {
        const now = Date.now();
        store.db
          .prepare(
            `INSERT INTO service_kv(service_id, kv_key, kv_value, updated_at) VALUES(?, ?, ?, ?)
             ON CONFLICT(service_id, kv_key) DO UPDATE SET kv_value = excluded.kv_value, updated_at = excluded.updated_at`
          )
          .run(svcId, kvKey, rawVal, now);
        payload = { ok: true, key: kvKey, value: rawVal, updatedAt: now };
      }
    } else if (route.handler === "kv_delete") {
      store.db.prepare("DELETE FROM service_kv WHERE service_id = ? AND kv_key = ?").run(svcId, kvKey);
      payload = { ok: true, deletedKey: kvKey };
    } else {
      payload = route.responseTemplate ?? { ok: true, service: slug, message: "Declarative AWENET backend response" };
    }

    const latencyMs = Math.max(1, Date.now() - startMs);
    const now = Date.now();
    const formatted = formatServiceRow(svcRow);
    store.db
      .prepare("UPDATE backend_services SET runs_count = runs_count + 1, last_invoked_at = ? WHERE id = ?")
      .run(now, svcId);
    store.db
      .prepare(
        `INSERT INTO backend_service_logs(id, service_id, route_path, method, node_id, status_code, latency_ms, summary, created_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        `slog_${crypto.randomBytes(6).toString("hex")}`,
        svcId,
        cleanPath,
        method.toUpperCase(),
        formatted.hostingNode.slice(0, 60),
        statusCode,
        latencyMs,
        `${route.handler} (${statusCode})`,
        now
      );

    return {
      statusCode,
      latencyMs,
      hostingNode: formatted.hostingNode,
      entitlements: formatted.entitlements,
      payload,
      digest: sha256Hex(JSON.stringify(payload)).slice(0, 16)
    };
  };

  app.get("/api/dev/tools", requireAuth, (_req, res) => {
    res.json({
      count: DEVELOPER_TOOLS_CATALOG.length,
      tools: DEVELOPER_TOOLS_CATALOG
    });
  });

  app.get("/api/dev/services", requireAuth, (req, res) => {
    const rows =
      req.authUser!.role === "founder"
        ? (store.db.prepare("SELECT * FROM backend_services ORDER BY updated_at DESC").all() as Array<Record<string, unknown>>)
        : (store.db
            .prepare("SELECT * FROM backend_services WHERE owner_id = ? ORDER BY updated_at DESC")
            .all(req.authUser!.aweId) as Array<Record<string, unknown>>);
    res.json({ services: rows.map(formatServiceRow) });
  });

  app.post("/api/dev/services", requireAuth, (req, res) => {
    const parsed = z
      .object({
        name: z.string().trim().min(2).max(80),
        slug: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,62}$/),
        serviceType: z.enum(["api", "site_backend", "bot_backend", "worker", "webhook", "cron"]).default("api"),
        description: z.string().trim().max(300).optional().default(""),
        targetType: z.enum(["auto", "node", "group"]).optional().default("auto"),
        targetId: z.string().trim().max(80).optional().default(""),
        routes: z.array(backendRouteSchema).min(1).max(30).optional().default([
          { method: "GET", path: "/health", handler: "health", statusCode: 200, requireAuth: false },
          { method: "GET", path: "/kv", handler: "kv_list", statusCode: 200, requireAuth: false },
          { method: "POST", path: "/kv", handler: "kv_set", statusCode: 200, requireAuth: false }
        ])
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", message: "Provide a valid name, lowercase slug (2-63 chars), and routes." });
      return;
    }
    const id = `svc_${crypto.randomBytes(6).toString("hex")}`;
    const now = Date.now();
    try {
      store.db
        .prepare(
          `INSERT INTO backend_services(id, owner_id, name, slug, service_type, description, routes_json, target_type, target_id, status, runs_count, created_at, updated_at)
           VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', 0, ?, ?)`
        )
        .run(
          id,
          req.authUser!.aweId,
          parsed.data.name,
          parsed.data.slug,
          parsed.data.serviceType,
          parsed.data.description,
          JSON.stringify(parsed.data.routes),
          parsed.data.targetType,
          parsed.data.targetId,
          now,
          now
        );
    } catch {
      res.status(409).json({ error: "duplicate_slug", message: `Backend service slug "${parsed.data.slug}" is already taken.` });
      return;
    }
    const row = store.db.prepare("SELECT * FROM backend_services WHERE id = ?").get(id) as Record<string, unknown>;
    res.status(201).json({ ok: true, service: formatServiceRow(row) });
  });

  app.patch("/api/dev/services/:id", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const cur = store.db.prepare("SELECT * FROM backend_services WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!cur) {
      res.status(404).json({ error: "service_not_found" });
      return;
    }
    if (String(cur.owner_id) !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const parsed = z
      .object({
        name: z.string().trim().min(2).max(80).optional(),
        description: z.string().trim().max(300).optional(),
        targetType: z.enum(["auto", "node", "group"]).optional(),
        targetId: z.string().trim().max(80).optional(),
        routes: z.array(backendRouteSchema).min(1).max(30).optional(),
        status: z.enum(["running", "paused", "stopped"]).optional()
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    store.db
      .prepare(
        `UPDATE backend_services SET name = ?, description = ?, target_type = ?, target_id = ?, routes_json = ?, status = ?, updated_at = ? WHERE id = ?`
      )
      .run(
        parsed.data.name ?? String(cur.name),
        parsed.data.description ?? String(cur.description || ""),
        parsed.data.targetType ?? String(cur.target_type || "auto"),
        parsed.data.targetId ?? String(cur.target_id || ""),
        parsed.data.routes ? JSON.stringify(parsed.data.routes) : String(cur.routes_json || "[]"),
        parsed.data.status ?? String(cur.status || "running"),
        Date.now(),
        id
      );
    const updated = store.db.prepare("SELECT * FROM backend_services WHERE id = ?").get(id) as Record<string, unknown>;
    res.json({ ok: true, service: formatServiceRow(updated) });
  });

  app.post("/api/dev/services/:id/action", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const cur = store.db.prepare("SELECT * FROM backend_services WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!cur || (String(cur.owner_id) !== req.authUser!.aweId && req.authUser!.role !== "founder")) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const parsed = z.object({ action: z.enum(["start", "pause", "stop", "restart"]) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const nextStatus = parsed.data.action === "stop" ? "stopped" : parsed.data.action === "pause" ? "paused" : "running";
    store.db.prepare("UPDATE backend_services SET status = ?, updated_at = ? WHERE id = ?").run(nextStatus, Date.now(), id);
    const updated = store.db.prepare("SELECT * FROM backend_services WHERE id = ?").get(id) as Record<string, unknown>;
    res.json({ ok: true, service: formatServiceRow(updated) });
  });

  app.delete("/api/dev/services/:id", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const info = store.db
      .prepare("DELETE FROM backend_services WHERE id = ? AND (owner_id = ? OR ? = 'founder')")
      .run(id, req.authUser!.aweId, req.authUser!.role);
    if (!info.changes) {
      res.status(404).json({ error: "service_not_found" });
      return;
    }
    res.json({ ok: true });
  });

  app.get("/api/dev/services/:id/kv", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const svc = store.db.prepare("SELECT owner_id FROM backend_services WHERE id = ?").get(id) as { owner_id: string } | undefined;
    if (!svc || (svc.owner_id !== req.authUser!.aweId && req.authUser!.role !== "founder")) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const rows = store.db
      .prepare("SELECT kv_key, kv_value, updated_at FROM service_kv WHERE service_id = ? ORDER BY updated_at DESC LIMIT 100")
      .all(id) as Array<{ kv_key: string; kv_value: string; updated_at: number }>;
    res.json({ items: rows.map(r => ({ key: r.kv_key, value: r.kv_value, updatedAt: r.updated_at })) });
  });

  app.put("/api/dev/services/:id/kv", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const svc = store.db.prepare("SELECT owner_id FROM backend_services WHERE id = ?").get(id) as { owner_id: string } | undefined;
    if (!svc || (svc.owner_id !== req.authUser!.aweId && req.authUser!.role !== "founder")) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const parsed = z.object({ key: z.string().trim().min(1).max(128), value: z.string().max(65536) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    store.db
      .prepare(
        `INSERT INTO service_kv(service_id, kv_key, kv_value, updated_at) VALUES(?, ?, ?, ?)
         ON CONFLICT(service_id, kv_key) DO UPDATE SET kv_value = excluded.kv_value, updated_at = excluded.updated_at`
      )
      .run(id, parsed.data.key, parsed.data.value, Date.now());
    res.json({ ok: true });
  });

  app.delete("/api/dev/services/:id/kv/:key", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const svc = store.db.prepare("SELECT owner_id FROM backend_services WHERE id = ?").get(id) as { owner_id: string } | undefined;
    if (!svc || (svc.owner_id !== req.authUser!.aweId && req.authUser!.role !== "founder")) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    store.db.prepare("DELETE FROM service_kv WHERE service_id = ? AND kv_key = ?").run(id, String(req.params.key));
    res.json({ ok: true });
  });

  app.get("/api/dev/services/:id/logs", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const svc = store.db.prepare("SELECT owner_id FROM backend_services WHERE id = ?").get(id) as { owner_id: string } | undefined;
    if (!svc || (svc.owner_id !== req.authUser!.aweId && req.authUser!.role !== "founder")) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const rows = store.db
      .prepare("SELECT * FROM backend_service_logs WHERE service_id = ? ORDER BY created_at DESC LIMIT 80")
      .all(id) as Array<Record<string, unknown>>;
    res.json({
      logs: rows.map(r => ({
        id: String(r.id),
        routePath: String(r.route_path),
        method: String(r.method),
        nodeId: String(r.node_id),
        statusCode: Number(r.status_code),
        latencyMs: Number(r.latency_ms),
        summary: String(r.summary),
        createdAt: Number(r.created_at)
      }))
    });
  });

  app.post("/api/dev/services/:id/invoke", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const svc = store.db.prepare("SELECT * FROM backend_services WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!svc || (String(svc.owner_id) !== req.authUser!.aweId && req.authUser!.role !== "founder")) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    if (String(svc.status) !== "running") {
      res.status(503).json({ error: "service_not_running", status: String(svc.status) });
      return;
    }
    const parsed = z
      .object({
        method: z.enum(["GET", "POST", "PUT", "DELETE"]).default("GET"),
        path: z.string().trim().min(1).max(120).default("/health"),
        body: z.record(z.string(), z.unknown()).optional().default({}),
        query: z.record(z.string(), z.unknown()).optional().default({})
      })
      .safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const result = executeServiceRoute(svc, parsed.data.method, parsed.data.path, parsed.data.body, parsed.data.query);
    res.status(result.statusCode).json(result);
  });

  // Public live backend endpoint: /api/backend/:slug/*path
  app.all("/api/backend/:slug{/*splat}", (req, res) => {
    const slug = String(req.params.slug).toLowerCase();
    const svc = store.db.prepare("SELECT * FROM backend_services WHERE slug = ?").get(slug) as Record<string, unknown> | undefined;
    if (!svc) {
      res.status(404).json({ error: "service_not_found", slug });
      return;
    }
    if (String(svc.status) !== "running") {
      res.status(503).json({ error: "service_not_running", status: String(svc.status) });
      return;
    }
    const rawSplat = (req.params as Record<string, unknown>).splat;
    const subPath = Array.isArray(rawSplat) ? `/${rawSplat.join("/")}` : rawSplat ? `/${String(rawSplat)}` : "/";
    const result = executeServiceRoute(
      svc,
      req.method,
      subPath,
      (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>,
      req.query as Record<string, unknown>
    );
    res.setHeader("X-AWENET-SERVICE-DIGEST", result.digest || "");
    res.setHeader("X-AWENET-SIGN-AWEID", "always-enabled");
    res.status(result.statusCode).json(result.payload);
  });

  // =========================================================================
  // 5. Admin Network Fabric Governance (Founder Only)
  // =========================================================================
  app.get("/api/admin/network-fabric", requireAuth, requireFounder, (_req, res) => {
    const nodes = store.db
      .prepare(
        "SELECT node_id, owner_id, cluster_name, region_bucket, status, cpu_cores, ram_gb, storage_gb, bandwidth_mbps, COALESCE(network_share_percent, 100) AS network_share_percent, COALESCE(access_mode, 'public') AS access_mode FROM nodes WHERE removed_at IS NULL ORDER BY created_at DESC"
      )
      .all() as Array<Record<string, unknown>>;
    const formattedNodes = nodes.map(n => ({
      nodeId: String(n.node_id),
      ownerId: String(n.owner_id),
      clusterName: String(n.cluster_name),
      region: String(n.region_bucket),
      status: String(n.status),
      cpuCores: Number(n.cpu_cores || 0),
      ramGb: Number(n.ram_gb || 0),
      storageGb: Number(n.storage_gb || 0),
      bandwidthMbps: Number(n.bandwidth_mbps || 0),
      entitlements: computeNodeEntitlements(Number(n.network_share_percent ?? 100), String(n.access_mode || "public"))
    }));

    const groupsRaw = store.db.prepare("SELECT * FROM node_groups ORDER BY created_at DESC").all() as Array<Record<string, unknown>>;
    const links = groupsRaw.map(g => ({ id: String(g.id), parent_group_id: g.parent_group_id ? String(g.parent_group_id) : null }));
    const groups = groupsRaw.map(g => {
      const p = parseGroupRow(g);
      const agg = resolveGroupNodes(store, p.id);
      return {
        ...p,
        depth: computeGroupDepth(links, p.id),
        totalNodes: agg.totalCount,
        onlineNodes: agg.onlineCount,
        avgSharePercent: agg.avgSharePercent,
        entitlements: agg.entitlements
      };
    });

    const bindings = (store.db.prepare("SELECT domain FROM site_node_bindings ORDER BY updated_at DESC").all() as Array<{ domain: string }>).map(b =>
      resolveSiteEffectiveBinding(store, b.domain)
    );
    const services = (store.db.prepare("SELECT * FROM backend_services ORDER BY updated_at DESC").all() as Array<Record<string, unknown>>).map(formatServiceRow);

    res.json({
      summary: {
        totalNodes: formattedNodes.length,
        publicNodes: formattedNodes.filter(n => n.entitlements.accessMode === "public").length,
        hybridNodes: formattedNodes.filter(n => n.entitlements.accessMode === "hybrid").length,
        privateNodes: formattedNodes.filter(n => n.entitlements.accessMode === "private").length,
        totalGroups: groups.length,
        maxGroupDepth: groups.reduce((m, g) => Math.max(m, g.depth), 0),
        totalBindings: bindings.length,
        totalBackendServices: services.length,
        runningBackendServices: services.filter(s => s.status === "running").length,
        signWithAweIdInvariant: "always_enabled_100_percent"
      },
      nodes: formattedNodes,
      groups,
      bindings,
      services
    });
  });

  app.post("/api/admin/services/:id/moderate", requireAuth, requireFounder, (req, res) => {
    const id = String(req.params.id);
    const parsed = z.object({ status: z.enum(["running", "paused", "stopped"]) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const info = store.db
      .prepare("UPDATE backend_services SET status = ?, updated_at = ? WHERE id = ?")
      .run(parsed.data.status, Date.now(), id);
    if (!info.changes) {
      res.status(404).json({ error: "service_not_found" });
      return;
    }
    store.audit(req.authUser!.aweId, "admin.service_moderated", "backend_service", id, { status: parsed.data.status });
    res.json({ ok: true, id, status: parsed.data.status });
  });
}
