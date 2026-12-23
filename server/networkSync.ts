import crypto from "node:crypto";
import net from "node:net";
import type { Express, RequestHandler } from "express";
import { z } from "zod";
import { sha256Hex } from "./crypto.ts";
import type { AwenetDatabase } from "./db.ts";
import { ensureMultiLocationFounderSeals } from "./adminAnchor.ts";

function isPrivateOrBlockedHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host === "metadata.google.internal" ||
    host === "0.0.0.0"
  ) {
    return true;
  }

  const ipType = net.isIP(host);
  if (ipType === 4) {
    const parts = host.split(".").map(Number);
    if (parts.length !== 4 || parts.some(n => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }

  if (ipType === 6) {
    if (host === "::1" || host === "::") return true;
    if (host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80:")) return true;
    if (host.startsWith("::ffff:")) {
      return isPrivateOrBlockedHost(host.slice(7));
    }
    return false;
  }

  return false;
}

export function validatePeerUrl(raw: string): { ok: true; normalized: string } | { ok: false; message: string } {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return { ok: false, message: "Invalid peer URL." };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, message: "Peer URL must use http:// or https://." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, message: "Credentials must not be embedded in peer URL." };
  }
  const allowLocal = process.env.AWENET_ALLOW_LOCAL_PEERS === "1";
  if (!allowLocal && isPrivateOrBlockedHost(parsed.hostname)) {
    return {
      ok: false,
      message: "Private, loopback, and link-local peer hosts are blocked by SSRF policy (set AWENET_ALLOW_LOCAL_PEERS=1 for local multi-node labs)."
    };
  }
  const normalized = parsed.origin + (parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/+$/, ""));
  return { ok: true, normalized };
}

function getIceServersConfig() {
  const iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }> = [];
  const stunUrl = (process.env.AWENET_STUN_URL || "").trim();
  const turnUrl = (process.env.TURN_URL || "").trim();
  const turnUsername = (process.env.TURN_USERNAME || "").trim();
  const turnCredential = (process.env.TURN_CREDENTIAL || "").trim();
  let stunConfigured = false;
  let turnConfigured = false;

  if (stunUrl && /^(stuns?:)/i.test(stunUrl)) {
    const urls = stunUrl.split(",").map(s => s.trim()).filter(Boolean);
    if (urls.length > 0) {
      iceServers.push({ urls });
      stunConfigured = true;
    }
  }

  if (turnUrl && /^(turns?:)/i.test(turnUrl)) {
    const entry: { urls: string[]; username?: string; credential?: string } = {
      urls: turnUrl.split(",").map(s => s.trim()).filter(Boolean)
    };
    if (turnUsername) entry.username = turnUsername;
    if (turnCredential) entry.credential = turnCredential;
    if (entry.urls.length > 0) {
      iceServers.push(entry);
      turnConfigured = true;
    }
  }

  const mode: "turn_relay" | "stun_assisted" | "local_lan_only" = turnConfigured
    ? "turn_relay"
    : stunConfigured
    ? "stun_assisted"
    : "local_lan_only";

  return { iceServers, stunConfigured, turnConfigured, mode };
}

function buildFederationManifest(store: AwenetDatabase) {
  const count = (sql: string) => Number((store.db.prepare(sql).get() as { c: number } | undefined)?.c || 0);
  const counts = {
    identities: count("SELECT COUNT(*) AS c FROM identities"),
    nodes: count("SELECT COUNT(*) AS c FROM nodes"),
    sites: count("SELECT COUNT(*) AS c FROM sites"),
    apps: count("SELECT COUNT(*) AS c FROM apps"),
    files: count("SELECT COUNT(*) AS c FROM files"),
    channels: count("SELECT COUNT(*) AS c FROM channels"),
    peers: count("SELECT COUNT(*) AS c FROM federation_peers")
  };

  const nodeId =
    (process.env.AWENET_NODE_ID || "").trim() ||
    `awenode_${sha256Hex(store.dbPath).slice(0, 12)}`;

  const digestPayload = JSON.stringify({
    version: "1.0.0",
    schemaVersion: store.schemaVersion,
    nodeId,
    counts
  });
  const peerDigest = sha256Hex(digestPayload);
  const ice = getIceServersConfig();
  const anchorReport = ensureMultiLocationFounderSeals(store);

  return {
    nodeId,
    name: (process.env.AWENET_NODE_NAME || "AWENET Node").trim(),
    region: (process.env.AWENET_REGION || "global").trim(),
    version: "1.0.0",
    protocol: "awenet-fed/1.0",
    schemaVersion: store.schemaVersion,
    pqcEnabled: true,
    pqcAlgorithms: ["ML-KEM-768", "ML-DSA-65", "SLH-DSA-SHA2-128f"],
    stunConfigured: ice.stunConfigured,
    turnConfigured: ice.turnConfigured,
    iceMode: ice.mode,
    counts,
    peerDigest,
    adminAnchor: {
      sealed: anchorReport.sealed,
      integrityOk: anchorReport.integrityOk,
      founderAweId: anchorReport.anchor?.founderAweId ?? null,
      sealChecksum: anchorReport.anchor?.sealChecksum ?? null,
      mirrors: anchorReport.mirrors,
      firebaseAnchored: Boolean(anchorReport.firebaseAnchor)
    },
    timestamp: Date.now()
  };
}

function formatPeerRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    label: String(row.label),
    peerUrl: String(row.peer_url),
    nodeId: String(row.node_id || ""),
    region: String(row.region || "global"),
    status: String(row.status || "unknown"),
    schemaVersion: Number(row.schema_version || 0),
    peerDigest: String(row.peer_digest || ""),
    latencyMs: row.latency_ms === null || row.latency_ms === undefined ? null : Number(row.latency_ms),
    lastError: String(row.last_error || ""),
    addedBy: String(row.added_by),
    lastSyncAt: row.last_sync_at ? Number(row.last_sync_at) : null,
    createdAt: Number(row.created_at)
  };
}

export function registerNetworkSync(app: Express, store: AwenetDatabase, requireAuth: RequestHandler) {
  // Public federation manifest used by remote AWENET nodes & CLI
  app.get("/api/federation/info", (_req, res) => {
    res.json(buildFederationManifest(store));
  });

  // Dynamic WebRTC ICE server config (strictly self-hosted AWENET_STUN_URL / TURN_URL; no external defaults)
  app.get("/api/webrtc/ice-servers", (_req, res) => {
    const cfg = getIceServersConfig();
    res.json({
      iceServers: cfg.iceServers,
      stunConfigured: cfg.stunConfigured,
      turnConfigured: cfg.turnConfigured,
      mode: cfg.mode,
      iceTransportPolicy: "all"
    });
  });

  // List registered remote federation peers
  app.get("/api/federation/peers", requireAuth, (_req, res) => {
    const rows = store.db
      .prepare("SELECT * FROM federation_peers ORDER BY created_at DESC LIMIT 100")
      .all() as Array<Record<string, unknown>>;
    res.json({
      localNode: buildFederationManifest(store),
      peers: rows.map(formatPeerRow)
    });
  });

  // Register a new remote AWENET peer node
  app.post("/api/federation/peers", requireAuth, (req, res) => {
    const parsed = z
      .object({
        label: z.string().trim().min(2).max(80),
        peerUrl: z.string().trim().min(8).max(260),
        region: z.string().trim().max(40).optional().default("global")
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: "invalid_input", message: parsed.error.issues[0]?.message || "Invalid peer payload." });
      return;
    }

    const urlCheck = validatePeerUrl(parsed.data.peerUrl);
    if (!urlCheck.ok) {
      res.status(400).json({ error: "ssrf_blocked", message: urlCheck.message });
      return;
    }

    const existing = store.db
      .prepare("SELECT id FROM federation_peers WHERE peer_url = ?")
      .get(urlCheck.normalized) as { id: string } | undefined;
    if (existing) {
      res.status(409).json({ error: "peer_exists", message: "This peer URL is already registered." });
      return;
    }

    const id = `fed_${crypto.randomBytes(6).toString("hex")}`;
    const now = Date.now();
    store.db
      .prepare(
        `INSERT INTO federation_peers(id, label, peer_url, region, status, added_by, created_at)
         VALUES(?, ?, ?, ?, 'unknown', ?, ?)`
      )
      .run(id, parsed.data.label, urlCheck.normalized, parsed.data.region || "global", req.authUser!.aweId, now);

    store.audit(req.authUser!.aweId, "federation_peer_add", "federation_peer", id, {
      peerUrl: urlCheck.normalized,
      label: parsed.data.label
    });

    const row = store.db.prepare("SELECT * FROM federation_peers WHERE id = ?").get(id) as Record<string, unknown>;
    res.status(201).json({ peer: formatPeerRow(row) });
  });

  // Perform a real HTTP/HTTPS health & digest sync against a registered peer
  app.post("/api/federation/peers/:id/sync", requireAuth, async (req, res) => {
    const id = String(req.params.id || "");
    const row = store.db.prepare("SELECT * FROM federation_peers WHERE id = ?").get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      res.status(404).json({ error: "peer_not_found", message: "Federation peer not found." });
      return;
    }

    const peerUrl = String(row.peer_url);
    const urlCheck = validatePeerUrl(peerUrl);
    if (!urlCheck.ok) {
      store.db
        .prepare("UPDATE federation_peers SET status = 'offline', last_error = ?, last_sync_at = ? WHERE id = ?")
        .run(urlCheck.message, Date.now(), id);
      res.status(400).json({ error: "ssrf_blocked", message: urlCheck.message });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const start = Date.now();

    try {
      const response = await fetch(`${urlCheck.normalized}/api/federation/info`, {
        method: "GET",
        headers: { Accept: "application/json", "X-AWENET-PROTOCOL": "awenet-fed/1.0" },
        signal: controller.signal
      });
      const latencyMs = Date.now() - start;

      if (!response.ok) {
        const msg = `HTTP ${response.status} from peer`;
        store.db
          .prepare(
            "UPDATE federation_peers SET status = 'degraded', latency_ms = ?, last_error = ?, last_sync_at = ? WHERE id = ?"
          )
          .run(latencyMs, msg, Date.now(), id);
        const updated = store.db.prepare("SELECT * FROM federation_peers WHERE id = ?").get(id) as Record<string, unknown>;
        res.status(502).json({ error: "peer_http_error", message: msg, peer: formatPeerRow(updated) });
        return;
      }

      const remote = (await response.json()) as {
        nodeId?: string;
        region?: string;
        schemaVersion?: number;
        peerDigest?: string;
        counts?: Record<string, number>;
        version?: string;
      };

      const remoteSchema = Number(remote.schemaVersion || 0);
      const status = remoteSchema >= 1 ? "online" : "degraded";
      const now = Date.now();
      store.db
        .prepare(
          `UPDATE federation_peers
           SET node_id = ?, region = ?, status = ?, schema_version = ?, peer_digest = ?,
               latency_ms = ?, last_error = '', last_sync_at = ?
           WHERE id = ?`
        )
        .run(
          String(remote.nodeId || "").slice(0, 80),
          String(remote.region || row.region || "global").slice(0, 40),
          status,
          remoteSchema,
          String(remote.peerDigest || "").slice(0, 128),
          latencyMs,
          now,
          id
        );

      const updated = store.db.prepare("SELECT * FROM federation_peers WHERE id = ?").get(id) as Record<string, unknown>;
      res.json({
        peer: formatPeerRow(updated),
        local: buildFederationManifest(store),
        remote,
        schemaMatch: remoteSchema === store.schemaVersion,
        latencyMs
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Network error while syncing peer";
      const now = Date.now();
      store.db
        .prepare(
          "UPDATE federation_peers SET status = 'offline', latency_ms = NULL, last_error = ?, last_sync_at = ? WHERE id = ?"
        )
        .run(msg.slice(0, 200), now, id);
      const updated = store.db.prepare("SELECT * FROM federation_peers WHERE id = ?").get(id) as Record<string, unknown>;
      res.status(502).json({ error: "peer_unreachable", message: msg, peer: formatPeerRow(updated) });
    } finally {
      clearTimeout(timer);
    }
  });

  // Delete a federation peer (owner or founder)
  app.delete("/api/federation/peers/:id", requireAuth, (req, res) => {
    const id = String(req.params.id || "");
    const row = store.db.prepare("SELECT added_by FROM federation_peers WHERE id = ?").get(id) as
      | { added_by: string }
      | undefined;
    if (!row) {
      res.status(404).json({ error: "peer_not_found", message: "Federation peer not found." });
      return;
    }
    if (row.added_by !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden", message: "Only the peer owner or Founder can remove this peer." });
      return;
    }
    store.db.prepare("DELETE FROM federation_peers WHERE id = ?").run(id);
    store.audit(req.authUser!.aweId, "federation_peer_delete", "federation_peer", id, {});
    res.json({ deleted: true, id });
  });
}
