import crypto from "node:crypto";
import { GoogleGenAI, Type } from "@google/genai";
import type { Express, NextFunction, Request, RequestHandler, Response } from "express";
import { z } from "zod";
import { sha256Hex } from "./crypto.ts";
import type { AwenetDatabase } from "./db.ts";
import { BUILTIN_STORAGE_SERVERS } from "./shardLogic.ts";
import type { RealtimeHub } from "./ws.ts";
import {
  countryToContinentCode,
  createDefaultGeoPolicy,
  DEFAULT_GEO_PRIVILEGES,
  DEFAULT_GEO_RESTRICTIONS,
  DEFAULT_GEO_UI_THEME,
  findRegionDescriptor,
  matchesRegionBucket,
  resolveEffectiveGeoPolicy,
  SEASONAL_UI_PRESETS,
  WORLD_REGIONS,
  type GeoPolicyRecord
} from "../src/core/geoControlEngine.ts";

function rowToPolicy(row: Record<string, unknown>): GeoPolicyRecord {
  const parseJson = <T>(raw: unknown, fallback: T): T => {
    try {
      return { ...fallback, ...(JSON.parse(String(raw || "{}")) as Partial<T>) };
    } catch {
      return fallback;
    }
  };
  return {
    regionCode: String(row.region_code),
    regionType: (String(row.region_type) as GeoPolicyRecord["regionType"]) || "country",
    regionName: String(row.region_name),
    continentCode: String(row.continent_code || "GLOBAL"),
    accessMode: (String(row.access_mode) as GeoPolicyRecord["accessMode"]) || "allow",
    restrictions: parseJson(row.restrictions_json, DEFAULT_GEO_RESTRICTIONS),
    privileges: parseJson(row.privileges_json, DEFAULT_GEO_PRIVILEGES),
    uiTheme: parseJson(row.ui_theme_json, DEFAULT_GEO_UI_THEME),
    updatedBy: String(row.updated_by || "founder"),
    updatedAt: Number(row.updated_at || 0)
  };
}

export function loadAllGeoPolicies(store: AwenetDatabase): GeoPolicyRecord[] {
  const rows = store.db.prepare("SELECT * FROM geo_policies ORDER BY region_type, region_code").all() as Array<
    Record<string, unknown>
  >;
  return rows.map(rowToPolicy);
}

export function detectRequestGeo(req: Request): { countryCode: string; continentCode: string; source: string } {
  const queryCode = typeof req.query.geo === "string" ? req.query.geo.trim().toUpperCase() : "";
  const headerCustom = (req.header("x-awenet-geo") || "").trim().toUpperCase();
  const headerCountry =
    (req.header("cf-ipcountry") || req.header("x-vercel-ip-country") || req.header("x-country-code") || "")
      .trim()
      .toUpperCase();

  const candidate = queryCode || headerCustom || headerCountry;
  if (candidate && /^[A-Z]{2,6}$/.test(candidate)) {
    const desc = findRegionDescriptor(candidate);
    if (desc?.type === "continent") {
      return { countryCode: candidate, continentCode: candidate, source: queryCode || headerCustom ? "override" : "edge-header" };
    }
    return {
      countryCode: candidate,
      continentCode: countryToContinentCode(candidate),
      source: queryCode || headerCustom ? "override" : "edge-header"
    };
  }

  return { countryCode: "GLOBAL", continentCode: "GLOBAL", source: "default" };
}

function resolveBearerActor(store: AwenetDatabase, req: Request): { aweId: string; role: string } | null {
  const header = req.header("authorization") || "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) return null;
  const tokenHash = sha256Hex(match[1].trim());
  const row = store.db
    .prepare(
      `SELECT s.awe_id, i.role, s.expires_at, s.revoked_at, i.status
       FROM sessions s JOIN identities i ON i.awe_id = s.awe_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as
    | { awe_id: string; role: string; expires_at: number; revoked_at: number | null; status: string }
    | undefined;
  if (!row || row.revoked_at || row.expires_at < Date.now() || row.status !== "active") {
    return null;
  }
  return { aweId: row.awe_id, role: row.role };
}

function logGeoHit(
  store: AwenetDatabase,
  params: {
    countryCode: string;
    continentCode: string;
    policyCode: string | null;
    method: string;
    path: string;
    actionTaken: "allowed" | "blocked" | "restricted";
    actorId: string;
  }
) {
  try {
    const id = `geo_${crypto.randomBytes(5).toString("hex")}`;
    store.db
      .prepare(
        `INSERT INTO geo_request_logs(id, country_code, continent_code, policy_code, method, path, action_taken, actor_id, created_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        params.countryCode,
        params.continentCode,
        params.policyCode,
        params.method.slice(0, 12),
        params.path.slice(0, 140),
        params.actionTaken,
        params.actorId.slice(0, 64),
        Date.now()
      );
    // Keep log table bounded cleanly
    store.db.exec(`
      DELETE FROM geo_request_logs WHERE id IN (
        SELECT id FROM geo_request_logs ORDER BY created_at DESC LIMIT -1 OFFSET 600
      );
    `);
  } catch {
    // Non-fatal telemetry log
  }
}

