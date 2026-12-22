import crypto from "node:crypto";
import type { Express, RequestHandler } from "express";
import { z } from "zod";
import { sha256Hex } from "./crypto.ts";
import type { AwenetDatabase } from "./db.ts";
import { validateAndNormalizeAwenetDomain } from "./ecosystem.ts";

const SnapshotSchema = z.object({
  note: z.string().trim().max(240).optional().default("Manual snapshot")
});

const ImportSiteSchema = z.object({
  domain: z.string().trim().min(2).max(96),
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(400).optional().default(""),
  category: z.string().trim().max(48).optional().default("General"),
  html: z.string().min(1).max(200_000),
  note: z.string().trim().max(240).optional().default("Imported portable site backup")
});

export function registerWebOps(app: Express, store: AwenetDatabase, requireAuth: RequestHandler) {
  // Decentralized DNS-like Resolution Record (public)
  app.get("/api/dns/resolve/:domain", (req, res) => {
    const rawDomain = String(req.params.domain || "").toLowerCase();
    const check = validateAndNormalizeAwenetDomain(rawDomain);
    if (!check.ok) {
      res.status(400).json({ resolved: false, error: check.code, message: check.message });
      return;
    }
    const site = store.db
      .prepare(
        `SELECT s.domain, s.owner_id, s.title, s.category, s.cid, s.tld, s.updated_at,
                i.alias AS owner_alias, i.uid AS owner_uid, i.fingerprint AS owner_fingerprint
         FROM sites s
         JOIN identities i ON i.awe_id = s.owner_id
         WHERE lower(s.domain) = ?`
      )
      .get(check.domain) as Record<string, unknown> | undefined;

    if (!site) {
      res.status(404).json({ resolved: false, domain: check.domain, error: "record_not_found" });
      return;
    }

    const verRow = store.db
      .prepare("SELECT COALESCE(MAX(version), 0) AS latest_version, COUNT(*) AS snapshots FROM site_versions WHERE domain = ?")
      .get(String(site.domain)) as { latest_version: number; snapshots: number };
    const subRow = store.db
      .prepare("SELECT COUNT(*) AS subscribers FROM site_subscriptions WHERE domain = ?")
      .get(String(site.domain)) as { subscribers: number };
    const analyticsRow = store.db
      .prepare("SELECT COALESCE(SUM(views), 0) AS total_views FROM site_analytics WHERE domain = ?")
      .get(String(site.domain)) as { total_views: number };

    res.json({
      resolved: true,
      protocol: "awe://",
      domain: String(site.domain),
      tld: String(site.tld || check.tld),
      title: String(site.title),
      category: String(site.category),
      ownerId: String(site.owner_id),
      ownerAlias: String(site.owner_alias),
      ownerUid: site.owner_uid ? String(site.owner_uid) : null,
      ownerFingerprint: String(site.owner_fingerprint),
      activeCid: String(site.cid),
      latestVersion: Number(verRow.latest_version || 0),
      snapshotsCount: Number(verRow.snapshots || 0),
      subscribersCount: Number(subRow.subscribers || 0),
      totalViews: Number(analyticsRow.total_views || 0),
      updatedAt: Number(site.updated_at)
    });
  });

  // List immutable site version snapshots
  app.get("/api/sites/:domain/versions", requireAuth, (req, res) => {
    const domain = String(req.params.domain).toLowerCase();
    const rows = store.db
      .prepare(
        `SELECT v.id, v.domain, v.version, v.title, v.description, v.category, v.cid, v.note, v.author_id, v.created_at,
                length(v.html) AS html_bytes, i.alias AS author_alias
         FROM site_versions v
         JOIN identities i ON i.awe_id = v.author_id
         WHERE lower(v.domain) = ?
         ORDER BY v.version DESC
         LIMIT 50`
      )
      .all(domain) as Array<Record<string, unknown>>;

    res.json({
      domain,
      versions: rows.map(r => ({
        id: String(r.id),
        domain: String(r.domain),
        version: Number(r.version),
        title: String(r.title),
        description: String(r.description || ""),
        category: String(r.category || "General"),
        cid: String(r.cid),
        note: String(r.note || ""),
        authorId: String(r.author_id),
        authorAlias: String(r.author_alias || "Unknown"),
        htmlBytes: Number(r.html_bytes || 0),
        createdAt: Number(r.created_at)
      }))
    });
  });

  // Save an immutable snapshot of the current live site state
  app.post("/api/sites/:domain/versions", requireAuth, (req, res) => {
    const domain = String(req.params.domain).toLowerCase();
    const parsed = SnapshotSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const site = store.db.prepare("SELECT * FROM sites WHERE lower(domain) = ?").get(domain) as Record<string, unknown> | undefined;
    if (!site) {
      res.status(404).json({ error: "site_not_found" });
      return;
    }
    if (String(site.owner_id) !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const last = store.db
      .prepare("SELECT COALESCE(MAX(version), 0) AS max_v FROM site_versions WHERE domain = ?")
      .get(String(site.domain)) as { max_v: number };
    const nextVersion = Number(last.max_v || 0) + 1;
    const id = `sv_${crypto.randomBytes(6).toString("hex")}`;
    const now = Date.now();
    store.db
      .prepare(
        `INSERT INTO site_versions(id, domain, version, title, description, category, html, cid, note, author_id, created_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        String(site.domain),
        nextVersion,
        String(site.title),
        String(site.description || ""),
        String(site.category || "General"),
        String(site.html),
        String(site.cid),
        parsed.data.note,
        req.authUser!.aweId,
        now
      );

    res.status(201).json({
      id,
      domain: String(site.domain),
      version: nextVersion,
      cid: String(site.cid),
      note: parsed.data.note,
      createdAt: now
    });
  });

  // Roll back live site to any immutable historical snapshot
  app.post("/api/sites/:domain/versions/:version/rollback", requireAuth, (req, res) => {
    const domain = String(req.params.domain).toLowerCase();
    const version = Number(req.params.version);
    if (!Number.isInteger(version) || version < 1) {
      res.status(400).json({ error: "invalid_version" });
      return;
    }
    const site = store.db.prepare("SELECT domain, owner_id FROM sites WHERE lower(domain) = ?").get(domain) as
      | { domain: string; owner_id: string }
      | undefined;
    if (!site) {
      res.status(404).json({ error: "site_not_found" });
      return;
    }
    if (site.owner_id !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const snap = store.db
      .prepare("SELECT * FROM site_versions WHERE domain = ? AND version = ?")
      .get(site.domain, version) as Record<string, unknown> | undefined;
    if (!snap) {
      res.status(404).json({ error: "version_not_found" });
      return;
    }
    const now = Date.now();
    store.db
      .prepare("UPDATE sites SET title = ?, description = ?, category = ?, html = ?, cid = ?, updated_at = ? WHERE domain = ?")
      .run(
        String(snap.title),
        String(snap.description || ""),
        String(snap.category || "General"),
        String(snap.html),
        String(snap.cid),
        now,
        site.domain
      );
    store.audit(req.authUser!.aweId, "site.rolled_back", "site", site.domain, { toVersion: version, cid: String(snap.cid) });
    res.json({ ok: true, domain: site.domain, rolledBackTo: version, cid: String(snap.cid), updatedAt: now });
  });

  // Portable backup export (for site migration across AWENET nodes)
  app.get("/api/sites/:domain/export", requireAuth, (req, res) => {
    const domain = String(req.params.domain).toLowerCase();
    const site = store.db.prepare("SELECT * FROM sites WHERE lower(domain) = ?").get(domain) as Record<string, unknown> | undefined;
    if (!site) {
      res.status(404).json({ error: "site_not_found" });
      return;
    }
    if (String(site.owner_id) !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const versions = store.db
      .prepare("SELECT version, title, description, category, cid, note, created_at FROM site_versions WHERE domain = ? ORDER BY version ASC")
      .all(String(site.domain)) as Array<Record<string, unknown>>;
    res.json({
      format: "awenet-site-backup/v1",
      exportedAt: Date.now(),
      site: {
        domain: String(site.domain),
        title: String(site.title),
        description: String(site.description || ""),
        category: String(site.category || "General"),
        tld: String(site.tld || ""),
        html: String(site.html),
        cid: String(site.cid),
        ownerId: String(site.owner_id)
      },
      versionsHistory: versions
    });
  });

  // Import / migrate a site backup into a valid AWENET domain
  app.post("/api/sites/import", requireAuth, (req, res) => {
    const parsed = ImportSiteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", details: parsed.error.flatten() });
      return;
    }
    const check = validateAndNormalizeAwenetDomain(parsed.data.domain);
    if (!check.ok) {
      res.status(400).json({ error: check.code, message: check.message });
      return;
    }
    const existing = store.db.prepare("SELECT owner_id FROM sites WHERE domain = ?").get(check.domain) as
      | { owner_id: string }
      | undefined;
    if (existing && existing.owner_id !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "domain_taken" });
      return;
    }
    const now = Date.now();
    const cid = `cid:sha256:${sha256Hex(parsed.data.html).slice(0, 32)}`;
    store.db
      .prepare(
        `INSERT INTO sites(domain, owner_id, title, description, category, html, cid, tld, created_at, updated_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(domain) DO UPDATE SET
           title = excluded.title, description = excluded.description, category = excluded.category,
           html = excluded.html, cid = excluded.cid, tld = excluded.tld, updated_at = excluded.updated_at`
      )
      .run(
        check.domain,
        req.authUser!.aweId,
        parsed.data.title,
        parsed.data.description,
        parsed.data.category,
        parsed.data.html,
        cid,
        check.tld,
        now,
        now
      );

    const last = store.db
      .prepare("SELECT COALESCE(MAX(version), 0) AS max_v FROM site_versions WHERE domain = ?")
      .get(check.domain) as { max_v: number };
    const nextVersion = Number(last.max_v || 0) + 1;
    const svId = `sv_${crypto.randomBytes(6).toString("hex")}`;
    store.db
      .prepare(
        `INSERT INTO site_versions(id, domain, version, title, description, category, html, cid, note, author_id, created_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        svId,
        check.domain,
        nextVersion,
        parsed.data.title,
        parsed.data.description,
        parsed.data.category,
        parsed.data.html,
        cid,
        parsed.data.note,
        req.authUser!.aweId,
        now
      );

    res.status(existing ? 200 : 201).json({
      ok: true,
      domain: check.domain,
      version: nextVersion,
      cid,
      snapshotId: svId
    });
  });

  // Website subscriptions
  app.get("/api/sites/subscriptions", requireAuth, (req, res) => {
    const rows = store.db
      .prepare(
        `SELECT s.domain, s.title, s.category, s.cid, s.updated_at, sub.created_at AS subscribed_at
         FROM site_subscriptions sub
         JOIN sites s ON s.domain = sub.domain
         WHERE sub.subscriber_id = ?
         ORDER BY sub.created_at DESC`
      )
      .all(req.authUser!.aweId) as Array<Record<string, unknown>>;
    res.json({
      subscriptions: rows.map(r => ({
        domain: String(r.domain),
        title: String(r.title),
        category: String(r.category),
        cid: String(r.cid),
        updatedAt: Number(r.updated_at),
        subscribedAt: Number(r.subscribed_at)
      }))
    });
  });

  app.post("/api/sites/:domain/subscribe", requireAuth, (req, res) => {
    const domain = String(req.params.domain).toLowerCase();
    const site = store.db.prepare("SELECT domain FROM sites WHERE lower(domain) = ?").get(domain) as { domain: string } | undefined;
    if (!site) {
      res.status(404).json({ error: "site_not_found" });
      return;
    }
    store.db
      .prepare("INSERT OR IGNORE INTO site_subscriptions(domain, subscriber_id, created_at) VALUES(?, ?, ?)")
      .run(site.domain, req.authUser!.aweId, Date.now());
    res.json({ ok: true, subscribed: true, domain: site.domain });
  });

  app.delete("/api/sites/:domain/subscribe", requireAuth, (req, res) => {
    const domain = String(req.params.domain).toLowerCase();
    store.db
      .prepare("DELETE FROM site_subscriptions WHERE lower(domain) = ? AND subscriber_id = ?")
      .run(domain, req.authUser!.aweId);
    res.json({ ok: true, subscribed: false, domain });
  });
}
