import crypto from "node:crypto";
import type { Express, RequestHandler } from "express";
import { z } from "zod";
import { sha256Hex } from "./crypto.ts";
import type { AwenetDatabase } from "./db.ts";

const KNOWLEDGE_CATEGORIES = ["Encyclopedia", "Science", "Education", "Dataset", "Archive", "Media", "Protocol"] as const;

function slugifyTitle(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return base || "entry";
}

function computeKnowledgeCid(title: string, body: string, category: string, license: string): string {
  const canonical = JSON.stringify({ category, license, title, body });
  return `bafk${sha256Hex(canonical).slice(0, 44)}`;
}

export function registerSearchAndKnowledge(
  app: Express,
  store: AwenetDatabase,
  requireAuth: RequestHandler
) {
  // =========================================================================
  // 1. Universal Real Cross-Ecosystem Search Engine (ZERO fake results!)
  // =========================================================================
  app.get("/api/search", requireAuth, (req, res) => {
    const rawQ = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const scope = typeof req.query.scope === "string" ? req.query.scope.toLowerCase() : "all";
    const limit = Math.min(40, Math.max(1, Number(req.query.limit) || 20));
    const pattern = `%${rawQ.toLowerCase()}%`;
    const hasQuery = rawQ.length > 0;

    const results: Array<{
      kind: "site" | "knowledge" | "app" | "file" | "node" | "task" | "social" | "compute";
      id: string;
      title: string;
      subtitle: string;
      snippet: string;
      ownerId: string;
      cid?: string;
      url?: string;
      category: string;
      verified: boolean;
      updatedAt: number;
    }> = [];

    if (scope === "all" || scope === "sites") {
      const sites = hasQuery
        ? (store.db
            .prepare(
              `SELECT domain, title, description, category, owner_id, cid, updated_at
               FROM sites
               WHERE lower(domain) LIKE ? OR lower(title) LIKE ? OR lower(description) LIKE ? OR lower(category) LIKE ?
               ORDER BY updated_at DESC LIMIT ?`
            )
            .all(pattern, pattern, pattern, pattern, limit) as Array<Record<string, unknown>>)
        : (store.db
            .prepare("SELECT domain, title, description, category, owner_id, cid, updated_at FROM sites ORDER BY updated_at DESC LIMIT ?")
            .all(Math.min(limit, 8)) as Array<Record<string, unknown>>);

      for (const s of sites) {
        results.push({
          kind: "site",
          id: String(s.domain),
          title: String(s.title),
          subtitle: `awe://${String(s.domain)}`,
          snippet: String(s.description || "Decentralized AWENET website"),
          ownerId: String(s.owner_id),
          cid: String(s.cid),
          url: `awe://${String(s.domain)}`,
          category: String(s.category || "Web"),
          verified: Boolean(s.cid),
          updatedAt: Number(s.updated_at)
        });
      }
    }

    if (scope === "all" || scope === "knowledge") {
      const entries = hasQuery
        ? (store.db
            .prepare(
              `SELECT id, slug, title, summary, body, category, license, author_id, cid, version, updated_at
               FROM knowledge_entries
               WHERE lower(title) LIKE ? OR lower(summary) LIKE ? OR lower(body) LIKE ? OR lower(category) LIKE ? OR lower(tags_json) LIKE ?
               ORDER BY updated_at DESC LIMIT ?`
            )
            .all(pattern, pattern, pattern, pattern, pattern, limit) as Array<Record<string, unknown>>)
        : (store.db
            .prepare(
              "SELECT id, slug, title, summary, body, category, license, author_id, cid, version, updated_at FROM knowledge_entries ORDER BY updated_at DESC LIMIT ?"
            )
            .all(Math.min(limit, 8)) as Array<Record<string, unknown>>);

      for (const k of entries) {
        results.push({
          kind: "knowledge",
          id: String(k.id),
          title: String(k.title),
          subtitle: `${String(k.category)} · v${Number(k.version)} · ${String(k.license)}`,
          snippet: String(k.summary || String(k.body).slice(0, 140)),
          ownerId: String(k.author_id),
          cid: String(k.cid),
          category: String(k.category),
          verified: Boolean(k.cid),
          updatedAt: Number(k.updated_at)
        });
      }
    }

    if (scope === "all" || scope === "apps") {
      const apps = hasQuery
        ? (store.db
            .prepare(
              `SELECT id, name, description, category, version, author_id, launch_target, updated_at
               FROM apps
               WHERE status = 'active' AND (lower(name) LIKE ? OR lower(description) LIKE ? OR lower(category) LIKE ?)
               ORDER BY updated_at DESC LIMIT ?`
            )
            .all(pattern, pattern, pattern, limit) as Array<Record<string, unknown>>)
        : (store.db
            .prepare(
              "SELECT id, name, description, category, version, author_id, launch_target, updated_at FROM apps WHERE status = 'active' ORDER BY updated_at DESC LIMIT ?"
            )
            .all(Math.min(limit, 8)) as Array<Record<string, unknown>>);

      for (const a of apps) {
        results.push({
          kind: "app",
          id: String(a.id),
          title: String(a.name),
          subtitle: `App v${String(a.version)} · ${String(a.category)}`,
          snippet: String(a.description),
          ownerId: String(a.author_id),
          url: String(a.launch_target || ""),
          category: String(a.category),
          verified: true,
          updatedAt: Number(a.updated_at)
        });
      }
    }

    if (scope === "all" || scope === "files") {
      const files = hasQuery
        ? (store.db
            .prepare(
              `SELECT id, cid, name, mime_type, size_bytes, owner_id, created_at
               FROM files
               WHERE owner_id = ? AND (lower(name) LIKE ? OR lower(cid) LIKE ?)
               ORDER BY created_at DESC LIMIT ?`
            )
            .all(req.authUser!.aweId, pattern, pattern, limit) as Array<Record<string, unknown>>)
        : (store.db
            .prepare("SELECT id, cid, name, mime_type, size_bytes, owner_id, created_at FROM files WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?")
            .all(req.authUser!.aweId, Math.min(limit, 6)) as Array<Record<string, unknown>>);

      for (const f of files) {
        results.push({
          kind: "file",
          id: String(f.id),
          title: String(f.name),
          subtitle: `${String(f.mime_type)} · ${(Number(f.size_bytes) / 1024).toFixed(1)} KB`,
          snippet: `CID ${String(f.cid)}`,
          ownerId: String(f.owner_id),
          cid: String(f.cid),
          category: "Storage",
          verified: true,
          updatedAt: Number(f.created_at)
        });
      }
    }

    if (scope === "all" || scope === "nodes") {
      const nodes = hasQuery
        ? (store.db
            .prepare(
              `SELECT node_id, cluster_name, region_bucket, protocol, status, cpu_cores, ram_gb, storage_gb, owner_id, last_heartbeat_at
               FROM nodes
               WHERE lower(cluster_name) LIKE ? OR lower(node_id) LIKE ? OR lower(region_bucket) LIKE ?
               ORDER BY last_heartbeat_at DESC LIMIT ?`
            )
            .all(pattern, pattern, pattern, limit) as Array<Record<string, unknown>>)
        : (store.db
            .prepare(
              "SELECT node_id, cluster_name, region_bucket, protocol, status, cpu_cores, ram_gb, storage_gb, owner_id, last_heartbeat_at FROM nodes ORDER BY last_heartbeat_at DESC LIMIT ?"
            )
            .all(Math.min(limit, 6)) as Array<Record<string, unknown>>);

      for (const n of nodes) {
        results.push({
          kind: "node",
          id: String(n.node_id),
          title: String(n.cluster_name),
          subtitle: `${String(n.status)} · ${String(n.protocol)} · ${String(n.region_bucket)}`,
          snippet: `${Number(n.cpu_cores)} CPU · ${Number(n.ram_gb)} GB RAM · ${Number(n.storage_gb)} GB Disk`,
          ownerId: String(n.owner_id),
          category: "Compute",
          verified: String(n.status) === "online",
          updatedAt: Number(n.last_heartbeat_at)
        });
      }
    }

    if (scope === "all" || scope === "tasks") {
      const tasks = hasQuery
        ? (store.db
            .prepare(
              `SELECT id, title, description, category, creator_id, status, reward_minor, updated_at
               FROM works_tasks
               WHERE lower(title) LIKE ? OR lower(description) LIKE ? OR lower(category) LIKE ?
               ORDER BY updated_at DESC LIMIT ?`
            )
            .all(pattern, pattern, pattern, limit) as Array<Record<string, unknown>>)
        : (store.db
            .prepare(
              "SELECT id, title, description, category, creator_id, status, reward_minor, updated_at FROM works_tasks ORDER BY updated_at DESC LIMIT ?"
            )
            .all(Math.min(limit, 6)) as Array<Record<string, unknown>>);

      for (const t of tasks) {
        results.push({
          kind: "task",
          id: String(t.id),
          title: String(t.title),
          subtitle: `WORKS · ${(Number(t.reward_minor) / 1000).toFixed(2)} ONE · ${String(t.status)}`,
          snippet: String(t.description),
          ownerId: String(t.creator_id),
          category: String(t.category),
          verified: true,
          updatedAt: Number(t.updated_at)
        });
      }
    }

    if (scope === "all" || scope === "social") {
      const posts = hasQuery
        ? (store.db
            .prepare(
              `SELECT id, post_type, title, body, category, author_id, cid, updated_at
               FROM community_posts
               WHERE lower(title) LIKE ? OR lower(body) LIKE ? OR lower(tags_json) LIKE ? OR lower(category) LIKE ?
               ORDER BY updated_at DESC LIMIT ?`
            )
            .all(pattern, pattern, pattern, pattern, limit) as Array<Record<string, unknown>>)
        : (store.db
            .prepare(
              "SELECT id, post_type, title, body, category, author_id, cid, updated_at FROM community_posts ORDER BY updated_at DESC LIMIT ?"
            )
            .all(Math.min(limit, 6)) as Array<Record<string, unknown>>);

      for (const p of posts) {
        results.push({
          kind: "social",
          id: String(p.id),
          title: String(p.title || `${String(p.category)} post`),
          subtitle: `${String(p.post_type) === "forum_thread" ? "Forum Thread" : "Community Post"} · ${String(p.category)}`,
          snippet: String(p.body).slice(0, 180),
          ownerId: String(p.author_id),
          cid: String(p.cid),
          category: String(p.category),
          verified: true,
          updatedAt: Number(p.updated_at)
        });
      }
    }

    if (scope === "all" || scope === "compute") {
      const jobs = hasQuery
        ? (store.db
            .prepare(
              `SELECT id, title, workload, status, requester_id, input_cid, reward_minor, created_at
               FROM compute_jobs
               WHERE lower(title) LIKE ? OR lower(workload) LIKE ? OR lower(input_cid) LIKE ?
               ORDER BY created_at DESC LIMIT ?`
            )
            .all(pattern, pattern, pattern, limit) as Array<Record<string, unknown>>)
        : (store.db
            .prepare(
              "SELECT id, title, workload, status, requester_id, input_cid, reward_minor, created_at FROM compute_jobs ORDER BY created_at DESC LIMIT ?"
            )
            .all(Math.min(limit, 6)) as Array<Record<string, unknown>>);

      for (const j of jobs) {
        results.push({
          kind: "compute",
          id: String(j.id),
          title: String(j.title),
          subtitle: `${String(j.workload)} · ${String(j.status)} · ${(Number(j.reward_minor) / 1000).toFixed(2)} ONE`,
          snippet: `Input CID ${String(j.input_cid)}`,
          ownerId: String(j.requester_id),
          cid: String(j.input_cid),
          category: "Compute",
          verified: String(j.status) === "completed",
          updatedAt: Number(j.created_at)
        });
      }
    }

    results.sort((a, b) => b.updatedAt - a.updatedAt);

    res.json({
      query: rawQ,
      scope,
      total: results.length,
      results: results.slice(0, limit)
    });
  });

  // =========================================================================
  // 2. Decentralized Knowledge Network (CID-verified, versioned, append-only revisions)
  // =========================================================================
  app.get("/api/knowledge", requireAuth, (req, res) => {
    const category = typeof req.query.category === "string" ? req.query.category : "";
    const q = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";
    let rows: Array<Record<string, unknown>>;

    if (category && category !== "All") {
      rows = q
        ? (store.db
            .prepare(
              `SELECT k.*, i.alias AS author_alias
               FROM knowledge_entries k JOIN identities i ON i.awe_id = k.author_id
               WHERE k.category = ? AND (lower(k.title) LIKE ? OR lower(k.summary) LIKE ? OR lower(k.body) LIKE ?)
               ORDER BY k.updated_at DESC LIMIT 100`
            )
            .all(category, `%${q}%`, `%${q}%`, `%${q}%`) as Array<Record<string, unknown>>)
        : (store.db
            .prepare(
              `SELECT k.*, i.alias AS author_alias
               FROM knowledge_entries k JOIN identities i ON i.awe_id = k.author_id
               WHERE k.category = ? ORDER BY k.updated_at DESC LIMIT 100`
            )
            .all(category) as Array<Record<string, unknown>>);
    } else {
      rows = q
        ? (store.db
            .prepare(
              `SELECT k.*, i.alias AS author_alias
               FROM knowledge_entries k JOIN identities i ON i.awe_id = k.author_id
               WHERE lower(k.title) LIKE ? OR lower(k.summary) LIKE ? OR lower(k.body) LIKE ?
               ORDER BY k.updated_at DESC LIMIT 100`
            )
            .all(`%${q}%`, `%${q}%`, `%${q}%`) as Array<Record<string, unknown>>)
        : (store.db
            .prepare(
              `SELECT k.*, i.alias AS author_alias
               FROM knowledge_entries k JOIN identities i ON i.awe_id = k.author_id
               ORDER BY k.updated_at DESC LIMIT 100`
            )
            .all() as Array<Record<string, unknown>>);
    }

    res.json({
      categories: KNOWLEDGE_CATEGORIES,
      entries: rows.map(r => ({
        id: String(r.id),
        slug: String(r.slug),
        title: String(r.title),
        summary: String(r.summary),
        body: String(r.body),
        category: String(r.category),
        license: String(r.license),
        tags: JSON.parse(String(r.tags_json || "[]")) as string[],
        authorId: String(r.author_id),
        authorAlias: String(r.author_alias || "Operator"),
        cid: String(r.cid),
        version: Number(r.version),
        createdAt: Number(r.created_at),
        updatedAt: Number(r.updated_at)
      }))
    });
  });

  app.get("/api/knowledge/:id", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const row = store.db
      .prepare(
        `SELECT k.*, i.alias AS author_alias
         FROM knowledge_entries k JOIN identities i ON i.awe_id = k.author_id
         WHERE k.id = ? OR k.slug = ?`
      )
      .get(id, id) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    const revs = store.db
      .prepare("SELECT id, version, title, cid, editor_id, created_at FROM knowledge_revisions WHERE entry_id = ? ORDER BY version DESC")
      .all(String(row.id)) as Array<Record<string, unknown>>;
    res.json({
      entry: {
        id: String(row.id),
        slug: String(row.slug),
        title: String(row.title),
        summary: String(row.summary),
        body: String(row.body),
        category: String(row.category),
        license: String(row.license),
        tags: JSON.parse(String(row.tags_json || "[]")) as string[],
        authorId: String(row.author_id),
        authorAlias: String(row.author_alias || "Operator"),
        cid: String(row.cid),
        version: Number(row.version),
        createdAt: Number(row.created_at),
        updatedAt: Number(row.updated_at)
      },
      revisions: revs.map(v => ({
        id: String(v.id),
        version: Number(v.version),
        title: String(v.title),
        cid: String(v.cid),
        editorId: String(v.editor_id),
        createdAt: Number(v.created_at)
      }))
    });
  });

  app.post("/api/knowledge", requireAuth, (req, res) => {
    const parsed = z
      .object({
        title: z.string().trim().min(3).max(160),
        summary: z.string().trim().max(500).optional().default(""),
        body: z.string().trim().min(10).max(200_000),
        category: z.enum(KNOWLEDGE_CATEGORIES).default("Encyclopedia"),
        license: z.string().trim().min(2).max(64).default("CC-BY-4.0"),
        tags: z.array(z.string().trim().min(1).max(32)).max(12).optional().default([])
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", details: parsed.error.flatten() });
      return;
    }

    const id = `knw_${crypto.randomBytes(6).toString("hex")}`;
    const slug = `${slugifyTitle(parsed.data.title)}-${id.slice(-4)}`;
    const cid = computeKnowledgeCid(parsed.data.title, parsed.data.body, parsed.data.category, parsed.data.license);
    const now = Date.now();

    store.withTransaction(() => {
      store.db
        .prepare(
          `INSERT INTO knowledge_entries(id, slug, title, summary, body, category, license, tags_json, author_id, cid, version, created_at, updated_at)
           VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
        )
        .run(
          id,
          slug,
          parsed.data.title,
          parsed.data.summary,
          parsed.data.body,
          parsed.data.category,
          parsed.data.license,
          JSON.stringify(parsed.data.tags),
          req.authUser!.aweId,
          cid,
          now,
          now
        );

      store.db
        .prepare(
          `INSERT INTO knowledge_revisions(id, entry_id, version, title, body, cid, editor_id, created_at)
           VALUES(?, ?, 1, ?, ?, ?, ?, ?)`
        )
        .run(`krev_${crypto.randomBytes(6).toString("hex")}`, id, parsed.data.title, parsed.data.body, cid, req.authUser!.aweId, now);
    });

    store.audit(req.authUser!.aweId, "knowledge.published", "knowledge", id, { category: parsed.data.category, cid });
    res.status(201).json({ ok: true, id, slug, cid, version: 1 });
  });

  app.put("/api/knowledge/:id", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const existing = store.db
      .prepare("SELECT * FROM knowledge_entries WHERE id = ?")
      .get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (String(existing.author_id) !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden", message: "Only the author or single Founder may publish a new revision." });
      return;
    }

    const parsed = z
      .object({
        title: z.string().trim().min(3).max(160),
        summary: z.string().trim().max(500).optional().default(""),
        body: z.string().trim().min(10).max(200_000),
        category: z.enum(KNOWLEDGE_CATEGORIES).optional(),
        license: z.string().trim().min(2).max(64).optional(),
        tags: z.array(z.string().trim().min(1).max(32)).max(12).optional()
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", details: parsed.error.flatten() });
      return;
    }

    const nextCategory = parsed.data.category ?? String(existing.category);
    const nextLicense = parsed.data.license ?? String(existing.license);
    const nextTags = parsed.data.tags ? JSON.stringify(parsed.data.tags) : String(existing.tags_json || "[]");
    const nextVersion = Number(existing.version) + 1;
    const cid = computeKnowledgeCid(parsed.data.title, parsed.data.body, nextCategory, nextLicense);
    const now = Date.now();

    store.withTransaction(() => {
      store.db
        .prepare(
          `UPDATE knowledge_entries
           SET title = ?, summary = ?, body = ?, category = ?, license = ?, tags_json = ?, cid = ?, version = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(parsed.data.title, parsed.data.summary, parsed.data.body, nextCategory, nextLicense, nextTags, cid, nextVersion, now, id);

      store.db
        .prepare(
          `INSERT INTO knowledge_revisions(id, entry_id, version, title, body, cid, editor_id, created_at)
           VALUES(?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(`krev_${crypto.randomBytes(6).toString("hex")}`, id, nextVersion, parsed.data.title, parsed.data.body, cid, req.authUser!.aweId, now);
    });

    store.audit(req.authUser!.aweId, "knowledge.updated", "knowledge", id, { version: nextVersion, cid });
    res.json({ ok: true, id, cid, version: nextVersion });
  });

  app.get("/api/knowledge/:id/verify", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const row = store.db.prepare("SELECT * FROM knowledge_entries WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    const recomputed = computeKnowledgeCid(
      String(row.title),
      String(row.body),
      String(row.category),
      String(row.license)
    );
    res.json({
      id,
      version: Number(row.version),
      storedCid: String(row.cid),
      recomputedCid: recomputed,
      valid: recomputed === String(row.cid)
    });
  });

  // =========================================================================
  // 3. Website Analytics & Cryptographic Ownership Verification
  // =========================================================================
  app.post("/api/sites/:domain/visit", requireAuth, (req, res) => {
    const domain = String(req.params.domain).toLowerCase();
    const site = store.db.prepare("SELECT domain FROM sites WHERE lower(domain) = ?").get(domain) as { domain: string } | undefined;
    if (!site) {
      res.status(404).json({ error: "site_not_found" });
      return;
    }
    const dayBucket = new Date().toISOString().slice(0, 10);
    const now = Date.now();
    store.db
      .prepare(
        `INSERT INTO site_analytics(domain, day_bucket, views, unique_visitors, updated_at)
         VALUES(?, ?, 1, 1, ?)
         ON CONFLICT(domain, day_bucket) DO UPDATE SET views = views + 1, updated_at = excluded.updated_at`
      )
      .run(site.domain, dayBucket, now);
    res.json({ ok: true, domain: site.domain, dayBucket });
  });

  app.get("/api/sites/:domain/analytics", requireAuth, (req, res) => {
    const domain = String(req.params.domain).toLowerCase();
    const site = store.db.prepare("SELECT domain, owner_id FROM sites WHERE lower(domain) = ?").get(domain) as
      | { domain: string; owner_id: string }
      | undefined;
    if (!site) {
      res.status(404).json({ error: "site_not_found" });
      return;
    }
    const rows = store.db
      .prepare("SELECT day_bucket, views, unique_visitors, updated_at FROM site_analytics WHERE domain = ? ORDER BY day_bucket DESC LIMIT 30")
      .all(site.domain) as Array<{ day_bucket: string; views: number; unique_visitors: number; updated_at: number }>;
    const totalViews = rows.reduce((sum, r) => sum + Number(r.views), 0);
    res.json({
      domain: site.domain,
      ownerId: site.owner_id,
      totalViews,
      days: rows.map(r => ({
        day: r.day_bucket,
        views: Number(r.views),
        uniqueVisitors: Number(r.unique_visitors),
        updatedAt: Number(r.updated_at)
      }))
    });
  });

  app.get("/api/sites/:domain/verify-ownership", requireAuth, (req, res) => {
    const domain = String(req.params.domain).toLowerCase();
    const site = store.db
      .prepare(
        `SELECT s.domain, s.owner_id, s.cid, s.html, s.updated_at, i.alias, i.fingerprint
         FROM sites s JOIN identities i ON i.awe_id = s.owner_id
         WHERE lower(s.domain) = ?`
      )
      .get(domain) as Record<string, unknown> | undefined;
    if (!site) {
      res.status(404).json({ error: "site_not_found" });
      return;
    }
    const htmlHash = sha256Hex(String(site.html || ""));
    const storedCid = String(site.cid);
    const expectedCid = `cid:sha256:${htmlHash.slice(0, 32)}`;
    const verified = storedCid === expectedCid;
    res.json({
      verified,
      domain: String(site.domain),
      ownerId: String(site.owner_id),
      ownerAlias: String(site.alias),
      ownerFingerprint: String(site.fingerprint),
      storedCid,
      expectedCid,
      contentSha256: htmlHash,
      updatedAt: Number(site.updated_at)
    });
  });

  // =========================================================================
  // 4. Peer Reputation & Abuse Reporting
  // =========================================================================
  app.get("/api/security/reputation", requireAuth, (req, res) => {
    const targetType = typeof req.query.targetType === "string" ? req.query.targetType : "";
    const targetId = typeof req.query.targetId === "string" ? req.query.targetId : "";

    const rows =
      targetType && targetId
        ? (store.db
            .prepare(
              `SELECT target_type, target_id,
                 SUM(CASE WHEN signal = 'positive' THEN 1 ELSE 0 END) AS positive,
                 SUM(CASE WHEN signal IN ('spam', 'malicious', 'downtime') THEN 1 ELSE 0 END) AS negative,
                 COUNT(*) AS total
               FROM peer_reputation_reports
               WHERE target_type = ? AND target_id = ?
               GROUP BY target_type, target_id`
            )
            .all(targetType, targetId) as Array<Record<string, unknown>>)
        : (store.db
            .prepare(
              `SELECT target_type, target_id,
                 SUM(CASE WHEN signal = 'positive' THEN 1 ELSE 0 END) AS positive,
                 SUM(CASE WHEN signal IN ('spam', 'malicious', 'downtime') THEN 1 ELSE 0 END) AS negative,
                 COUNT(*) AS total
               FROM peer_reputation_reports
               GROUP BY target_type, target_id
               ORDER BY total DESC LIMIT 50`
            )
            .all() as Array<Record<string, unknown>>);

    res.json({
      entries: rows.map(r => {
        const pos = Number(r.positive || 0);
        const neg = Number(r.negative || 0);
        return {
          targetType: String(r.target_type),
          targetId: String(r.target_id),
          positive: pos,
          negative: neg,
          totalReports: Number(r.total || 0),
          trustScore: Math.max(0, Math.min(100, 100 + pos * 5 - neg * 15))
        };
      })
    });
  });

  app.post("/api/security/reputation/report", requireAuth, (req, res) => {
    const parsed = z
      .object({
        targetType: z.enum(["node", "identity", "site"]),
        targetId: z.string().trim().min(2).max(100),
        signal: z.enum(["positive", "spam", "malicious", "downtime"]),
        reason: z.string().trim().max(400).optional().default("")
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", details: parsed.error.flatten() });
      return;
    }
    if (parsed.data.targetType === "identity" && parsed.data.targetId === req.authUser!.aweId) {
      res.status(400).json({ error: "self_report_blocked", message: "You cannot submit reputation reports for your own identity." });
      return;
    }
    const id = `rep_${crypto.randomBytes(6).toString("hex")}`;
    store.db
      .prepare(
        `INSERT INTO peer_reputation_reports(id, target_type, target_id, reporter_id, signal, reason, created_at)
         VALUES(?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, parsed.data.targetType, parsed.data.targetId, req.authUser!.aweId, parsed.data.signal, parsed.data.reason, Date.now());
    store.audit(req.authUser!.aweId, "reputation.reported", parsed.data.targetType, parsed.data.targetId, {
      signal: parsed.data.signal
    });
    res.status(201).json({ ok: true, id });
  });
}
