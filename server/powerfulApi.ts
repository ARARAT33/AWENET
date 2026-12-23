import crypto from "node:crypto";
import net from "node:net";
import type { Express, NextFunction, Request, Response, RequestHandler } from "express";
import { z } from "zod";
import type { AwenetDatabase } from "./db.ts";
import type { RealtimeHub } from "./ws.ts";

function isDisallowedHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!h) return true;
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (h === "metadata.google.internal" || h === "169.254.169.254") return true;
  const ipVer = net.isIP(h);
  if (ipVer === 4) {
    const parts = h.split(".").map(Number);
    if (parts[0] === 0 || parts[0] === 10 || parts[0] === 127) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] >= 224) return true;
  } else if (ipVer === 6) {
    if (h === "::1" || h === "::" || h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe80")) return true;
  }
  return false;
}

export function validateWebhookTarget(raw: string): { ok: boolean; kind: "internal" | "external"; normalized: string; error?: string } {
  const val = raw.trim();
  if (val.startsWith("/api/backend/")) {
    if (!/^\/api\/backend\/[a-z0-9][a-z0-9-]{1,62}(\/[a-zA-Z0-9._/-]*)?$/.test(val)) {
      return { ok: false, kind: "internal", normalized: val, error: "Invalid internal backend route format." };
    }
    return { ok: true, kind: "internal", normalized: val };
  }
  let parsed: URL;
  try {
    parsed = new URL(val);
  } catch {
    return { ok: false, kind: "external", normalized: val, error: "URL must be https://... or /api/backend/<slug>/..." };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, kind: "external", normalized: val, error: "Only http://, https://, or /api/backend/* allowed." };
  }
  if (isDisallowedHost(parsed.hostname)) {
    return { ok: false, kind: "external", normalized: val, error: "Private, loopback, and metadata host targets are blocked." };
  }
  return { ok: true, kind: "external", normalized: parsed.toString() };
}

function normalizeRouteGroup(rawPath: string): string {
  const p = rawPath.split("?")[0];
  const segs = p.split("/").filter(Boolean);
  if (segs.length === 0) return "/";
  const out = segs.slice(0, 4).map(s => {
    if (/^(svc_|ngrp_|wh_|brg_|ch_|msg_|usr_|node_|pay_|job_)[a-zA-Z0-9_-]+$/.test(s)) return ":id";
    if (/^[0-9a-f]{12,}$/i.test(s)) return ":hash";
    if (/\.(awe|netx|cloudx|workx|mesh|node|pub|devx|appx|web3x|storex|orgx|edux|mailx|box|one|air|zone)$/i.test(s)) return ":domain";
    return s;
  });
  return `/${out.join("/")}`;
}

function ensurePowerfulApiSchema(store: AwenetDatabase) {
  store.db.exec(`
    CREATE TABLE IF NOT EXISTS api_request_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      method TEXT NOT NULL,
      route_group TEXT NOT NULL,
      status_code INTEGER NOT NULL,
      latency_ms INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_api_req_logs_created ON api_request_logs(created_at DESC);

    CREATE TABLE IF NOT EXISTS api_webhooks (
      id TEXT PRIMARY KEY NOT NULL,
      owner_id TEXT NOT NULL,
      name TEXT NOT NULL,
      target_url TEXT NOT NULL,
      target_kind TEXT NOT NULL DEFAULT 'external',
      events_json TEXT NOT NULL DEFAULT '["*"]',
      secret_value TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'paused')),
      deliveries_count INTEGER NOT NULL DEFAULT 0,
      last_status INTEGER,
      last_delivery_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_api_webhooks_owner ON api_webhooks(owner_id);

    CREATE TABLE IF NOT EXISTS api_webhook_deliveries (
      id TEXT PRIMARY KEY NOT NULL,
      webhook_id TEXT NOT NULL,
      event_name TEXT NOT NULL,
      status_code INTEGER NOT NULL,
      latency_ms INTEGER NOT NULL,
      ok INTEGER NOT NULL DEFAULT 0,
      response_preview TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_api_wh_deliv_wh ON api_webhook_deliveries(webhook_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS api_bridges (
      id TEXT PRIMARY KEY NOT NULL,
      owner_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      trigger_event TEXT NOT NULL,
      action_type TEXT NOT NULL CHECK(action_type IN ('backend_kv', 'webhook', 'messenger_alert', 'audit_log')),
      target_ref TEXT NOT NULL DEFAULT '',
      config_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'paused')),
      runs_count INTEGER NOT NULL DEFAULT 0,
      last_status TEXT NOT NULL DEFAULT '',
      last_run_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_api_bridges_owner ON api_bridges(owner_id);

    CREATE TABLE IF NOT EXISTS api_bridge_logs (
      id TEXT PRIMARY KEY NOT NULL,
      bridge_id TEXT NOT NULL,
      trigger_event TEXT NOT NULL,
      ok INTEGER NOT NULL DEFAULT 1,
      latency_ms INTEGER NOT NULL,
      detail_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_api_bridge_logs_brg ON api_bridge_logs(bridge_id, created_at DESC);
  `);
}