export function createGeoEnforcementMiddleware(store: AwenetDatabase): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const reqPath = req.path || "/";
    // Always allow core health, auth, geo-status, and admin routes so Founder Admin can never lock themselves out
    if (
      reqPath.startsWith("/health") ||
      reqPath.startsWith("/auth") ||
      reqPath.startsWith("/geo") ||
      reqPath.startsWith("/admin")
    ) {
      next();
      return;
    }

    const policies = loadAllGeoPolicies(store);
    if (policies.length === 0) {
      next();
      return;
    }

    const geo = detectRequestGeo(req);
    const resolved = resolveEffectiveGeoPolicy(policies, geo.countryCode, geo.continentCode);
    const actor = resolveBearerActor(store, req);

    // Founder Admin ALWAYS bypasses regional restrictions/blocks to preserve sovereign recovery
    if (actor?.role === "founder") {
      logGeoHit(store, {
        countryCode: resolved.countryCode,
        continentCode: resolved.continentCode,
        policyCode: resolved.matchedPolicyCode,
        method: req.method,
        path: reqPath,
        actionTaken: "allowed",
        actorId: actor.aweId
      });
      next();
      return;
    }

    const eff = resolved.effective;
    const notice = eff.restrictions.blockedNotice || DEFAULT_GEO_RESTRICTIONS.blockedNotice;
    const actorLabel = actor?.aweId || "anon";

    if (eff.accessMode === "block_requests") {
      logGeoHit(store, {
        countryCode: resolved.countryCode,
        continentCode: resolved.continentCode,
        policyCode: resolved.matchedPolicyCode,
        method: req.method,
        path: reqPath,
        actionTaken: "blocked",
        actorId: actorLabel
      });
      res.status(451).json({
        error: "geo_blocked",
        regionCode: resolved.matchedPolicyCode || resolved.countryCode,
        message: notice
      });
      return;
    }

    const isMutation = ["POST", "PUT", "PATCH", "DELETE"].includes(req.method.toUpperCase());
    if (eff.accessMode === "read_only" && isMutation) {
      logGeoHit(store, {
        countryCode: resolved.countryCode,
        continentCode: resolved.continentCode,
        policyCode: resolved.matchedPolicyCode,
        method: req.method,
        path: reqPath,
        actionTaken: "restricted",
        actorId: actorLabel
      });
      res.status(403).json({
        error: "geo_read_only",
        regionCode: resolved.matchedPolicyCode || resolved.countryCode,
        message: `Region ${resolved.matchedPolicyCode || resolved.countryCode} is currently in Read-Only mode by Admin policy.`
      });
      return;
    }

    // Feature-level restrictions enforced on API requests from restricted region
    let restrictedFeature: string | null = null;
    if (eff.restrictions.disableApps && reqPath.startsWith("/apps") && isMutation) {
      restrictedFeature = "apps";
    } else if (eff.restrictions.disablePublishing && reqPath.startsWith("/sites") && isMutation) {
      restrictedFeature = "publishing";
    } else if (eff.restrictions.disableStore && reqPath.startsWith("/marketplace") && isMutation) {
      restrictedFeature = "store";
    } else if (eff.restrictions.disableCloud && reqPath.startsWith("/cloud") && isMutation) {
      restrictedFeature = "cloud";
    } else if (
      eff.restrictions.disableMessenger &&
      (reqPath.startsWith("/channels") || reqPath.startsWith("/messages")) &&
      isMutation
    ) {
      restrictedFeature = "messenger";
    }

    if (restrictedFeature) {
      logGeoHit(store, {
        countryCode: resolved.countryCode,
        continentCode: resolved.continentCode,
        policyCode: resolved.matchedPolicyCode,
        method: req.method,
        path: reqPath,
        actionTaken: "restricted",
        actorId: actorLabel
      });
      res.status(403).json({
        error: "geo_feature_restricted",
        feature: restrictedFeature,
        regionCode: resolved.matchedPolicyCode || resolved.countryCode,
        message: `Feature "${restrictedFeature}" is disabled for region ${resolved.matchedPolicyCode || resolved.countryCode}.`
      });
      return;
    }

    if (resolved.matchedPolicyCode) {
      logGeoHit(store, {
        countryCode: resolved.countryCode,
        continentCode: resolved.continentCode,
        policyCode: resolved.matchedPolicyCode,
        method: req.method,
        path: reqPath,
        actionTaken: "allowed",
        actorId: actorLabel
      });
    }

    next();
  };
}

