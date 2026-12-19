import crypto from "node:crypto";
import net from "node:net";
import dns from "node:dns/promises";
import type { Express, RequestHandler, Request, Response } from "express";
import { z } from "zod";
import { GoogleGenAI } from "@google/genai";
import {
  DEFAULT_APPEARANCE_CONFIG,
  DEFAULT_PROTOCOL_CONFIG,
  type AwenetDatabase
} from "./db.ts";
import {
  ensureUserAccount,
  getAccountBalanceMinor,
  LedgerError,
  MINOR_PER_ONECOIN,
  postJournalEntry
} from "./ledger.ts";
import { hashPassword, sha256Hex, verifyPassword } from "./crypto.ts";
import type { RealtimeHub } from "./ws.ts";

const VALID_STAFF_PERMS = [
  "manage_bounties",
  "manage_nodes",
  "manage_rules",
  "manage_market",
  "view_economy"
] as const;

export type StaffPerm = (typeof VALID_STAFF_PERMS)[number];

function isPrivateIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) {
    const parts = ip.split(".").map(Number);
    if (parts.length !== 4) return true;
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (version === 6) {
    const low = ip.toLowerCase();
    if (low === "::1" || low === "::" || low.startsWith("fc") || low.startsWith("fd") || low.startsWith("fe80")) {
      return true;
    }
    if (low.startsWith("::ffff:")) {
      return isPrivateIp(low.slice(7));
    }
    return false;
  }
  return true;
}