export interface TelemetrySummary {
  totalRequests: number;
  avgLatencyMs: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  errorRatePercent: number;
  statusBuckets: { s2xx: number; s3xx: number; s4xx: number; s5xx: number };
  timeline: Array<{ bucket: string; count: number; avgLatencyMs: number; errors: number }>;
  topRoutes: Array<{ route: string; method: string; count: number; avgLatencyMs: number; errorCount: number }>;
}

function computeTelemetrySummary(store: AwenetDatabase): TelemetrySummary {
  const rows = store.db
    .prepare("SELECT method, route_group, status_code, latency_ms, created_at FROM api_request_logs ORDER BY created_at DESC LIMIT 800")
    .all() as Array<{ method: string; route_group: string; status_code: number; latency_ms: number; created_at: number }>;

  const totalRequests = rows.length;
  if (totalRequests === 0) {
    return {
      totalRequests: 0,
      avgLatencyMs: 0,
      p50LatencyMs: 0,
      p95LatencyMs: 0,
      errorRatePercent: 0,
      statusBuckets: { s2xx: 0, s3xx: 0, s4xx: 0, s5xx: 0 },
      timeline: [],
      topRoutes: []
    };
  }

  const latencies = rows.map(r => Number(r.latency_ms || 0)).sort((a, b) => a - b);
  const sumLat = latencies.reduce((s, n) => s + n, 0);
  const avgLatencyMs = Math.round(sumLat / totalRequests);
  const p50LatencyMs = latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.5))];
  const p95LatencyMs = latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95))];

  const buckets = { s2xx: 0, s3xx: 0, s4xx: 0, s5xx: 0 };
  const routeMap = new Map<string, { route: string; method: string; count: number; sumLat: number; errorCount: number }>();
  const timeBuckets = new Map<string, { label: string; ts: number; count: number; sumLat: number; errors: number }>();

  for (const r of rows) {
    const sc = Number(r.status_code);
    if (sc >= 500) buckets.s5xx++;
    else if (sc >= 400) buckets.s4xx++;
    else if (sc >= 300) buckets.s3xx++;
    else buckets.s2xx++;

    const rKey = `${r.method} ${r.route_group}`;
    const rm = routeMap.get(rKey) || { route: r.route_group, method: r.method, count: 0, sumLat: 0, errorCount: 0 };
    rm.count++;
    rm.sumLat += Number(r.latency_ms || 0);
    if (sc >= 400) rm.errorCount++;
    routeMap.set(rKey, rm);

    // 1-minute buckets for crisp real-time chart
    const minuteTs = Math.floor(Number(r.created_at) / 60000) * 60000;
    const label = new Date(minuteTs).toISOString().slice(11, 16);
    const tb = timeBuckets.get(String(minuteTs)) || { label, ts: minuteTs, count: 0, sumLat: 0, errors: 0 };
    tb.count++;
    tb.sumLat += Number(r.latency_ms || 0);
    if (sc >= 400) tb.errors++;
    timeBuckets.set(String(minuteTs), tb);
  }

  const errorRatePercent = Number((((buckets.s4xx + buckets.s5xx) / totalRequests) * 100).toFixed(1));
  const timeline = Array.from(timeBuckets.values())
    .sort((a, b) => a.ts - b.ts)
    .slice(-16)
    .map(b => ({
      bucket: b.label,
      count: b.count,
      avgLatencyMs: Math.round(b.sumLat / Math.max(1, b.count)),
      errors: b.errors
    }));

  const topRoutes = Array.from(routeMap.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 10)
    .map(r => ({
      route: r.route,
      method: r.method,
      count: r.count,
      avgLatencyMs: Math.round(r.sumLat / Math.max(1, r.count)),
      errorCount: r.errorCount
    }));

  return {
    totalRequests,
    avgLatencyMs,
    p50LatencyMs,
    p95LatencyMs,
    errorRatePercent,
    statusBuckets: buckets,
    timeline,
    topRoutes
  };
}

export function registerPowerfulApiTelemetry(app: Express, store: AwenetDatabase) {
  ensurePowerfulApiSchema(store);
  let writeCounter = 0;

  app.use((req: Request, res: Response, next: NextFunction) => {
    const reqPath = req.path || "";
    if (!reqPath.startsWith("/api/")) {
      next();
      return;
    }
    const start = Date.now();
    res.on("finish", () => {
      try {
        const latencyMs = Math.max(1, Date.now() - start);
        store.db
          .prepare("INSERT INTO api_request_logs(method, route_group, status_code, latency_ms, created_at) VALUES(?, ?, ?, ?, ?)")
          .run(req.method.toUpperCase(), normalizeRouteGroup(reqPath), res.statusCode, latencyMs, Date.now());
        writeCounter++;
        if (writeCounter % 150 === 0) {
          store.db
            .prepare(
              "DELETE FROM api_request_logs WHERE id NOT IN (SELECT id FROM api_request_logs ORDER BY id DESC LIMIT 1500)"
            )
            .run();
        }
      } catch {
        // non-blocking telemetry
      }
    });
    next();
  });
}