const geoPolicySchema = z.object({
  regionName: z.string().trim().min(1).max(80).optional(),
  regionType: z.enum(["global", "continent", "country"]).optional(),
  continentCode: z.string().trim().min(2).max(12).optional(),
  accessMode: z.enum(["allow", "read_only", "block_requests", "privileged_vip"]),
  restrictions: z.object({
    disableApps: z.boolean().default(false),
    disablePublishing: z.boolean().default(false),
    disableStore: z.boolean().default(false),
    disableMessenger: z.boolean().default(false),
    disableCloud: z.boolean().default(false),
    transferLimitOne: z.number().min(0).max(1_000_000).default(0),
    blockedNotice: z.string().trim().max(300).default(DEFAULT_GEO_RESTRICTIONS.blockedNotice)
  }),
  privileges: z.object({
    feeDiscountPct: z.number().min(0).max(100).default(0),
    rewardMultiplier: z.number().min(1).max(5).default(1),
    priorityRelay: z.boolean().default(false),
    badgeLabel: z.string().trim().max(48).default("")
  }),
  uiTheme: z.object({
    presetId: z.string().trim().min(1).max(48).default("default"),
    customName: z.string().trim().max(80).default(""),
    accentHex: z.string().regex(/^#[0-9a-fA-F]{3,6}$/).default("#DFC07A"),
    tealHex: z.string().regex(/^#[0-9a-fA-F]{3,6}$/).default("#4EC49F"),
    canvasBgHex: z.string().regex(/^#[0-9a-fA-F]{3,6}$/).default("#0A0F16"),
    surfaceBgHex: z.string().regex(/^#[0-9a-fA-F]{3,6}$/).default("#111924"),
    textHex: z.string().regex(/^#[0-9a-fA-F]{3,6}$/).default("#ECF1F7"),
    particleEffect: z
      .enum(["none", "snow", "newyear", "petals", "leaves", "sunbeams", "frost", "sparks", "waterdrops", "aurora"])
      .default("none"),
    greeting: z.string().trim().max(200).default(""),
    customCss: z.string().max(12000).default(""),
    aiPrompt: z.string().max(600).optional().default("")
  })
});

export function registerGeoControlRoutes(
  app: Express,
  store: AwenetDatabase,
  hub: RealtimeHub,
  requireAuth: RequestHandler,
  requireFounder: RequestHandler
) {
  // Public endpoint returning caller's active geo policy, regional UI theme, and perks
  app.get("/api/geo/active", (req, res) => {
    const policies = loadAllGeoPolicies(store);
    const geo = detectRequestGeo(req);
    const resolved = resolveEffectiveGeoPolicy(policies, geo.countryCode, geo.continentCode);
    res.json({
      detected: geo,
      matchedPolicyCode: resolved.matchedPolicyCode,
      countryCode: resolved.countryCode,
      continentCode: resolved.continentCode,
      effective: resolved.effective,
      availableRegions: WORLD_REGIONS.map(r => ({
        code: r.code,
        type: r.type,
        name: r.name,
        nameHy: r.nameHy,
        continentCode: r.continentCode
      })),
      presets: SEASONAL_UI_PRESETS
    });
  });

  // Admin: list all saved regional policies + live request counters
  app.get("/api/admin/geo/policies", requireAuth, requireFounder, (_req, res) => {
    const policies = loadAllGeoPolicies(store);
    const statsRows = store.db
      .prepare(
        `SELECT COALESCE(policy_code, country_code) AS code, action_taken, COUNT(*) AS c
         FROM geo_request_logs
         GROUP BY code, action_taken`
      )
      .all() as Array<{ code: string; action_taken: string; c: number }>;

    const stats: Record<string, { allowed: number; blocked: number; restricted: number }> = {};
    for (const r of statsRows) {
      if (!stats[r.code]) stats[r.code] = { allowed: 0, blocked: 0, restricted: 0 };
      if (r.action_taken === "allowed") stats[r.code].allowed = Number(r.c);
      if (r.action_taken === "blocked") stats[r.code].blocked = Number(r.c);
      if (r.action_taken === "restricted") stats[r.code].restricted = Number(r.c);
    }

    const recentLogs = store.db
      .prepare("SELECT * FROM geo_request_logs ORDER BY created_at DESC LIMIT 60")
      .all() as Array<Record<string, unknown>>;

    res.json({
      policies,
      stats,
      recentLogs: recentLogs.map(l => ({
        id: String(l.id),
        countryCode: String(l.country_code),
        continentCode: String(l.continent_code),
        policyCode: l.policy_code ? String(l.policy_code) : null,
        method: String(l.method),
        path: String(l.path),
        actionTaken: String(l.action_taken),
        actorId: String(l.actor_id),
        createdAt: Number(l.created_at)
      }))
    });
  });

  // Admin: inspect ALL nodes, storage pools, sites, apps, and recent traffic in a selected region/continent
  app.get("/api/admin/geo/inspect", requireAuth, requireFounder, (req, res) => {
    const code = (typeof req.query.code === "string" ? req.query.code : "GLOBAL").trim().toUpperCase();
    const desc = findRegionDescriptor(code);
    if (!desc) {
      res.status(404).json({ error: "unknown_region", message: `Unknown region code: ${code}` });
      return;
    }

    const allNodes = store.db
      .prepare(
        `SELECT node_id, owner_id, cluster_name, region_bucket, protocol, status, tier,
                cpu_cores, ram_gb, storage_gb, bandwidth_mbps, reputation_score, last_heartbeat_at
         FROM nodes WHERE removed_at IS NULL ORDER BY last_heartbeat_at DESC`
      )
      .all() as Array<Record<string, unknown>>;

    const matchingNodes = allNodes.filter(n => matchesRegionBucket(String(n.region_bucket || ""), code));
    const matchingStorage = BUILTIN_STORAGE_SERVERS.filter(s => matchesRegionBucket(s.region, code));
    const ownerIds = new Set(matchingNodes.map(n => String(n.owner_id)));

    const allSites = store.db
      .prepare("SELECT domain, owner_id, title, category, updated_at FROM sites ORDER BY updated_at DESC LIMIT 200")
      .all() as Array<Record<string, unknown>>;
    const allApps = store.db
      .prepare("SELECT id, name, author_id, category, status, updated_at FROM apps ORDER BY updated_at DESC LIMIT 200")
      .all() as Array<Record<string, unknown>>;

    const bindings = store.db
      .prepare("SELECT domain, target_type, target_id FROM site_node_bindings")
      .all() as Array<{ domain: string; target_type: string; target_id: string }>;
    const nodeIdsSet = new Set(matchingNodes.map(n => String(n.node_id)));
    const boundSiteDomains = new Set(
      bindings.filter(b => b.target_type === "node" && nodeIdsSet.has(b.target_id)).map(b => b.domain)
    );

    const sites =
      code === "GLOBAL"
        ? allSites
        : allSites.filter(s => ownerIds.has(String(s.owner_id)) || boundSiteDomains.has(String(s.domain)));
    const apps = code === "GLOBAL" ? allApps : allApps.filter(a => ownerIds.has(String(a.author_id)));

    const operators =
      code === "GLOBAL"
        ? (store.db
            .prepare("SELECT awe_id, uid, alias, role, status, created_at FROM identities ORDER BY created_at DESC LIMIT 100")
            .all() as Array<Record<string, unknown>>)
        : allNodes.length > 0 && ownerIds.size > 0
          ? (store.db
              .prepare("SELECT awe_id, uid, alias, role, status, created_at FROM identities")
              .all() as Array<Record<string, unknown>>).filter(i => ownerIds.has(String(i.awe_id)))
          : [];

    const logs =
      code === "GLOBAL"
        ? (store.db.prepare("SELECT * FROM geo_request_logs ORDER BY created_at DESC LIMIT 40").all() as Array<
            Record<string, unknown>
          >)
        : (store.db
            .prepare(
              "SELECT * FROM geo_request_logs WHERE country_code = ? OR continent_code = ? OR policy_code = ? ORDER BY created_at DESC LIMIT 40"
            )
            .all(code, code, code) as Array<Record<string, unknown>>);

    const policies = loadAllGeoPolicies(store);
    const activeResolution = resolveEffectiveGeoPolicy(policies, code, desc.continentCode);

    res.json({
      region: desc,
      policy: policies.find(p => p.regionCode === code) || createDefaultGeoPolicy(desc),
      effectivePolicy: activeResolution.effective,
      nodes: matchingNodes.map(n => ({
        nodeId: String(n.node_id),
        ownerId: String(n.owner_id),
        clusterName: String(n.cluster_name),
        regionBucket: String(n.region_bucket),
        protocol: String(n.protocol),
        status: String(n.status),
        tier: String(n.tier || "community"),
        cpuCores: Number(n.cpu_cores),
        storageGb: Number(n.storage_gb),
        reputationScore: Number(n.reputation_score)
      })),
      storageServers: matchingStorage,
      sites: sites.map(s => ({
        domain: String(s.domain),
        ownerId: String(s.owner_id),
        title: String(s.title),
        category: String(s.category),
        status: "active",
        updatedAt: Number(s.updated_at)
      })),
      apps: apps.map(a => ({
        id: String(a.id),
        name: String(a.name),
        ownerId: String(a.author_id),
        category: String(a.category),
        status: String(a.status),
        updatedAt: Number(a.updated_at)
      })),
      operators: operators.map(o => ({
        aweId: String(o.awe_id),
        uid: String(o.uid || ""),
        alias: String(o.alias),
        role: String(o.role),
        status: String(o.status)
      })),
      recentLogs: logs.map(l => ({
        id: String(l.id),
        countryCode: String(l.country_code),
        continentCode: String(l.continent_code),
        method: String(l.method),
        path: String(l.path),
        actionTaken: String(l.action_taken),
        actorId: String(l.actor_id),
        createdAt: Number(l.created_at)
      }))
    });
  });

  // Admin: upsert policy for country, continent, or GLOBAL
  app.put("/api/admin/geo/policies/:code", requireAuth, requireFounder, (req, res) => {
    const code = String(req.params.code || "").trim().toUpperCase();
    const desc = findRegionDescriptor(code);
    if (!desc) {
      res.status(400).json({ error: "unknown_region", message: `Unsupported region code: ${code}` });
      return;
    }

    const parsed = geoPolicySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", details: parsed.error.flatten() });
      return;
    }

    const now = Date.now();
    store.db
      .prepare(
        `INSERT INTO geo_policies(
           region_code, region_type, region_name, continent_code, access_mode,
           restrictions_json, privileges_json, ui_theme_json, updated_by, updated_at
         ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(region_code) DO UPDATE SET
           region_type = excluded.region_type,
           region_name = excluded.region_name,
           continent_code = excluded.continent_code,
           access_mode = excluded.access_mode,
           restrictions_json = excluded.restrictions_json,
           privileges_json = excluded.privileges_json,
           ui_theme_json = excluded.ui_theme_json,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`
      )
      .run(
        desc.code,
        parsed.data.regionType || desc.type,
        parsed.data.regionName || desc.name,
        parsed.data.continentCode || desc.continentCode,
        parsed.data.accessMode,
        JSON.stringify(parsed.data.restrictions),
        JSON.stringify(parsed.data.privileges),
        JSON.stringify(parsed.data.uiTheme),
        req.authUser!.aweId,
        now
      );

    store.audit(req.authUser!.aweId, "founder.geo_policy_updated", "geo", desc.code, {
      accessMode: parsed.data.accessMode,
      presetId: parsed.data.uiTheme.presetId,
      particleEffect: parsed.data.uiTheme.particleEffect
    });

    const saved = rowToPolicy(
      store.db.prepare("SELECT * FROM geo_policies WHERE region_code = ?").get(desc.code) as Record<string, unknown>
    );
    hub.broadcast({ type: "geo:policy-updated", regionCode: desc.code, updatedAt: now });
    res.json({ ok: true, policy: saved });
  });

  app.delete("/api/admin/geo/policies/:code", requireAuth, requireFounder, (req, res) => {
    const code = String(req.params.code || "").trim().toUpperCase();
    store.db.prepare("DELETE FROM geo_policies WHERE region_code = ?").run(code);
    store.audit(req.authUser!.aweId, "founder.geo_policy_removed", "geo", code, {});
    hub.broadcast({ type: "geo:policy-updated", regionCode: code, updatedAt: Date.now() });
    res.json({ ok: true });
  });

  // Admin: real AI-designed regional seasonal/holiday UI theme generator (strictly server-side @google/genai)
  app.post("/api/admin/geo/ai-theme", requireAuth, requireFounder, async (req, res) => {
    const parsed = z
      .object({
        regionCode: z.string().trim().min(2).max(12),
        regionName: z.string().trim().min(2).max(80),
        prompt: z.string().trim().min(3).max(600)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", message: "Prompt (3–600 chars) and region are required." });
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

    try {
      const ai = new GoogleGenAI({
        apiKey,
        apiVersion: "v1beta",
        httpOptions: { headers: { "User-Agent": "aistudio-build" } }
      });

      const responseSchema = {
        type: Type.OBJECT,
        properties: {
          customName: { type: Type.STRING },
          accentHex: { type: Type.STRING },
          tealHex: { type: Type.STRING },
          canvasBgHex: { type: Type.STRING },
          surfaceBgHex: { type: Type.STRING },
          textHex: { type: Type.STRING },
          particleEffect: {
            type: Type.STRING,
            enum: ["none", "snow", "newyear", "petals", "leaves", "sunbeams", "frost", "sparks", "waterdrops", "aurora"]
          },
          greeting: { type: Type.STRING },
          customCss: { type: Type.STRING }
        },
        required: [
          "customName",
          "accentHex",
          "tealHex",
          "canvasBgHex",
          "surfaceBgHex",
          "textHex",
          "particleEffect",
          "greeting",
          "customCss"
        ]
      };

      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        system_instruction:
          "You are AWENET Regional UI Designer AI. Given a country/continent and admin aesthetic request (holiday, seasonal, cultural, futuristic), return strictly high-contrast accessible LIGHT/BRIGHT airy hex colors (#RRGGBB) with luminous pastel backgrounds, crisp dark ink textHex, vibrant accentHex and tealHex, and optional safe CSS targeting .aw-geo-ribbon and .aw-liquid-orb-1..3 without @import or scripts. Only choose dark colors if the admin explicitly asks for dark/night mode.",
        input: `Design a cohesive regional UI theme for ${parsed.data.regionName} (${parsed.data.regionCode}). Request: ${parsed.data.prompt}`,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: responseSchema
        },
        store: false
      });

      const rawText = (interaction.output_text || "").trim();
      const jsonMatch = rawText.match(/\{[\s\S]*\}/);
      const generated = JSON.parse(jsonMatch ? jsonMatch[0] : rawText) as Record<string, unknown>;
      const validHex = (val: unknown, fb: string) =>
        typeof val === "string" && /^#[0-9a-fA-F]{6}$/.test(val.trim()) ? val.trim() : fb;
      const validEffects = new Set([
        "none",
        "snow",
        "newyear",
        "petals",
        "leaves",
        "sunbeams",
        "frost",
        "sparks",
        "waterdrops",
        "aurora"
      ]);
      const particleEffect = validEffects.has(String(generated.particleEffect))
        ? String(generated.particleEffect)
        : "aurora";

      const uiTheme = {
        presetId: `ai_${crypto.randomBytes(3).toString("hex")}`,
        customName: String(generated.customName || `${parsed.data.regionName} AI Theme`).slice(0, 72),
        accentHex: validHex(generated.accentHex, "#0369A1"),
        tealHex: validHex(generated.tealHex, "#0E8F63"),
        canvasBgHex: validHex(generated.canvasBgHex, "#F5FAFF"),
        surfaceBgHex: validHex(generated.surfaceBgHex, "#FFFFFF"),
        textHex: validHex(generated.textHex, "#1E293B"),
        particleEffect,
        greeting: String(generated.greeting || "").slice(0, 180),
        customCss: String(generated.customCss || "").slice(0, 4000),
        aiPrompt: parsed.data.prompt
      };

      res.json({ ok: true, uiTheme });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "AI theme generation failed.";
      res.status(502).json({ error: "ai_upstream_error", message: msg });
    }
  });
}