export function registerExtras(
  app: Express,
  store: AwenetDatabase,
  hub: RealtimeHub,
  requireAuth: RequestHandler,
  requireFounder: RequestHandler
) {
  const getProtocolConfig = () => store.getConfig("protocol", DEFAULT_PROTOCOL_CONFIG);
  const getAppearanceConfig = () => store.getConfig("appearance", DEFAULT_APPEARANCE_CONFIG);

  const hasStaffPerm = (aweId: string, role: string, perm: StaffPerm): boolean => {
    if (role === "founder") return true;
    const row = store.db
      .prepare("SELECT permissions_json FROM staff_roles WHERE awe_id = ?")
      .get(aweId) as { permissions_json: string } | undefined;
    if (!row) return false;
    try {
      const perms = JSON.parse(row.permissions_json) as string[];
      return Array.isArray(perms) && perms.includes(perm);
    } catch {
      return false;
    }
  };

  const requireFounderOrPerm = (perm: StaffPerm): RequestHandler => {
    return (req: Request, res: Response, next) => {
      if (!req.authUser) {
        res.status(401).json({ error: "unauthorized" });
        return;
      }
      if (!hasStaffPerm(req.authUser.aweId, req.authUser.role, perm)) {
        res.status(403).json({ error: "forbidden", message: `Requires Founder or '${perm}' staff permission.` });
        return;
      }
      next();
    };
  };

  // =========================================================================
  // 1. Optional Passcode & Passkey (WebAuthn) Factors + .netskl tracking
  // =========================================================================
  app.get("/api/auth/factors", requireAuth, (req, res) => {
    const id = req.authUser!.aweId;
    const row = store.db
      .prepare("SELECT passcode_hash, netskl_issued_at FROM identities WHERE awe_id = ?")
      .get(id) as { passcode_hash: string | null; netskl_issued_at: number | null } | undefined;
    const passkeys = store.db
      .prepare("SELECT id, credential_id, label, created_at FROM passkeys WHERE awe_id = ? ORDER BY created_at DESC")
      .all(id) as Array<{ id: string; credential_id: string; label: string; created_at: number }>;
    const staff = store.db
      .prepare("SELECT title, permissions_json FROM staff_roles WHERE awe_id = ?")
      .get(id) as { title: string; permissions_json: string } | undefined;

    res.json({
      hasPasscode: Boolean(row?.passcode_hash),
      netsklIssuedAt: row?.netskl_issued_at ?? null,
      passkeys: passkeys.map(p => ({
        id: p.id,
        credentialId: p.credential_id,
        label: p.label,
        createdAt: p.created_at
      })),
      staffRole: staff
        ? { title: staff.title, permissions: JSON.parse(staff.permissions_json || "[]") as string[] }
        : null
    });
  });

  app.post("/api/auth/netskl-issued", requireAuth, (req, res) => {
    const now = Date.now();
    store.db.prepare("UPDATE identities SET netskl_issued_at = ? WHERE awe_id = ?").run(now, req.authUser!.aweId);
    res.json({ ok: true, issuedAt: now });
  });

  app.put("/api/auth/passcode", requireAuth, (req, res) => {
    const parsed = z.object({ passcode: z.string().min(4).max(128) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", message: "Passcode must be at least 4 characters." });
      return;
    }
    const hashed = hashPassword(parsed.data.passcode);
    store.db
      .prepare("UPDATE identities SET passcode_hash = ?, updated_at = ? WHERE awe_id = ?")
      .run(hashed, Date.now(), req.authUser!.aweId);
    store.audit(req.authUser!.aweId, "auth.passcode_updated", "identity", req.authUser!.aweId, {});
    res.json({ ok: true });
  });

  app.post("/api/auth/passcode/verify", requireAuth, (req, res) => {
    const parsed = z.object({ passcode: z.string().min(1).max(128) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const row = store.db
      .prepare("SELECT passcode_hash FROM identities WHERE awe_id = ?")
      .get(req.authUser!.aweId) as { passcode_hash: string | null } | undefined;
    if (!row?.passcode_hash) {
      res.status(400).json({ error: "no_passcode", message: "No passcode set on this account." });
      return;
    }
    if (!verifyPassword(parsed.data.passcode, row.passcode_hash)) {
      res.status(403).json({ error: "invalid_passcode", message: "Incorrect passcode." });
      return;
    }
    res.json({ ok: true });
  });

  app.post("/api/auth/passkeys", requireAuth, (req, res) => {
    const parsed = z
      .object({
        credentialId: z.string().min(8).max(512),
        label: z.string().trim().min(1).max(80),
        transports: z.array(z.string().max(32)).max(8).optional().default([])
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const id = `pk_${crypto.randomBytes(6).toString("hex")}`;
    try {
      store.db
        .prepare(
          "INSERT INTO passkeys(id, awe_id, credential_id, label, transports, counter, created_at) VALUES(?, ?, ?, ?, ?, 0, ?)"
        )
        .run(id, req.authUser!.aweId, parsed.data.credentialId, parsed.data.label, JSON.stringify(parsed.data.transports), Date.now());
    } catch {
      res.status(409).json({ error: "duplicate_passkey", message: "Passkey already registered." });
      return;
    }
    store.audit(req.authUser!.aweId, "auth.passkey_added", "passkey", id, { label: parsed.data.label });
    res.status(201).json({ ok: true, id, label: parsed.data.label });
  });

  app.delete("/api/auth/passkeys/:id", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const info = store.db.prepare("DELETE FROM passkeys WHERE id = ? AND awe_id = ?").run(id, req.authUser!.aweId);
    if (!info.changes) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.json({ ok: true });
  });

  // =========================================================================
  // 2. SSRF-Safe Browser Probe + Auto AWENET Address Detection
  // =========================================================================
  app.get("/api/browser/probe", requireAuth, async (req, res) => {
    const rawUrl = typeof req.query.url === "string" ? req.query.url.trim() : "";
    if (!rawUrl) {
      res.status(400).json({ error: "missing_url" });
      return;
    }
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(/^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`);
    } catch {
      res.status(400).json({ error: "invalid_url", message: "Invalid web address." });
      return;
    }
    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
      res.status(400).json({ error: "invalid_scheme", message: "Only http/https addresses are supported." });
      return;
    }

    const host = parsedUrl.hostname.toLowerCase();
    if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
      res.status(403).json({ error: "blocked_host", message: "Private/local addresses cannot be probed." });
      return;
    }

    try {
      if (net.isIP(host)) {
        if (isPrivateIp(host)) {
          res.status(403).json({ error: "blocked_ip", message: "Private IP range blocked." });
          return;
        }
      } else {
        const resolved = await dns.lookup(host, { all: true });
        if (!resolved.length || resolved.some(r => isPrivateIp(r.address))) {
          res.status(403).json({ error: "blocked_ip", message: "Resolved address is in a private range." });
          return;
        }
      }
    } catch {
      res.status(502).json({ error: "dns_failed", message: "Could not resolve domain." });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const upstream = await fetch(parsedUrl.toString(), {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: { "User-Agent": "AWENET-Browser/1.0" }
      });
      const headerAddr = upstream.headers.get("x-awenet-address")?.trim().toLowerCase() || "";
      const xfo = upstream.headers.get("x-frame-options") || "";
      const csp = upstream.headers.get("content-security-policy") || "";
      const iframeLikelyBlocked =
        /deny|sameorigin/i.test(xfo) || /frame-ancestors\s+('none'|'self')/i.test(csp);

      const contentType = upstream.headers.get("content-type") || "";
      let title = parsedUrl.hostname;
      let description = "";
      let metaAddr = "";

      if (contentType.includes("text/html")) {
        const text = (await upstream.text()).slice(0, 120000);
        const titleMatch = text.match(/<title[^>]*>([^<]{1,160})<\/title>/i);
        if (titleMatch) title = titleMatch[1].trim();
        const descMatch = text.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']{1,300})["']/i);
        if (descMatch) description = descMatch[1].trim();
        const aweMatch =
          text.match(/<meta[^>]+name=["']awenet-address["'][^>]+content=["']([^"']{4,100})["']/i) ||
          text.match(/<meta[^>]+content=["']([^"']{4,100})["'][^>]+name=["']awenet-address["']/i) ||
          text.match(/<link[^>]+rel=["']awenet["'][^>]+href=["'](?:awe:\/\/)?([^"']{4,100})["']/i);
        if (aweMatch) metaAddr = aweMatch[1].trim().toLowerCase().replace(/^awe:\/\//, "");
      }

      const detected = (headerAddr || metaAddr).replace(/^awe:\/\//, "");
      const localMatch = detected
        ? store.db.prepare("SELECT domain, title FROM sites WHERE lower(domain) = ?").get(detected)
        : undefined;

      res.json({
        url: parsedUrl.toString(),
        status: upstream.status,
        title,
        description,
        awenetAddress: detected || null,
        awenetSiteExists: Boolean(localMatch),
        iframeLikelyBlocked
      });
    } catch {
      res.status(502).json({ error: "fetch_failed", message: "Could not reach remote site." });
    } finally {
      clearTimeout(timer);
    }
  });

  // =========================================================================
  // 3. Aggregate Node Dash Stats
  // =========================================================================
  app.get("/api/nodes/stats", requireAuth, (_req, res) => {
    const agg = store.db
      .prepare(
        `SELECT
           COUNT(*) AS total_nodes,
           SUM(CASE WHEN status = 'online' THEN 1 ELSE 0 END) AS online_nodes,
           COALESCE(SUM(cpu_cores), 0) AS total_cpu,
           COALESCE(SUM(CASE WHEN status = 'online' THEN cpu_cores ELSE 0 END), 0) AS online_cpu,
           COALESCE(AVG(gpu_percent), 0) AS avg_gpu,
           COALESCE(SUM(ram_gb), 0) AS total_ram_gb,
           COALESCE(SUM(storage_gb), 0) AS total_storage_gb,
           COALESCE(SUM(bandwidth_mbps), 0) AS total_bandwidth_mbps,
           COALESCE(SUM(CASE WHEN status = 'online' THEN bandwidth_mbps ELSE 0 END), 0) AS online_bandwidth_mbps
         FROM nodes WHERE removed_at IS NULL`
      )
      .get() as Record<string, number>;
    const tiers = store.db
      .prepare("SELECT tier, COUNT(*) AS cnt FROM nodes WHERE removed_at IS NULL GROUP BY tier")
      .all() as Array<{ tier: string; cnt: number }>;
    const contribs = store.db
      .prepare("SELECT COUNT(*) AS cnt, COALESCE(SUM(reward_minor), 0) AS total_reward_minor FROM resource_contributions WHERE verified = 1")
      .get() as { cnt: number; total_reward_minor: number };

    res.json({
      totalNodes: Number(agg.total_nodes || 0),
      onlineNodes: Number(agg.online_nodes || 0),
      totalCpu: Number(agg.total_cpu || 0),
      onlineCpu: Number(agg.online_cpu || 0),
      avgGpu: Math.round(Number(agg.avg_gpu || 0)),
      totalRamGb: Number(agg.total_ram_gb || 0),
      totalStorageGb: Number(agg.total_storage_gb || 0),
      totalBandwidthMbps: Number(agg.total_bandwidth_mbps || 0),
      onlineBandwidthMbps: Number(agg.online_bandwidth_mbps || 0),
      verifiedProofs: Number(contribs.cnt || 0),
      totalRewardsOnecoin: Number(contribs.total_reward_minor || 0) / MINOR_PER_ONECOIN,
      tiers: Object.fromEntries(tiers.map(t => [t.tier, Number(t.cnt)]))
    });
  });

  // =========================================================================
  // 4. Site Edit & App Edit/Delete + Teams Management (Developer/Site/Apps Dash)
  // =========================================================================
  app.put("/api/sites/:domain", requireAuth, (req, res) => {
    const domain = String(req.params.domain).toLowerCase();
    const existing = store.db.prepare("SELECT owner_id FROM sites WHERE lower(domain) = ?").get(domain) as
      | { owner_id: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (existing.owner_id !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const parsed = z
      .object({
        title: z.string().trim().min(1).max(120),
        description: z.string().trim().max(400).optional().default(""),
        category: z.string().trim().max(48).optional().default("General"),
        html: z.string().min(1).max(200000)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const cid = `cid:sha256:${sha256Hex(parsed.data.html).slice(0, 32)}`;
    const now = Date.now();
    store.db
      .prepare("UPDATE sites SET title = ?, description = ?, category = ?, html = ?, cid = ?, updated_at = ? WHERE lower(domain) = ?")
      .run(parsed.data.title, parsed.data.description, parsed.data.category, parsed.data.html, cid, now, domain);
    hub.broadcast("site:published", { domain });
    res.json({ ok: true, domain, cid, updatedAt: now });
  });

  app.patch("/api/apps/:id", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const existing = store.db.prepare("SELECT author_id FROM apps WHERE id = ?").get(id) as
      | { author_id: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (existing.author_id !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const parsed = z
      .object({
        name: z.string().trim().min(1).max(80).optional(),
        category: z.string().trim().min(1).max(40).optional(),
        description: z.string().trim().min(1).max(600).optional(),
        version: z.string().trim().min(1).max(24).optional(),
        price: z.number().min(0).max(1000000).optional(),
        launchTarget: z.string().trim().min(1).max(300).optional()
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const cur = store.db.prepare("SELECT * FROM apps WHERE id = ?").get(id) as Record<string, unknown>;
    store.db
      .prepare(
        `UPDATE apps SET name = ?, category = ?, description = ?, version = ?, price_minor = ?, launch_target = ?, updated_at = ? WHERE id = ?`
      )
      .run(
        parsed.data.name ?? String(cur.name),
        parsed.data.category ?? String(cur.category),
        parsed.data.description ?? String(cur.description),
        parsed.data.version ?? String(cur.version),
        parsed.data.price !== undefined ? Math.round(parsed.data.price * MINOR_PER_ONECOIN) : Number(cur.price_minor),
        parsed.data.launchTarget ?? String(cur.launch_target),
        Date.now(),
        id
      );
    hub.broadcast("app:published", { id });
    res.json({ ok: true, id });
  });

  app.delete("/api/apps/:id", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const existing = store.db.prepare("SELECT author_id FROM apps WHERE id = ?").get(id) as
      | { author_id: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (existing.author_id !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    store.db.prepare("DELETE FROM apps WHERE id = ?").run(id);
    hub.broadcast("app:published", { id, deleted: true });
    res.json({ ok: true });
  });

  app.get("/api/teams", requireAuth, (req, res) => {
    const teams = store.db
      .prepare(
        `SELECT t.* FROM teams t
         WHERE t.owner_id = ? OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = t.id AND tm.awe_id = ?)
         ORDER BY t.created_at DESC`
      )
      .all(req.authUser!.aweId, req.authUser!.aweId) as Array<Record<string, unknown>>;
    res.json({
      teams: teams.map(t => {
        const members = store.db
          .prepare(
            `SELECT tm.awe_id, tm.role, tm.joined_at, i.alias
             FROM team_members tm JOIN identities i ON i.awe_id = tm.awe_id WHERE tm.team_id = ?`
          )
          .all(String(t.id)) as Array<{ awe_id: string; role: string; joined_at: number; alias: string }>;
        return {
          id: String(t.id),
          name: String(t.name),
          description: String(t.description),
          ownerId: String(t.owner_id),
          createdAt: Number(t.created_at),
          members: members.map(m => ({ aweId: m.awe_id, alias: m.alias, role: m.role, joinedAt: m.joined_at }))
        };
      })
    });
  });

  app.post("/api/teams", requireAuth, (req, res) => {
    const parsed = z
      .object({
        name: z.string().trim().min(2).max(80),
        description: z.string().trim().max(400).optional().default("")
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const id = `team_${crypto.randomBytes(6).toString("hex")}`;
    const now = Date.now();
    store.db
      .prepare("INSERT INTO teams(id, name, description, owner_id, created_at) VALUES(?, ?, ?, ?, ?)")
      .run(id, parsed.data.name, parsed.data.description, req.authUser!.aweId, now);
    store.db
      .prepare("INSERT INTO team_members(team_id, awe_id, role, joined_at) VALUES(?, ?, 'owner', ?)")
      .run(id, req.authUser!.aweId, now);
    res.status(201).json({ ok: true, id });
  });

  app.post("/api/teams/:id/members", requireAuth, (req, res) => {
    const teamId = String(req.params.id);
    const team = store.db.prepare("SELECT owner_id FROM teams WHERE id = ?").get(teamId) as
      | { owner_id: string }
      | undefined;
    if (!team) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (team.owner_id !== req.authUser!.aweId) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const parsed = z
      .object({
        aweId: z.string().min(8).max(64),
        role: z.enum(["maintainer", "member"]).default("member")
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const userExists = store.db.prepare("SELECT awe_id FROM identities WHERE awe_id = ?").get(parsed.data.aweId);
    if (!userExists) {
      res.status(404).json({ error: "identity_not_found" });
      return;
    }
    store.db
      .prepare(
        `INSERT INTO team_members(team_id, awe_id, role, joined_at) VALUES(?, ?, ?, ?)
         ON CONFLICT(team_id, awe_id) DO UPDATE SET role = excluded.role`
      )
      .run(teamId, parsed.data.aweId, parsed.data.role, Date.now());
    res.json({ ok: true });
  });

  app.delete("/api/teams/:id", requireAuth, (req, res) => {
    const teamId = String(req.params.id);
    const info = store.db.prepare("DELETE FROM teams WHERE id = ? AND owner_id = ?").run(teamId, req.authUser!.aweId);
    if (!info.changes) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    res.json({ ok: true });
  });

  // =========================================================================
  // 5. Store / Marketplace (Buy & Sell with automatic ONEBANK fee routing!)
  // =========================================================================
  app.get("/api/market/listings", requireAuth, (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const rows = q
      ? (store.db
          .prepare(
            `SELECT l.*, i.alias AS seller_alias
             FROM market_listings l JOIN identities i ON i.awe_id = l.seller_id
             WHERE l.status = 'active' AND (lower(l.title) LIKE lower(?) OR lower(l.description) LIKE lower(?) OR lower(l.category) LIKE lower(?))
             ORDER BY l.created_at DESC LIMIT 120`
          )
          .all(`%${q}%`, `%${q}%`, `%${q}%`) as Array<Record<string, unknown>>)
      : (store.db
          .prepare(
            `SELECT l.*, i.alias AS seller_alias
             FROM market_listings l JOIN identities i ON i.awe_id = l.seller_id
             WHERE l.status != 'removed'
             ORDER BY l.created_at DESC LIMIT 120`
          )
          .all() as Array<Record<string, unknown>>);

    res.json({
      feePercent: Number(getProtocolConfig().marketplaceFeePercent || 0),
      listings: rows.map(l => ({
        id: String(l.id),
        sellerId: String(l.seller_id),
        sellerAlias: String(l.seller_alias),
        title: String(l.title),
        description: String(l.description),
        category: String(l.category),
        itemType: String(l.item_type),
        priceMinor: Number(l.price_minor),
        price: Number(l.price_minor) / MINOR_PER_ONECOIN,
        stock: Number(l.stock),
        status: String(l.status),
        isMine: String(l.seller_id) === req.authUser!.aweId,
        createdAt: Number(l.created_at)
      }))
    });
  });

  app.post("/api/market/listings", requireAuth, (req, res) => {
    const parsed = z
      .object({
        title: z.string().trim().min(2).max(120),
        description: z.string().trim().max(1200).optional().default(""),
        category: z.string().trim().min(1).max(48),
        itemType: z.enum(["digital", "service", "physical", "compute"]),
        price: z.number().positive().max(1000000),
        stock: z.number().int().min(1).max(100000).default(1)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const id = `lst_${crypto.randomBytes(6).toString("hex")}`;
    const now = Date.now();
    store.db
      .prepare(
        `INSERT INTO market_listings(id, seller_id, title, description, category, item_type, price_minor, stock, status, created_at, updated_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`
      )
      .run(
        id,
        req.authUser!.aweId,
        parsed.data.title,
        parsed.data.description,
        parsed.data.category,
        parsed.data.itemType,
        Math.round(parsed.data.price * MINOR_PER_ONECOIN),
        parsed.data.stock,
        now,
        now
      );
    res.status(201).json({ ok: true, id });
  });

  app.delete("/api/market/listings/:id", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const existing = store.db.prepare("SELECT seller_id FROM market_listings WHERE id = ?").get(id) as
      | { seller_id: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (existing.seller_id !== req.authUser!.aweId && !hasStaffPerm(req.authUser!.aweId, req.authUser!.role, "manage_market")) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    store.db.prepare("UPDATE market_listings SET status = 'removed', updated_at = ? WHERE id = ?").run(Date.now(), id);
    res.json({ ok: true });
  });

  app.post("/api/market/listings/:id/buy", requireAuth, (req, res) => {
    const listingId = String(req.params.id);
    const parsed = z
      .object({
        quantity: z.number().int().min(1).max(1000).default(1),
        note: z.string().trim().max(300).optional().default("")
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const listing = store.db.prepare("SELECT * FROM market_listings WHERE id = ?").get(listingId) as
      | Record<string, unknown>
      | undefined;
    if (!listing || String(listing.status) !== "active") {
      res.status(404).json({ error: "not_available", message: "Listing is unavailable." });
      return;
    }
    if (String(listing.seller_id) === req.authUser!.aweId) {
      res.status(400).json({ error: "self_purchase", message: "You cannot purchase your own listing." });
      return;
    }
    if (Number(listing.stock) < parsed.data.quantity) {
      res.status(409).json({ error: "out_of_stock", message: "Insufficient stock." });
      return;
    }

    const grossMinor = Number(listing.price_minor) * parsed.data.quantity;
    const feePct = Math.max(0, Math.min(25, Number(getProtocolConfig().marketplaceFeePercent || 0)));
    const feeMinor = Math.floor((grossMinor * feePct) / 100);
    const netMinor = grossMinor - feeMinor;

    const buyerAcct = ensureUserAccount(store, req.authUser!.aweId);
    const sellerAcct = ensureUserAccount(store, String(listing.seller_id));

    const lines = [
      { accountId: buyerAcct, direction: "debit" as const, amountMinor: grossMinor },
      ...(netMinor > 0 ? [{ accountId: sellerAcct, direction: "credit" as const, amountMinor: netMinor }] : []),
      ...(feeMinor > 0 ? [{ accountId: "acct_fees", direction: "credit" as const, amountMinor: feeMinor }] : [])
    ];

    try {
      const orderId = `ord_${crypto.randomBytes(6).toString("hex")}`;
      const je = postJournalEntry(store, {
        idempotencyKey: `mkt_${orderId}`,
        entryType: "purchase",
        memo: `Store purchase: ${String(listing.title)} x${parsed.data.quantity} (fee ${(feeMinor / MINOR_PER_ONECOIN).toFixed(3)} ONE)`,
        referenceId: orderId,
        createdBy: req.authUser!.aweId,
        lines,
        enforceNonNegativeAccounts: [buyerAcct]
      });

      const nextStock = Number(listing.stock) - parsed.data.quantity;
      store.db
        .prepare("UPDATE market_listings SET stock = ?, status = ?, updated_at = ? WHERE id = ?")
        .run(nextStock, nextStock <= 0 ? "sold_out" : "active", Date.now(), listingId);
      store.db
        .prepare(
          `INSERT INTO market_orders(id, listing_id, buyer_id, seller_id, quantity, gross_minor, fee_minor, net_minor, note, status, ledger_entry_id, created_at)
           VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?)`
        )
        .run(
          orderId,
          listingId,
          req.authUser!.aweId,
          String(listing.seller_id),
          parsed.data.quantity,
          grossMinor,
          feeMinor,
          netMinor,
          parsed.data.note,
          je.id,
          Date.now()
        );
      hub.broadcast("ledger:updated", {});
      res.status(201).json({
        ok: true,
        orderId,
        gross: grossMinor / MINOR_PER_ONECOIN,
        fee: feeMinor / MINOR_PER_ONECOIN,
        net: netMinor / MINOR_PER_ONECOIN
      });
    } catch (err) {
      if (err instanceof LedgerError) {
        res.status(409).json({ error: err.code, message: err.message });
        return;
      }
      throw err;
    }
  });

  app.get("/api/market/orders", requireAuth, (req, res) => {
    const id = req.authUser!.aweId;
    const rows = store.db
      .prepare(
        `SELECT o.*, l.title AS listing_title, b.alias AS buyer_alias, s.alias AS seller_alias
         FROM market_orders o
         JOIN market_listings l ON l.id = o.listing_id
         JOIN identities b ON b.awe_id = o.buyer_id
         JOIN identities s ON s.awe_id = o.seller_id
         WHERE o.buyer_id = ? OR o.seller_id = ?
         ORDER BY o.created_at DESC LIMIT 100`
      )
      .all(id, id) as Array<Record<string, unknown>>;
    res.json({
      orders: rows.map(o => ({
        id: String(o.id),
        listingId: String(o.listing_id),
        listingTitle: String(o.listing_title),
        buyerId: String(o.buyer_id),
        buyerAlias: String(o.buyer_alias),
        sellerId: String(o.seller_id),
        sellerAlias: String(o.seller_alias),
        quantity: Number(o.quantity),
        gross: Number(o.gross_minor) / MINOR_PER_ONECOIN,
        fee: Number(o.fee_minor) / MINOR_PER_ONECOIN,
        net: Number(o.net_minor) / MINOR_PER_ONECOIN,
        status: String(o.status),
        createdAt: Number(o.created_at)
      }))
    });
  });

  // =========================================================================
  // 6. Bounties / Quests (Admin publishes rewards from treasury)
  // =========================================================================
  app.get("/api/bounties", requireAuth, (req, res) => {
    const isAdmin = hasStaffPerm(req.authUser!.aweId, req.authUser!.role, "manage_bounties");
    const rows = store.db.prepare("SELECT * FROM bounties ORDER BY created_at DESC LIMIT 100").all() as Array<
      Record<string, unknown>
    >;
    res.json({
      bounties: rows.map(b => {
        const subs = isAdmin
          ? (store.db
              .prepare(
                `SELECT s.*, i.alias AS submitter_alias
                 FROM bounty_submissions s JOIN identities i ON i.awe_id = s.submitter_id
                 WHERE s.bounty_id = ? ORDER BY s.created_at DESC`
              )
              .all(String(b.id)) as Array<Record<string, unknown>>)
          : (store.db
              .prepare(
                `SELECT s.*, i.alias AS submitter_alias
                 FROM bounty_submissions s JOIN identities i ON i.awe_id = s.submitter_id
                 WHERE s.bounty_id = ? AND s.submitter_id = ? ORDER BY s.created_at DESC`
              )
              .all(String(b.id), req.authUser!.aweId) as Array<Record<string, unknown>>);
        const winnersCount = store.db
          .prepare("SELECT COUNT(*) AS cnt FROM bounty_submissions WHERE bounty_id = ? AND status = 'approved'")
          .get(String(b.id)) as { cnt: number };
        return {
          id: String(b.id),
          title: String(b.title),
          description: String(b.description),
          category: String(b.category),
          reward: Number(b.reward_minor) / MINOR_PER_ONECOIN,
          maxWinners: Number(b.max_winners),
          winnersCount: Number(winnersCount.cnt),
          status: String(b.status),
          createdAt: Number(b.created_at),
          submissions: subs.map(s => ({
            id: String(s.id),
            submitterId: String(s.submitter_id),
            submitterAlias: String(s.submitter_alias),
            proofText: String(s.proof_text),
            status: String(s.status),
            createdAt: Number(s.created_at)
          }))
        };
      })
    });
  });

  app.post("/api/bounties/:id/submit", requireAuth, (req, res) => {
    const bountyId = String(req.params.id);
    const parsed = z.object({ proofText: z.string().trim().min(3).max(1200) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const b = store.db.prepare("SELECT status FROM bounties WHERE id = ?").get(bountyId) as
      | { status: string }
      | undefined;
    if (!b || b.status !== "open") {
      res.status(404).json({ error: "bounty_closed", message: "Bounty is closed or does not exist." });
      return;
    }
    const id = `sub_${crypto.randomBytes(6).toString("hex")}`;
    store.db
      .prepare(
        "INSERT INTO bounty_submissions(id, bounty_id, submitter_id, proof_text, status, created_at) VALUES(?, ?, ?, ?, 'pending', ?)"
      )
      .run(id, bountyId, req.authUser!.aweId, parsed.data.proofText, Date.now());
    res.status(201).json({ ok: true, id });
  });

  app.post("/api/admin/bounties", requireAuth, requireFounderOrPerm("manage_bounties"), (req, res) => {
    const parsed = z
      .object({
        title: z.string().trim().min(3).max(160),
        description: z.string().trim().min(5).max(1600),
        category: z.string().trim().max(48).default("Ecosystem"),
        reward: z.number().positive().max(1000000),
        maxWinners: z.number().int().min(1).max(1000).default(1)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const id = `bnt_${crypto.randomBytes(6).toString("hex")}`;
    store.db
      .prepare(
        `INSERT INTO bounties(id, title, description, category, reward_minor, max_winners, status, created_by, created_at)
         VALUES(?, ?, ?, ?, ?, ?, 'open', ?, ?)`
      )
      .run(
        id,
        parsed.data.title,
        parsed.data.description,
        parsed.data.category,
        Math.round(parsed.data.reward * MINOR_PER_ONECOIN),
        parsed.data.maxWinners,
        req.authUser!.aweId,
        Date.now()
      );
    store.audit(req.authUser!.aweId, "bounty.created", "bounty", id, { reward: parsed.data.reward });
    res.status(201).json({ ok: true, id });
  });

  app.post("/api/admin/bounties/submissions/:id/review", requireAuth, requireFounderOrPerm("manage_bounties"), (req, res) => {
    const subId = String(req.params.id);
    const parsed = z.object({ decision: z.enum(["approved", "rejected"]) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const sub = store.db
      .prepare("SELECT s.*, b.reward_minor, b.title, b.max_winners FROM bounty_submissions s JOIN bounties b ON b.id = s.bounty_id WHERE s.id = ?")
      .get(subId) as Record<string, unknown> | undefined;
    if (!sub || String(sub.status) !== "pending") {
      res.status(404).json({ error: "not_found_or_reviewed" });
      return;
    }

    let ledgerEntryId: string | null = null;
    if (parsed.data.decision === "approved") {
      const winnerAcct = ensureUserAccount(store, String(sub.submitter_id));
      const je = postJournalEntry(store, {
        idempotencyKey: `bounty_pay_${subId}`,
        entryType: "reward",
        memo: `Bounty payout: ${String(sub.title)}`,
        referenceId: subId,
        createdBy: req.authUser!.aweId,
        lines: [
          { accountId: "acct_treasury", direction: "debit", amountMinor: Number(sub.reward_minor) },
          { accountId: winnerAcct, direction: "credit", amountMinor: Number(sub.reward_minor) }
        ]
      });
      ledgerEntryId = je.id;
      const winners = store.db
        .prepare("SELECT COUNT(*) AS cnt FROM bounty_submissions WHERE bounty_id = ? AND status = 'approved'")
        .get(String(sub.bounty_id)) as { cnt: number };
      if (Number(winners.cnt) + 1 >= Number(sub.max_winners)) {
        store.db.prepare("UPDATE bounties SET status = 'closed' WHERE id = ?").run(String(sub.bounty_id));
      }
      hub.broadcast("ledger:updated", {});
    }
    store.db
      .prepare("UPDATE bounty_submissions SET status = ?, reviewed_by = ?, ledger_entry_id = ?, reviewed_at = ? WHERE id = ?")
      .run(parsed.data.decision, req.authUser!.aweId, ledgerEntryId, Date.now(), subId);
    res.json({ ok: true, status: parsed.data.decision, ledgerEntryId });
  });

  // =========================================================================
  // 7. ONEBANK Economy Overview & Exchange Rates (Gold, Silver, Crypto, Fiat)
  // =========================================================================
  app.get("/api/economy/rates", requireAuth, (_req, res) => {
    const rows = store.db.prepare("SELECT * FROM exchange_rates ORDER BY kind, symbol").all() as Array<Record<string, unknown>>;
    res.json({
      rates: rows.map(r => ({
        symbol: String(r.symbol),
        label: String(r.label),
        kind: String(r.kind),
        ratePerOnecoin: Number(r.rate_per_onecoin),
        updatedBy: String(r.updated_by),
        updatedAt: Number(r.updated_at)
      }))
    });
  });

  app.put("/api/admin/rates", requireAuth, requireFounder, (req, res) => {
    const parsed = z
      .object({
        rates: z.array(
          z.object({
            symbol: z.string().trim().min(2).max(12),
            ratePerOnecoin: z.number().min(0).max(1e12)
          })
        )
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const now = Date.now();
    const stmt = store.db.prepare(
      "UPDATE exchange_rates SET rate_per_onecoin = ?, updated_by = ?, updated_at = ? WHERE symbol = ?"
    );
    for (const r of parsed.data.rates) {
      stmt.run(r.ratePerOnecoin, req.authUser!.aweId, now, r.symbol.toUpperCase());
    }
    store.audit(req.authUser!.aweId, "onebank.rates_updated", "exchange_rates", "global", { count: parsed.data.rates.length });
    res.json({ ok: true });
  });

  app.get("/api/economy/overview", requireAuth, (_req, res) => {
    const treasuryIssuedMinor = -getAccountBalanceMinor(store, "acct_treasury");
    const feeRevenueMinor = getAccountBalanceMinor(store, "acct_fees");
    const entryCount = (store.db.prepare("SELECT COUNT(*) AS cnt FROM journal_entries").get() as { cnt: number }).cnt;
    const totalVolMinor = (
      store.db.prepare("SELECT COALESCE(SUM(amount_minor), 0) AS s FROM journal_lines WHERE direction = 'credit'").get() as { s: number }
    ).s;
    const ordersCount = (store.db.prepare("SELECT COUNT(*) AS cnt FROM market_orders").get() as { cnt: number }).cnt;
    const cfg = getProtocolConfig();
    const rates = store.db.prepare("SELECT * FROM exchange_rates ORDER BY kind, symbol").all() as Array<Record<string, unknown>>;

    res.json({
      circulatingSupply: treasuryIssuedMinor / MINOR_PER_ONECOIN,
      onebankFeeRevenue: feeRevenueMinor / MINOR_PER_ONECOIN,
      feePercent: Number(cfg.marketplaceFeePercent || 0),
      totalTransactions: Number(entryCount),
      totalVolume: Number(totalVolMinor) / MINOR_PER_ONECOIN,
      marketplaceOrders: Number(ordersCount),
      rates: rates.map(r => ({
        symbol: String(r.symbol),
        label: String(r.label),
        kind: String(r.kind),
        ratePerOnecoin: Number(r.rate_per_onecoin),
        updatedAt: Number(r.updated_at)
      }))
    });
  });

  // =========================================================================
  // 8. Network Rules, Global Appearance, Built-in Modules
  // =========================================================================
  app.get("/api/rules", requireAuth, (_req, res) => {
    const rows = store.db.prepare("SELECT * FROM network_rules WHERE active = 1 ORDER BY updated_at DESC").all() as Array<
      Record<string, unknown>
    >;
    res.json({
      rules: rows.map(r => ({
        id: String(r.id),
        title: String(r.title),
        body: String(r.body),
        category: String(r.category),
        active: Boolean(r.active),
        updatedAt: Number(r.updated_at)
      }))
    });
  });

  app.post("/api/admin/rules", requireAuth, requireFounderOrPerm("manage_rules"), (req, res) => {
    const parsed = z
      .object({
        title: z.string().trim().min(3).max(140),
        body: z.string().trim().min(5).max(2000),
        category: z.string().trim().max(40).default("General")
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const id = `rule_${crypto.randomBytes(5).toString("hex")}`;
    store.db
      .prepare("INSERT INTO network_rules(id, title, body, category, active, updated_by, updated_at) VALUES(?, ?, ?, ?, 1, ?, ?)")
      .run(id, parsed.data.title, parsed.data.body, parsed.data.category, req.authUser!.aweId, Date.now());
    res.status(201).json({ ok: true, id });
  });

  app.delete("/api/admin/rules/:id", requireAuth, requireFounderOrPerm("manage_rules"), (req, res) => {
    store.db.prepare("DELETE FROM network_rules WHERE id = ?").run(String(req.params.id));
    res.json({ ok: true });
  });

  app.get("/api/appearance", (_req, res) => {
    res.json({ appearance: getAppearanceConfig(), builtinApps: store.getConfig("builtin_apps", []) });
  });

  app.put("/api/admin/appearance", requireAuth, requireFounder, (req, res) => {
    const parsed = z
      .object({
        defaultTheme: z.enum(["dark", "light"]).optional(),
        tagline: z.string().trim().max(160).optional(),
        announcement: z.string().trim().max(300).optional()
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const next = { ...getAppearanceConfig(), ...parsed.data };
    store.setConfig("appearance", next, req.authUser!.aweId);
    hub.broadcast("appearance:changed", next);
    res.json({ ok: true, appearance: next });
  });

  app.post("/api/admin/builtin-apps", requireAuth, requireFounder, (req, res) => {
    const parsed = z
      .object({
        name: z.string().trim().min(2).max(60),
        description: z.string().trim().max(240),
        launchTarget: z.string().trim().min(1).max(200),
        category: z.string().trim().max(40).default("Official")
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const list = store.getConfig<Array<Record<string, unknown>>>("builtin_apps", []);
    const item = { id: `bi_${crypto.randomBytes(5).toString("hex")}`, ...parsed.data, createdAt: Date.now() };
    store.setConfig("builtin_apps", [item, ...list], req.authUser!.aweId);
    res.status(201).json({ ok: true, item });
  });

  app.delete("/api/admin/builtin-apps/:id", requireAuth, requireFounder, (req, res) => {
    const list = store.getConfig<Array<Record<string, unknown>>>("builtin_apps", []);
    store.setConfig(
      "builtin_apps",
      list.filter(x => String(x.id) !== String(req.params.id)),
      req.authUser!.aweId
    );
    res.json({ ok: true });
  });

  // =========================================================================
  // 9. Admin Node Moderation & Tier Promotion (Cannot confiscate balances!)
  // =========================================================================
  app.patch("/api/admin/nodes/:nodeId", requireAuth, requireFounderOrPerm("manage_nodes"), (req, res) => {
    const nodeId = String(req.params.nodeId);
    const parsed = z
      .object({
        tier: z.enum(["standard", "verified", "backbone", "core"]).optional(),
        reputationScore: z.number().int().min(0).max(1000).optional(),
        status: z.enum(["online", "offline"]).optional()
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const cur = store.db.prepare("SELECT tier, reputation_score, status FROM nodes WHERE node_id = ?").get(nodeId) as
      | { tier: string; reputation_score: number; status: string }
      | undefined;
    if (!cur) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    store.db
      .prepare("UPDATE nodes SET tier = ?, reputation_score = ?, status = ? WHERE node_id = ?")
      .run(
        parsed.data.tier ?? cur.tier,
        parsed.data.reputationScore ?? cur.reputation_score,
        parsed.data.status ?? cur.status,
        nodeId
      );
    store.audit(req.authUser!.aweId, "node.moderated", "node", nodeId, parsed.data);
    hub.broadcast("nodes:changed", { nodeId });
    res.json({ ok: true });
  });

  app.delete("/api/admin/nodes/:nodeId", requireAuth, requireFounderOrPerm("manage_nodes"), (req, res) => {
    const nodeId = String(req.params.nodeId);
    store.db.prepare("DELETE FROM nodes WHERE node_id = ?").run(nodeId);
    store.audit(req.authUser!.aweId, "node.removed", "node", nodeId, {});
    hub.broadcast("nodes:changed", { nodeId, removed: true });
    res.json({ ok: true });
  });

  // =========================================================================
  // 10. Delegated Staff Roles (Scoped below Founder; cannot edit balances or appoint staff)
  // =========================================================================
  app.get("/api/admin/staff", requireAuth, requireFounder, (_req, res) => {
    const rows = store.db
      .prepare(
        `SELECT s.*, i.alias FROM staff_roles s JOIN identities i ON i.awe_id = s.awe_id ORDER BY s.appointed_at DESC`
      )
      .all() as Array<Record<string, unknown>>;
    res.json({
      availablePermissions: VALID_STAFF_PERMS,
      staff: rows.map(s => ({
        aweId: String(s.awe_id),
        alias: String(s.alias),
        title: String(s.title),
        permissions: JSON.parse(String(s.permissions_json || "[]")) as string[],
        appointedAt: Number(s.appointed_at)
      }))
    });
  });

  app.post("/api/admin/staff", requireAuth, requireFounder, (req, res) => {
    const parsed = z
      .object({
        aweId: z.string().min(8).max(64),
        title: z.string().trim().min(2).max(64),
        permissions: z.array(z.enum(VALID_STAFF_PERMS)).min(1)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const userExists = store.db.prepare("SELECT awe_id, role FROM identities WHERE awe_id = ?").get(parsed.data.aweId) as
      | { awe_id: string; role: string }
      | undefined;
    if (!userExists) {
      res.status(404).json({ error: "identity_not_found" });
      return;
    }
    if (userExists.role === "founder") {
      res.status(400).json({ error: "already_founder" });
      return;
    }
    store.db
      .prepare(
        `INSERT INTO staff_roles(awe_id, title, permissions_json, appointed_by, appointed_at)
         VALUES(?, ?, ?, ?, ?)
         ON CONFLICT(awe_id) DO UPDATE SET title = excluded.title, permissions_json = excluded.permissions_json, appointed_by = excluded.appointed_by, appointed_at = excluded.appointed_at`
      )
      .run(parsed.data.aweId, parsed.data.title, JSON.stringify(parsed.data.permissions), req.authUser!.aweId, Date.now());
    store.audit(req.authUser!.aweId, "staff.appointed", "identity", parsed.data.aweId, { title: parsed.data.title });
    res.json({ ok: true });
  });

  app.delete("/api/admin/staff/:aweId", requireAuth, requireFounder, (req, res) => {
    store.db.prepare("DELETE FROM staff_roles WHERE awe_id = ?").run(String(req.params.aweId));
    store.audit(req.authUser!.aweId, "staff.removed", "identity", String(req.params.aweId), {});
    res.json({ ok: true });
  });

  // =========================================================================
  // 11. Founder-Only Private Admin AI Assistant (Server-side Gemini API)
  // =========================================================================
  app.post("/api/admin/ai", requireAuth, requireFounder, async (req, res) => {
    const parsed = z.object({ prompt: z.string().trim().min(1).max(4000) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      res.status(503).json({
        error: "ai_not_configured",
        message: "GEMINI_API_KEY is not configured in Settings > Secrets."
      });
      return;
    }

    // Provide real live snapshot context to Founder AI
    const userCount = (store.db.prepare("SELECT COUNT(*) AS c FROM identities").get() as { c: number }).c;
    const nodeCount = (store.db.prepare("SELECT COUNT(*) AS c FROM nodes").get() as { c: number }).c;
    const marketCount = (store.db.prepare("SELECT COUNT(*) AS c FROM market_listings WHERE status='active'").get() as { c: number }).c;
    const fees = getAccountBalanceMinor(store, "acct_fees") / MINOR_PER_ONECOIN;
    const supply = -getAccountBalanceMinor(store, "acct_treasury") / MINOR_PER_ONECOIN;

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { "User-Agent": "aistudio-build" } }
      });
      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        system_instruction: `You are the private executive advisor AI exclusively for the AWENET Founder inside the ADMIN Dash. Respond clearly, concisely, and in the same language the Founder writes (Armenian or English). Respect user sovereignty: never propose seizing user balances. Current live DB metrics: identities=${userCount}, nodes=${nodeCount}, active_market_listings=${marketCount}, circulating_onecoin=${supply.toFixed(3)}, onebank_fees_collected=${fees.toFixed(3)}.`,
        input: parsed.data.prompt,
        store: false
      });
      res.json({ ok: true, reply: interaction.output_text || "No response text returned." });
    } catch (err) {
      res.status(502).json({
        error: "ai_upstream_error",
        message: err instanceof Error ? err.message : "Failed to reach AI service."
      });
    }
  });
}