export function registerPowerfulApiHub(
  app: Express,
  store: AwenetDatabase,
  hub: RealtimeHub,
  requireAuth: RequestHandler,
  requireFounder: RequestHandler
) {
  ensurePowerfulApiSchema(store);

  const deliverWebhook = async (
    wh: Record<string, unknown>,
    eventName: string,
    payloadObj: Record<string, unknown>
  ): Promise<{ id: string; statusCode: number; latencyMs: number; ok: boolean; responsePreview: string }> => {
    const id = `whd_${crypto.randomBytes(6).toString("hex")}`;
    const start = Date.now();
    const targetUrl = String(wh.target_url);
    const targetKind = String(wh.target_kind || "external");
    const secret = String(wh.secret_value);
    const bodyStr = JSON.stringify({ event: eventName, deliveryId: id, timestamp: Date.now(), data: payloadObj });
    const sig = crypto.createHmac("sha256", secret).update(bodyStr).digest("hex");

    let statusCode = 0;
    let ok = false;
    let responsePreview = "";

    try {
      if (targetKind === "internal" && targetUrl.startsWith("/api/backend/")) {
        // Internal zero-egress dispatch directly into matching backend service KV store
        const match = targetUrl.match(/^\/api\/backend\/([a-z0-9-]+)(?:\/(.*))?$/);
        const slug = match?.[1] || "";
        const svc = store.db
          .prepare("SELECT id, status FROM backend_services WHERE slug = ?")
          .get(slug) as { id: string; status: string } | undefined;
        if (!svc) {
          statusCode = 404;
          responsePreview = JSON.stringify({ error: "backend_service_not_found", slug });
        } else if (svc.status !== "running") {
          statusCode = 503;
          responsePreview = JSON.stringify({ error: "backend_service_paused", slug, status: svc.status });
        } else {
          const kvKey = `wh:${eventName}:${id}`.slice(0, 128);
          store.db
            .prepare(
              `INSERT INTO service_kv(service_id, kv_key, kv_value, updated_at) VALUES(?, ?, ?, ?)
               ON CONFLICT(service_id, kv_key) DO UPDATE SET kv_value = excluded.kv_value, updated_at = excluded.updated_at`
            )
            .run(svc.id, kvKey, bodyStr.slice(0, 4000), Date.now());
          store.db
            .prepare("UPDATE backend_services SET runs_count = runs_count + 1, last_invoked_at = ? WHERE id = ?")
            .run(Date.now(), svc.id);
          statusCode = 200;
          ok = true;
          responsePreview = JSON.stringify({ ok: true, storedKey: kvKey, signaturePrefix: sig.slice(0, 12) });
        }
      } else {
        const check = validateWebhookTarget(targetUrl);
        if (!check.ok) {
          statusCode = 400;
          responsePreview = check.error || "Blocked URL";
        } else {
          const ac = new AbortController();
          const timer = setTimeout(() => ac.abort(), 4000);
          try {
            const resp = await fetch(check.normalized, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "User-Agent": "AWENET-Webhook/1.0",
                "X-AWENET-Event": eventName,
                "X-AWENET-Delivery": id,
                "X-AWENET-Signature-256": `sha256=${sig}`
              },
              body: bodyStr,
              signal: ac.signal
            });
            statusCode = resp.status;
            ok = resp.ok;
            responsePreview = (await resp.text()).slice(0, 300);
          } finally {
            clearTimeout(timer);
          }
        }
      }
    } catch (err) {
      statusCode = 502;
      responsePreview = err instanceof Error ? err.message.slice(0, 240) : "Delivery failed";
    }

    const latencyMs = Math.max(1, Date.now() - start);
    const now = Date.now();
    store.db
      .prepare(
        `INSERT INTO api_webhook_deliveries(id, webhook_id, event_name, status_code, latency_ms, ok, response_preview, created_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, String(wh.id), eventName, statusCode, latencyMs, ok ? 1 : 0, responsePreview, now);
    store.db
      .prepare(
        `UPDATE api_webhooks SET deliveries_count = deliveries_count + 1, last_status = ?, last_delivery_at = ?, updated_at = ? WHERE id = ?`
      )
      .run(statusCode, now, now, String(wh.id));

    return { id, statusCode, latencyMs, ok, responsePreview };
  };

  const formatWebhook = (w: Record<string, unknown>) => {
    let events: string[] = ["*"];
    try {
      const p = JSON.parse(String(w.events_json || '["*"]'));
      if (Array.isArray(p)) events = p.map(String);
    } catch {
      events = ["*"];
    }
    const rawSec = String(w.secret_value || "");
    return {
      id: String(w.id),
      ownerId: String(w.owner_id),
      name: String(w.name),
      targetUrl: String(w.target_url),
      targetKind: String(w.target_kind || "external"),
      events,
      secretPreview: rawSec.length > 10 ? `${rawSec.slice(0, 10)}••••` : "••••",
      status: String(w.status),
      deliveriesCount: Number(w.deliveries_count || 0),
      lastStatus: w.last_status != null ? Number(w.last_status) : null,
      lastDeliveryAt: w.last_delivery_at ? Number(w.last_delivery_at) : null,
      createdAt: Number(w.created_at),
      updatedAt: Number(w.updated_at)
    };
  };

  const formatBridge = (b: Record<string, unknown>) => {
    let config: Record<string, unknown> = {};
    try {
      const p = JSON.parse(String(b.config_json || "{}"));
      if (p && typeof p === "object") config = p as Record<string, unknown>;
    } catch {
      config = {};
    }
    return {
      id: String(b.id),
      ownerId: String(b.owner_id),
      name: String(b.name),
      description: String(b.description || ""),
      triggerEvent: String(b.trigger_event),
      actionType: String(b.action_type),
      targetRef: String(b.target_ref || ""),
      config,
      status: String(b.status),
      runsCount: Number(b.runs_count || 0),
      lastStatus: String(b.last_status || ""),
      lastRunAt: b.last_run_at ? Number(b.last_run_at) : null,
      createdAt: Number(b.created_at),
      updatedAt: Number(b.updated_at)
    };
  };

  // =========================================================================
  // 1. Outbound Webhooks CRUD + Signed Live Test Delivery
  // =========================================================================
  app.get("/api/dev/webhooks", requireAuth, (req, res) => {
    const isFounder = req.authUser!.role === "founder";
    const rows = (
      isFounder
        ? store.db.prepare("SELECT * FROM api_webhooks ORDER BY created_at DESC").all()
        : store.db.prepare("SELECT * FROM api_webhooks WHERE owner_id = ? ORDER BY created_at DESC").all(req.authUser!.aweId)
    ) as Array<Record<string, unknown>>;
    res.json({ webhooks: rows.map(formatWebhook) });
  });

  app.post("/api/dev/webhooks", requireAuth, (req, res) => {
    const parsed = z
      .object({
        name: z.string().trim().min(2).max(80),
        targetUrl: z.string().trim().min(3).max(400),
        events: z.array(z.string().trim().min(1).max(60)).min(1).max(20).optional().default(["*"])
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", message: "Provide a webhook name and target URL." });
      return;
    }
    const targetCheck = validateWebhookTarget(parsed.data.targetUrl);
    if (!targetCheck.ok) {
      res.status(400).json({ error: "invalid_target_url", message: targetCheck.error || "Invalid URL." });
      return;
    }
    const id = `wh_${crypto.randomBytes(6).toString("hex")}`;
    const secret = `whsec_${crypto.randomBytes(18).toString("hex")}`;
    const now = Date.now();
    store.db
      .prepare(
        `INSERT INTO api_webhooks(id, owner_id, name, target_url, target_kind, events_json, secret_value, status, deliveries_count, created_at, updated_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, 'active', 0, ?, ?)`
      )
      .run(id, req.authUser!.aweId, parsed.data.name, targetCheck.normalized, targetCheck.kind, JSON.stringify(parsed.data.events), secret, now, now);

    const row = store.db.prepare("SELECT * FROM api_webhooks WHERE id = ?").get(id) as Record<string, unknown>;
    res.status(201).json({ ok: true, webhook: formatWebhook(row), signingSecret: secret });
  });

  app.patch("/api/dev/webhooks/:id", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const existing = store.db.prepare("SELECT * FROM api_webhooks WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: "webhook_not_found" });
      return;
    }
    if (String(existing.owner_id) !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const parsed = z
      .object({
        status: z.enum(["active", "paused"]).optional(),
        name: z.string().trim().min(2).max(80).optional(),
        events: z.array(z.string().trim().min(1).max(60)).min(1).max(20).optional()
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    store.db
      .prepare("UPDATE api_webhooks SET status = ?, name = ?, events_json = ?, updated_at = ? WHERE id = ?")
      .run(
        parsed.data.status ?? String(existing.status),
        parsed.data.name ?? String(existing.name),
        parsed.data.events ? JSON.stringify(parsed.data.events) : String(existing.events_json),
        Date.now(),
        id
      );
    const row = store.db.prepare("SELECT * FROM api_webhooks WHERE id = ?").get(id) as Record<string, unknown>;
    res.json({ ok: true, webhook: formatWebhook(row) });
  });

  app.delete("/api/dev/webhooks/:id", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const existing = store.db.prepare("SELECT owner_id FROM api_webhooks WHERE id = ?").get(id) as { owner_id: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: "webhook_not_found" });
      return;
    }
    if (existing.owner_id !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    store.db.prepare("DELETE FROM api_webhook_deliveries WHERE webhook_id = ?").run(id);
    store.db.prepare("DELETE FROM api_webhooks WHERE id = ?").run(id);
    res.json({ ok: true });
  });

  app.post("/api/dev/webhooks/:id/test", requireAuth, async (req, res) => {
    const id = String(req.params.id);
    const existing = store.db.prepare("SELECT * FROM api_webhooks WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: "webhook_not_found" });
      return;
    }
    if (String(existing.owner_id) !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const eventName = typeof req.body?.event === "string" ? req.body.event.slice(0, 60) : "webhook.ping";
    const delivery = await deliverWebhook(existing, eventName, {
      actor: req.authUser!.aweId,
      message: "Live signed test delivery from AWENET API Hub",
      payload: req.body?.payload && typeof req.body.payload === "object" ? req.body.payload : {}
    });
    res.json({ ok: delivery.ok, delivery });
  });

  app.get("/api/dev/webhooks/:id/deliveries", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const existing = store.db.prepare("SELECT owner_id FROM api_webhooks WHERE id = ?").get(id) as { owner_id: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: "webhook_not_found" });
      return;
    }
    if (existing.owner_id !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const rows = store.db
      .prepare("SELECT * FROM api_webhook_deliveries WHERE webhook_id = ? ORDER BY created_at DESC LIMIT 40")
      .all(id) as Array<Record<string, unknown>>;
    res.json({
      deliveries: rows.map(r => ({
        id: String(r.id),
        eventName: String(r.event_name),
        statusCode: Number(r.status_code),
        latencyMs: Number(r.latency_ms),
        ok: Number(r.ok) === 1,
        responsePreview: String(r.response_preview || ""),
        createdAt: Number(r.created_at)
      }))
    });
  });

  // =========================================================================
  // 2. Real Connection Bridges (Event -> Backend KV / Webhook / Channel / Audit)
  // =========================================================================
  app.get("/api/dev/bridges", requireAuth, (req, res) => {
    const isFounder = req.authUser!.role === "founder";
    const rows = (
      isFounder
        ? store.db.prepare("SELECT * FROM api_bridges ORDER BY created_at DESC").all()
        : store.db.prepare("SELECT * FROM api_bridges WHERE owner_id = ? ORDER BY created_at DESC").all(req.authUser!.aweId)
    ) as Array<Record<string, unknown>>;
    res.json({ bridges: rows.map(formatBridge) });
  });

  app.post("/api/dev/bridges", requireAuth, (req, res) => {
    const parsed = z
      .object({
        name: z.string().trim().min(2).max(80),
        description: z.string().trim().max(260).optional().default(""),
        triggerEvent: z.enum([
          "manual",
          "node.changed",
          "site.published",
          "backend.invoked",
          "webhook.event",
          "schedule.ping"
        ]).default("manual"),
        actionType: z.enum(["backend_kv", "webhook", "messenger_alert", "audit_log"]).default("audit_log"),
        targetRef: z.string().trim().max(120).optional().default(""),
        config: z.record(z.string(), z.unknown()).optional().default({})
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", message: "Provide a valid bridge name, trigger, and action." });
      return;
    }
    const id = `brg_${crypto.randomBytes(6).toString("hex")}`;
    const now = Date.now();
    store.db
      .prepare(
        `INSERT INTO api_bridges(id, owner_id, name, description, trigger_event, action_type, target_ref, config_json, status, runs_count, last_status, created_at, updated_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, 'active', 0, '', ?, ?)`
      )
      .run(
        id,
        req.authUser!.aweId,
        parsed.data.name,
        parsed.data.description,
        parsed.data.triggerEvent,
        parsed.data.actionType,
        parsed.data.targetRef,
        JSON.stringify(parsed.data.config),
        now,
        now
      );
    const row = store.db.prepare("SELECT * FROM api_bridges WHERE id = ?").get(id) as Record<string, unknown>;
    res.status(201).json({ ok: true, bridge: formatBridge(row) });
  });

  app.patch("/api/dev/bridges/:id", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const existing = store.db.prepare("SELECT * FROM api_bridges WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: "bridge_not_found" });
      return;
    }
    if (String(existing.owner_id) !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const parsed = z.object({ status: z.enum(["active", "paused"]) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    store.db.prepare("UPDATE api_bridges SET status = ?, updated_at = ? WHERE id = ?").run(parsed.data.status, Date.now(), id);
    const row = store.db.prepare("SELECT * FROM api_bridges WHERE id = ?").get(id) as Record<string, unknown>;
    res.json({ ok: true, bridge: formatBridge(row) });
  });

  app.delete("/api/dev/bridges/:id", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const existing = store.db.prepare("SELECT owner_id FROM api_bridges WHERE id = ?").get(id) as { owner_id: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: "bridge_not_found" });
      return;
    }
    if (existing.owner_id !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    store.db.prepare("DELETE FROM api_bridge_logs WHERE bridge_id = ?").run(id);
    store.db.prepare("DELETE FROM api_bridges WHERE id = ?").run(id);
    res.json({ ok: true });
  });

  app.post("/api/dev/bridges/:id/trigger", requireAuth, async (req, res) => {
    const id = String(req.params.id);
    const bridge = store.db.prepare("SELECT * FROM api_bridges WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!bridge) {
      res.status(404).json({ error: "bridge_not_found" });
      return;
    }
    if (String(bridge.owner_id) !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    if (String(bridge.status) !== "active") {
      res.status(409).json({ error: "bridge_paused", message: "Bridge is paused." });
      return;
    }

    const start = Date.now();
    const actionType = String(bridge.action_type);
    const targetRef = String(bridge.target_ref || "");
    const payload = req.body?.payload && typeof req.body.payload === "object" ? (req.body.payload as Record<string, unknown>) : { source: "manual" };
    let ok = true;
    let detail: Record<string, unknown> = {};

    if (actionType === "backend_kv") {
      const svc = store.db
        .prepare("SELECT id, slug FROM backend_services WHERE id = ? OR slug = ?")
        .get(targetRef, targetRef) as { id: string; slug: string } | undefined;
      if (!svc) {
        ok = false;
        detail = { error: "backend_service_not_found", targetRef };
      } else {
        const key = `bridge:${id}:${Date.now()}`.slice(0, 128);
        const value = JSON.stringify({ trigger: bridge.trigger_event, payload, by: req.authUser!.aweId, at: Date.now() });
        store.db
          .prepare(
            `INSERT INTO service_kv(service_id, kv_key, kv_value, updated_at) VALUES(?, ?, ?, ?)
             ON CONFLICT(service_id, kv_key) DO UPDATE SET kv_value = excluded.kv_value, updated_at = excluded.updated_at`
          )
          .run(svc.id, key, value, Date.now());
        store.db
          .prepare("UPDATE backend_services SET runs_count = runs_count + 1, last_invoked_at = ? WHERE id = ?")
          .run(Date.now(), svc.id);
        detail = { service: svc.slug, kvKey: key };
      }
    } else if (actionType === "webhook") {
      const wh = store.db.prepare("SELECT * FROM api_webhooks WHERE id = ?").get(targetRef) as Record<string, unknown> | undefined;
      if (!wh) {
        ok = false;
        detail = { error: "webhook_not_found", targetRef };
      } else {
        const delivery = await deliverWebhook(wh, `bridge.${String(bridge.trigger_event)}`, { bridgeId: id, payload });
        ok = delivery.ok;
        detail = { deliveryId: delivery.id, statusCode: delivery.statusCode, latencyMs: delivery.latencyMs };
      }
    } else if (actionType === "messenger_alert") {
      const ch = store.db.prepare("SELECT id, name FROM channels WHERE id = ?").get(targetRef) as { id: string; name: string } | undefined;
      if (!ch) {
        ok = false;
        detail = { error: "channel_not_found", targetRef };
      } else {
        const msgId = `msg_${crypto.randomBytes(6).toString("hex")}`;
        const body = `[Bridge: ${String(bridge.name)}] ${String(bridge.trigger_event)} triggered — ${JSON.stringify(payload).slice(0, 240)}`;
        const now = Date.now();
        store.db
          .prepare(
            `INSERT INTO messages(id, channel_id, sender_id, sender_alias, body, created_at)
             VALUES(?, ?, ?, ?, ?, ?)`
          )
          .run(msgId, ch.id, req.authUser!.aweId, req.authUser!.alias || "Bridge", body, now);
        hub.broadcast("message:new", { channelId: ch.id, id: msgId });
        detail = { channelId: ch.id, channelName: ch.name, messageId: msgId };
      }
    } else {
      store.audit(req.authUser!.aweId, "bridge.triggered", "bridge", id, { trigger: bridge.trigger_event, payload });
      detail = { audited: true, event: String(bridge.trigger_event) };
    }

    const latencyMs = Math.max(1, Date.now() - start);
    const now = Date.now();
    const logId = `blg_${crypto.randomBytes(6).toString("hex")}`;
    store.db
      .prepare(
        `INSERT INTO api_bridge_logs(id, bridge_id, trigger_event, ok, latency_ms, detail_json, created_at)
         VALUES(?, ?, ?, ?, ?, ?, ?)`
      )
      .run(logId, id, String(bridge.trigger_event), ok ? 1 : 0, latencyMs, JSON.stringify(detail), now);
    store.db
      .prepare("UPDATE api_bridges SET runs_count = runs_count + 1, last_status = ?, last_run_at = ?, updated_at = ? WHERE id = ?")
      .run(ok ? "ok" : "error", now, now, id);

    res.status(ok ? 200 : 502).json({ ok, logId, latencyMs, actionType, detail });
  });

  app.get("/api/dev/bridges/:id/logs", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const existing = store.db.prepare("SELECT owner_id FROM api_bridges WHERE id = ?").get(id) as { owner_id: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: "bridge_not_found" });
      return;
    }
    if (existing.owner_id !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const rows = store.db
      .prepare("SELECT * FROM api_bridge_logs WHERE bridge_id = ? ORDER BY created_at DESC LIMIT 30")
      .all(id) as Array<Record<string, unknown>>;
    res.json({
      logs: rows.map(r => {
        let detail: unknown = {};
        try {
          detail = JSON.parse(String(r.detail_json || "{}"));
        } catch {
          detail = {};
        }
        return {
          id: String(r.id),
          triggerEvent: String(r.trigger_event),
          ok: Number(r.ok) === 1,
          latencyMs: Number(r.latency_ms),
          detail,
          createdAt: Number(r.created_at)
        };
      })
    });
  });

  // =========================================================================
  // 3. Unified Batch Query API & Live Relational Topology Graph
  // =========================================================================
  app.post("/api/v1/batch", requireAuth, (req, res) => {
    const parsed = z
      .object({
        queries: z
          .array(
            z.enum(["health", "nodes", "groups", "sites", "services", "webhooks", "bridges", "telemetry", "graph_stats"])
          )
          .min(1)
          .max(10)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", message: "Provide 1-10 valid batch query keys." });
      return;
    }
    const isFounder = req.authUser!.role === "founder";
    const results: Record<string, { ok: boolean; latencyMs: number; data: unknown }> = {};
    for (const q of parsed.data.queries) {
      const t0 = Date.now();
      let data: unknown = null;
      if (q === "health") {
        data = { ok: true, status: "healthy", timestamp: Date.now() };
      } else if (q === "nodes") {
        data = store.db
          .prepare("SELECT node_id, cluster_name, status, region_bucket, COALESCE(network_share_percent, 100) AS share, COALESCE(access_mode, 'public') AS mode FROM nodes WHERE removed_at IS NULL LIMIT 50")
          .all();
      } else if (q === "groups") {
        data = store.db.prepare("SELECT id, name, parent_group_id, visibility FROM node_groups LIMIT 50").all();
      } else if (q === "sites") {
        data = store.db.prepare("SELECT domain, title, category, updated_at FROM sites ORDER BY updated_at DESC LIMIT 50").all();
      } else if (q === "services") {
        data = store.db
          .prepare("SELECT id, name, slug, service_type, status, target_type, target_id, runs_count FROM backend_services LIMIT 50")
          .all();
      } else if (q === "webhooks") {
        const rows = (
          isFounder
            ? store.db.prepare("SELECT * FROM api_webhooks LIMIT 50").all()
            : store.db.prepare("SELECT * FROM api_webhooks WHERE owner_id = ? LIMIT 50").all(req.authUser!.aweId)
        ) as Array<Record<string, unknown>>;
        data = rows.map(formatWebhook);
      } else if (q === "bridges") {
        const rows = (
          isFounder
            ? store.db.prepare("SELECT * FROM api_bridges LIMIT 50").all()
            : store.db.prepare("SELECT * FROM api_bridges WHERE owner_id = ? LIMIT 50").all(req.authUser!.aweId)
        ) as Array<Record<string, unknown>>;
        data = rows.map(formatBridge);
      } else if (q === "telemetry") {
        data = computeTelemetrySummary(store);
      } else if (q === "graph_stats") {
        data = {
          nodes: (store.db.prepare("SELECT COUNT(*) AS c FROM nodes WHERE removed_at IS NULL").get() as { c: number }).c,
          groups: (store.db.prepare("SELECT COUNT(*) AS c FROM node_groups").get() as { c: number }).c,
          sites: (store.db.prepare("SELECT COUNT(*) AS c FROM sites").get() as { c: number }).c,
          services: (store.db.prepare("SELECT COUNT(*) AS c FROM backend_services").get() as { c: number }).c,
          bridges: (store.db.prepare("SELECT COUNT(*) AS c FROM api_bridges").get() as { c: number }).c,
          webhooks: (store.db.prepare("SELECT COUNT(*) AS c FROM api_webhooks").get() as { c: number }).c
        };
      }
      results[q] = { ok: true, latencyMs: Math.max(1, Date.now() - t0), data };
    }
    res.json({ ok: true, count: parsed.data.queries.length, results });
  });

  app.get("/api/v1/graph", requireAuth, (_req, res) => {
    const graphNodes: Array<{ id: string; label: string; kind: "node" | "group" | "site" | "service" | "bridge" | "webhook"; status: string; meta: string }> = [];
    const graphEdges: Array<{ from: string; to: string; kind: string }> = [];

    const dbNodes = store.db
      .prepare("SELECT node_id, cluster_name, status, COALESCE(network_share_percent, 100) AS share, COALESCE(access_mode, 'public') AS mode FROM nodes WHERE removed_at IS NULL LIMIT 24")
      .all() as Array<{ node_id: string; cluster_name: string; status: string; share: number; mode: string }>;
    for (const n of dbNodes) {
      graphNodes.push({
        id: `n:${n.node_id}`,
        label: n.cluster_name,
        kind: "node",
        status: n.status,
        meta: `${n.mode} · ${n.share}%`
      });
    }

    const dbGroups = store.db
      .prepare("SELECT id, name, parent_group_id FROM node_groups LIMIT 20")
      .all() as Array<{ id: string; name: string; parent_group_id: string | null }>;
    for (const g of dbGroups) {
      graphNodes.push({ id: `g:${g.id}`, label: g.name, kind: "group", status: "active", meta: g.parent_group_id ? "nested group" : "root group" });
      if (g.parent_group_id) graphEdges.push({ from: `g:${g.parent_group_id}`, to: `g:${g.id}`, kind: "hierarchy" });
    }

    const members = store.db.prepare("SELECT group_id, node_id FROM node_group_members LIMIT 60").all() as Array<{ group_id: string; node_id: string }>;
    for (const m of members) {
      graphEdges.push({ from: `g:${m.group_id}`, to: `n:${m.node_id}`, kind: "member" });
    }

    const dbSites = store.db.prepare("SELECT domain, title FROM sites LIMIT 20").all() as Array<{ domain: string; title: string }>;
    for (const s of dbSites) {
      graphNodes.push({ id: `s:${s.domain}`, label: s.domain, kind: "site", status: "live", meta: s.title });
    }

    const bindings = store.db.prepare("SELECT domain, target_type, target_id FROM site_node_bindings LIMIT 40").all() as Array<{ domain: string; target_type: string; target_id: string }>;
    for (const b of bindings) {
      const targetKey = b.target_type === "group" ? `g:${b.target_id}` : `n:${b.target_id}`;
      graphEdges.push({ from: `s:${b.domain}`, to: targetKey, kind: "binding" });
    }

    const dbSvcs = store.db
      .prepare("SELECT id, slug, service_type, status, target_type, target_id FROM backend_services LIMIT 24")
      .all() as Array<{ id: string; slug: string; service_type: string; status: string; target_type: string; target_id: string }>;
    for (const svc of dbSvcs) {
      graphNodes.push({ id: `b:${svc.id}`, label: svc.slug, kind: "service", status: svc.status, meta: svc.service_type });
      if (svc.target_type === "node" && svc.target_id) graphEdges.push({ from: `b:${svc.id}`, to: `n:${svc.target_id}`, kind: "hosted" });
      if (svc.target_type === "group" && svc.target_id) graphEdges.push({ from: `b:${svc.id}`, to: `g:${svc.target_id}`, kind: "hosted" });
    }

    const dbBridges = store.db
      .prepare("SELECT id, name, action_type, target_ref, status FROM api_bridges LIMIT 20")
      .all() as Array<{ id: string; name: string; action_type: string; target_ref: string; status: string }>;
    for (const br of dbBridges) {
      graphNodes.push({ id: `br:${br.id}`, label: br.name, kind: "bridge", status: br.status, meta: br.action_type });
      if (br.action_type === "backend_kv" && br.target_ref) graphEdges.push({ from: `br:${br.id}`, to: `b:${br.target_ref}`, kind: "bridge" });
      if (br.action_type === "webhook" && br.target_ref) graphEdges.push({ from: `br:${br.id}`, to: `w:${br.target_ref}`, kind: "bridge" });
    }

    const dbHooks = store.db
      .prepare("SELECT id, name, target_kind, status FROM api_webhooks LIMIT 20")
      .all() as Array<{ id: string; name: string; target_kind: string; status: string }>;
    for (const wh of dbHooks) {
      graphNodes.push({ id: `w:${wh.id}`, label: wh.name, kind: "webhook", status: wh.status, meta: wh.target_kind });
    }

    res.json({
      nodes: graphNodes,
      edges: graphEdges,
      counts: {
        nodes: graphNodes.length,
        edges: graphEdges.length
      }
    });
  });

  // =========================================================================
  // 4. Real Telemetry & Admin Global API Pulse Moderation
  // =========================================================================
  app.get("/api/dev/telemetry", requireAuth, (_req, res) => {
    res.json(computeTelemetrySummary(store));
  });

  app.get("/api/admin/api-pulse", requireAuth, requireFounder, (_req, res) => {
    const telemetry = computeTelemetrySummary(store);
    const webhooks = (store.db.prepare("SELECT * FROM api_webhooks ORDER BY created_at DESC").all() as Array<Record<string, unknown>>).map(formatWebhook);
    const bridges = (store.db.prepare("SELECT * FROM api_bridges ORDER BY created_at DESC").all() as Array<Record<string, unknown>>).map(formatBridge);
    const totalDeliveries = Number((store.db.prepare("SELECT COUNT(*) AS c FROM api_webhook_deliveries").get() as { c: number }).c);
    const totalBridgeRuns = Number((store.db.prepare("SELECT COUNT(*) AS c FROM api_bridge_logs").get() as { c: number }).c);
    res.json({
      telemetry,
      summary: {
        totalWebhooks: webhooks.length,
        activeWebhooks: webhooks.filter(w => w.status === "active").length,
        totalDeliveries,
        totalBridges: bridges.length,
        activeBridges: bridges.filter(b => b.status === "active").length,
        totalBridgeRuns
      },
      webhooks,
      bridges
    });
  });

  app.post("/api/admin/webhooks/:id/toggle", requireAuth, requireFounder, (req, res) => {
    const id = String(req.params.id);
    const parsed = z.object({ status: z.enum(["active", "paused"]) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const existing = store.db.prepare("SELECT id FROM api_webhooks WHERE id = ?").get(id);
    if (!existing) {
      res.status(404).json({ error: "webhook_not_found" });
      return;
    }
    store.db.prepare("UPDATE api_webhooks SET status = ?, updated_at = ? WHERE id = ?").run(parsed.data.status, Date.now(), id);
    store.audit(req.authUser!.aweId, "admin.webhook_moderated", "webhook", id, { status: parsed.data.status });
    res.json({ ok: true, id, status: parsed.data.status });
  });

  app.post("/api/admin/bridges/:id/toggle", requireAuth, requireFounder, (req, res) => {
    const id = String(req.params.id);
    const parsed = z.object({ status: z.enum(["active", "paused"]) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const existing = store.db.prepare("SELECT id FROM api_bridges WHERE id = ?").get(id);
    if (!existing) {
      res.status(404).json({ error: "bridge_not_found" });
      return;
    }
    store.db.prepare("UPDATE api_bridges SET status = ?, updated_at = ? WHERE id = ?").run(parsed.data.status, Date.now(), id);
    store.audit(req.authUser!.aweId, "admin.bridge_moderated", "bridge", id, { status: parsed.data.status });
    res.json({ ok: true, id, status: parsed.data.status });
  });
}
