import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Express, RequestHandler } from "express";
import { z } from "zod";
import { sha256Hex } from "./crypto.ts";
import type { AwenetDatabase } from "./db.ts";

export function registerDeveloperEcosystem(
  app: Express,
  store: AwenetDatabase,
  requireAuth: RequestHandler
) {
  // =========================================================================
  // 1. Live Developer Overview Stats (Zero mock numbers)
  // =========================================================================
  app.get("/api/developer/overview", requireAuth, (req, res) => {
    const aweId = req.authUser!.aweId;
    const isFounder = req.authUser!.role === "founder";
    const count = (sql: string, ...args: (string | number)[]) =>
      Number((store.db.prepare(sql).get(...args) as { c: number } | undefined)?.c || 0);

    res.json({
      projects: isFounder
        ? count("SELECT COUNT(*) AS c FROM developer_projects")
        : count("SELECT COUNT(*) AS c FROM developer_projects WHERE owner_id = ?", aweId),
      apiKeys: count("SELECT COUNT(*) AS c FROM developer_api_keys WHERE owner_id = ? AND revoked_at IS NULL", aweId),
      sites: isFounder ? count("SELECT COUNT(*) AS c FROM sites") : count("SELECT COUNT(*) AS c FROM sites WHERE owner_id = ?", aweId),
      apps: isFounder ? count("SELECT COUNT(*) AS c FROM apps") : count("SELECT COUNT(*) AS c FROM apps WHERE author_id = ?", aweId),
      bots: isFounder ? count("SELECT COUNT(*) AS c FROM chat_bots") : count("SELECT COUNT(*) AS c FROM chat_bots WHERE owner_id = ?", aweId),
      merchants: isFounder
        ? count("SELECT COUNT(*) AS c FROM merchant_accounts")
        : count("SELECT COUNT(*) AS c FROM merchant_accounts WHERE owner_id = ?", aweId),
      teams: count(
        "SELECT COUNT(*) AS c FROM teams WHERE owner_id = ? OR EXISTS(SELECT 1 FROM team_members tm WHERE tm.team_id = teams.id AND tm.awe_id = ?)",
        aweId,
        aweId
      ),
      computeJobs: count("SELECT COUNT(*) AS c FROM compute_jobs WHERE requester_id = ?", aweId)
    });
  });

  // =========================================================================
  // 2. Developer Projects (Git repo, branch, runtime, deployment status)
  // =========================================================================
  app.get("/api/developer/projects", requireAuth, (req, res) => {
    const rows =
      req.authUser!.role === "founder"
        ? (store.db.prepare("SELECT * FROM developer_projects ORDER BY updated_at DESC LIMIT 80").all() as Array<Record<string, unknown>>)
        : (store.db
            .prepare("SELECT * FROM developer_projects WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 80")
            .all(req.authUser!.aweId) as Array<Record<string, unknown>>);
    res.json({
      projects: rows.map(p => ({
        id: String(p.id),
        ownerId: String(p.owner_id),
        name: String(p.name),
        repoUrl: String(p.repo_url),
        branch: String(p.branch),
        runtime: String(p.runtime),
        deployDomain: String(p.deploy_domain),
        status: String(p.status),
        lastCommit: String(p.last_commit),
        description: String(p.description),
        updatedAt: Number(p.updated_at),
        createdAt: Number(p.created_at)
      }))
    });
  });

  app.post("/api/developer/projects", requireAuth, (req, res) => {
    const parsed = z
      .object({
        name: z.string().trim().min(2).max(80),
        repoUrl: z.string().trim().max(240).optional().default(""),
        branch: z.string().trim().max(64).optional().default("main"),
        runtime: z.enum(["web", "node", "rust", "python", "android", "desktop"]).default("web"),
        deployDomain: z.string().trim().max(120).optional().default(""),
        description: z.string().trim().max(400).optional().default("")
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const id = `prj_${crypto.randomBytes(6).toString("hex")}`;
    const now = Date.now();
    store.db
      .prepare(
        `INSERT INTO developer_projects(id, owner_id, name, repo_url, branch, runtime, deploy_domain, status, description, updated_at, created_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`
      )
      .run(
        id,
        req.authUser!.aweId,
        parsed.data.name,
        parsed.data.repoUrl,
        parsed.data.branch,
        parsed.data.runtime,
        parsed.data.deployDomain,
        parsed.data.description,
        now,
        now
      );
    res.status(201).json({ ok: true, id });
  });

  app.patch("/api/developer/projects/:id", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const cur = store.db.prepare("SELECT * FROM developer_projects WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!cur) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (String(cur.owner_id) !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const parsed = z
      .object({
        status: z.enum(["active", "building", "deployed", "paused"]).optional(),
        branch: z.string().trim().max(64).optional(),
        deployDomain: z.string().trim().max(120).optional(),
        lastCommit: z.string().trim().max(80).optional()
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    store.db
      .prepare("UPDATE developer_projects SET status = ?, branch = ?, deploy_domain = ?, last_commit = ?, updated_at = ? WHERE id = ?")
      .run(
        parsed.data.status ?? String(cur.status),
        parsed.data.branch ?? String(cur.branch),
        parsed.data.deployDomain ?? String(cur.deploy_domain),
        parsed.data.lastCommit ?? String(cur.last_commit),
        Date.now(),
        id
      );
    res.json({ ok: true });
  });

  app.delete("/api/developer/projects/:id", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const info = store.db
      .prepare("DELETE FROM developer_projects WHERE id = ? AND (owner_id = ? OR ? = 'founder')")
      .run(id, req.authUser!.aweId, req.authUser!.role);
    if (!info.changes) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.json({ ok: true });
  });

  // =========================================================================
  // 3. Developer API Keys (SHA-256 hashed, prefix-only display, revocable)
  // =========================================================================
  app.get("/api/developer/api-keys", requireAuth, (req, res) => {
    const rows = store.db
      .prepare(
        `SELECT id, label, key_prefix, scopes_json, rate_limit_per_min, usage_count, last_used_at, revoked_at, created_at
         FROM developer_api_keys WHERE owner_id = ? ORDER BY created_at DESC`
      )
      .all(req.authUser!.aweId) as Array<Record<string, unknown>>;
    res.json({
      keys: rows.map(k => ({
        id: String(k.id),
        label: String(k.label),
        keyPrefix: String(k.key_prefix),
        scopes: JSON.parse(String(k.scopes_json || '["read"]')),
        rateLimitPerMin: Number(k.rate_limit_per_min),
        usageCount: Number(k.usage_count),
        lastUsedAt: k.last_used_at ? Number(k.last_used_at) : null,
        revokedAt: k.revoked_at ? Number(k.revoked_at) : null,
        createdAt: Number(k.created_at)
      }))
    });
  });

  app.post("/api/developer/api-keys", requireAuth, (req, res) => {
    const parsed = z
      .object({
        label: z.string().trim().min(2).max(64),
        scopes: z.array(z.enum(["read", "write", "bots", "sites", "payments", "compute"])).min(1).max(6).default(["read"]),
        rateLimitPerMin: z.number().int().min(1).max(1000).default(60)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const id = `key_${crypto.randomBytes(6).toString("hex")}`;
    const rawKey = `awe_dev_${crypto.randomBytes(20).toString("base64url")}`;
    store.db
      .prepare(
        `INSERT INTO developer_api_keys(id, owner_id, label, key_prefix, key_hash, scopes_json, rate_limit_per_min, created_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        req.authUser!.aweId,
        parsed.data.label,
        rawKey.slice(0, 14),
        sha256Hex(rawKey),
        JSON.stringify(parsed.data.scopes),
        parsed.data.rateLimitPerMin,
        Date.now()
      );
    res.status(201).json({
      ok: true,
      id,
      keyPrefix: rawKey.slice(0, 14),
      oneTimeApiKey: rawKey,
      warning: "Save this API key now — only its SHA-256 hash is stored."
    });
  });

  app.delete("/api/developer/api-keys/:id", requireAuth, (req, res) => {
    const info = store.db
      .prepare("UPDATE developer_api_keys SET revoked_at = ? WHERE id = ? AND owner_id = ? AND revoked_at IS NULL")
      .run(Date.now(), String(req.params.id), req.authUser!.aweId);
    if (!info.changes) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.json({ ok: true });
  });

  // =========================================================================
  // 4. Real OpenAPI 3.1 Specification & GitHub Actions Workflow Inventory
  // =========================================================================
  app.get("/api/developer/workflows", requireAuth, (_req, res) => {
    const wfDir = path.join(process.cwd(), ".github", "workflows");
    try {
      const files = fs
        .readdirSync(wfDir)
        .filter(f => f.endsWith(".yml") || f.endsWith(".yaml"))
        .sort()
        .map(file => {
          const content = fs.readFileSync(path.join(wfDir, file), "utf8");
          const nameMatch = content.match(/^name:\s*(.+)$/m);
          const platforms: string[] = [];
          if (/android/i.test(file + content)) platforms.push("Android");
          if (/windows/i.test(content)) platforms.push("Windows");
          if (/ubuntu|linux/i.test(content)) platforms.push("Linux");
          if (/macos/i.test(content)) platforms.push("macOS");
          return {
            file,
            name: nameMatch ? nameMatch[1].trim() : file,
            platforms: Array.from(new Set(platforms)),
            sizeBytes: Buffer.byteLength(content, "utf8")
          };
        });
      res.json({ workflows: files });
    } catch {
      res.json({ workflows: [] });
    }
  });

  app.get("/api/developer/openapi.json", (_req, res) => {
    res.json({
      openapi: "3.1.0",
      info: {
        title: "AWENET Universal Network & Developer API",
        version: "1.0.0",
        description:
          "Live OpenAPI 3.1 specification for AWENET identity, Messenger, Bots, WebRTC Calls, Multi-server Storage, Sites/DNS, Compute Jobs, PQC Security Center, ONECOIN Payments, and Developer tools."
      },
      paths: {
        "/api/health": { get: { summary: "Backend health & live counts" } },
        "/api/auth/challenge": { post: { summary: "Issue single-use cryptographic auth nonce" } },
        "/api/auth/register": { post: { summary: "Register self-sovereign AWE-ID" } },
        "/api/auth/recovery-login": { post: { summary: "One-time scrypt recovery code login" } },
        "/api/auth/qr/challenge": { post: { summary: "Create QR device pairing challenge" } },
        "/api/messenger/discover": { get: { summary: "Discover public channels and communities" } },
        "/api/messenger/channels/{id}/polls": { post: { summary: "Create live poll in channel" } },
        "/api/messenger/channels/{id}/calls": { post: { summary: "Start WebRTC call session with join link" } },
        "/api/messenger/channels/{id}/replication": { get: { summary: "Inspect node-backed channel SHA-256 replicas" } },
        "/api/messenger/bots": { post: { summary: "Create bot and issue hashed API token" } },
        "/api/bots/messages": { post: { summary: "Send channel message via X-AWENET-BOT-TOKEN" } },
        "/api/files/{id}/share-link": { post: { summary: "Create expiring download link for file" } },
        "/api/pqc/registry": { get: { summary: "NIST FIPS 203/204/205 PQC algorithm registry" } },
        "/api/pqc/self-test": { post: { summary: "Execute live ML-KEM, ML-DSA, SLH-DSA & Hybrid tests" } },
        "/api/genesis/verify": { post: { summary: "Verify Hybrid-signed Genesis Authority manifest" } },
        "/api/payments/intents": { post: { summary: "Create idempotent ONECOIN checkout (1-5% fee preview)" } },
        "/api/payments/intents/{id}/pay": { post: { summary: "Settle payment atomically (locally_verified)" } },
        "/api/payments/intents/{id}/verify": { post: { summary: "Authoritative server-side payment verification" } },
        "/api/developer/projects": { get: { summary: "List developer projects" }, post: { summary: "Create developer project" } },
        "/api/developer/api-keys": { get: { summary: "List hashed API keys" }, post: { summary: "Create API key" } },
        "/api/developer/workflows": { get: { summary: "List real GitHub Actions CI/CD workflows" } },
        "/api/developer/openapi.json": { get: { summary: "This OpenAPI 3.1 document" } }
      }
    });
  });
}
