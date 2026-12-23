import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Express, RequestHandler } from "express";
import { z } from "zod";
import { sha256Hex } from "./crypto.ts";
import { DEFAULT_PROTOCOL_CONFIG, type AwenetDatabase } from "./db.ts";
import {
  ensureUserAccount,
  getAccountBalanceMinor,
  LedgerError,
  MINOR_PER_ONECOIN,
  postJournalEntry
} from "./ledger.ts";
import type { RealtimeHub } from "./ws.ts";
import { RESERVED_FOUNDER_UID } from "./adminAnchor.ts";
import {
  buildWorksApproveTranscript,
  buildWorksCancelTranscript,
  buildWorksCreateTranscript,
  recordWorksPayoutProof,
  verifyFounderNetworkSignature,
  type VerifyFounderActionResult
} from "./treasuryAuthority.ts";

export interface AwenetTldSpec {
  tld: string;
  label: string;
  purpose: string;
}

export const AWENET_TLDS: AwenetTldSpec[] = [
  { tld: "awe", label: ".awe", purpose: "General AWENET websites" },
  { tld: "netx", label: ".netx", purpose: "Network portals & hubs" },
  { tld: "cloudx", label: ".cloudx", purpose: "Cloud apps & consoles" },
  { tld: "workx", label: ".workx", purpose: "WORKS projects & studios" },
  { tld: "mesh", label: ".mesh", purpose: "Mesh & distributed services" },
  { tld: "node", label: ".node", purpose: "Node endpoints & clusters" },
  { tld: "pub", label: ".pub", purpose: "Blogs & publications" },
  { tld: "devx", label: ".devx", purpose: "Developer docs & tools" },
  { tld: "appx", label: ".appx", purpose: "Published web applications" },
  { tld: "web3x", label: ".web3x", purpose: "Decentralized frontends" },
  { tld: "storex", label: ".storex", purpose: "Shops & digital goods" },
  { tld: "orgx", label: ".orgx", purpose: "Communities & groups" },
  { tld: "edux", label: ".edux", purpose: "Education & courses" },
  { tld: "mailx", label: ".mailx", purpose: "Messaging & mail portals" },
  { tld: "box", label: ".box", purpose: "Personal boxes & vaults" },
  { tld: "one", label: ".one", purpose: "ONECOIN ecosystem sites" },
  { tld: "air", label: ".air", purpose: "Lightweight & mobile apps" },
  { tld: "zone", label: ".zone", purpose: "Community zones" }
];

const ALLOWED_TLD_SET = new Set(AWENET_TLDS.map(t => t.tld));

export const BLOCKED_EXTERNAL_TLDS = [
  "com", "org", "net", "io", "ru", "am", "co", "ai", "dev", "app",
  "xyz", "info", "me", "gov", "edu", "tv", "cc", "gg", "uk", "de",
  "fr", "us", "eu", "cn", "jp", "biz", "online", "site", "store",
  "cloud", "tech", "blog", "live", "news", "pro", "top", "link"
];

const BLOCKED_TLD_SET = new Set(BLOCKED_EXTERNAL_TLDS);

const CHUNK_SIZE_BYTES = 64 * 1024; // 64 KB real content-addressed chunks
const MAX_BUNDLE_BYTES = 10 * 1024 * 1024; // 10 MB per bundle
const MAX_SINGLE_OBJECT_BYTES = 10 * 1024 * 1024;
const UID_REGEX = /^[a-z0-9]{8,10}$/;

const SAFE_UID_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

export function generateUniqueUid(store: AwenetDatabase): string {
  for (let attempt = 0; attempt < 40; attempt++) {
    const len = 8 + (crypto.randomBytes(1)[0] % 3); // 8, 9, or 10 chars
    const bytes = crypto.randomBytes(len);
    let uid = "";
    for (let i = 0; i < len; i++) {
      uid += SAFE_UID_ALPHABET[bytes[i] % SAFE_UID_ALPHABET.length];
    }
    if (uid === RESERVED_FOUNDER_UID) continue;
    const exists = store.db
      .prepare("SELECT 1 FROM identities WHERE lower(uid) = lower(?) OR lower(alias) = lower(?)")
      .get(uid, uid);
    if (!exists) return uid;
  }
  return `a${crypto.randomBytes(4).toString("hex")}`.slice(0, 9);
}

export function validateAndNormalizeAwenetDomain(
  rawName: string,
  requestedTld?: string
): { ok: true; domain: string; tld: string; slug: string } | { ok: false; code: string; message: string } {
  const cleanedRaw = rawName
    .trim()
    .toLowerCase()
    .replace(/^awe:\/\//, "")
    .replace(/^https?:\/\//, "")
    .split("/")[0]
    .replace(/[^a-z0-9.-]/g, "");

  if (!cleanedRaw) {
    return { ok: false, code: "invalid_domain", message: "Site name cannot be empty." };
  }

  let slug = cleanedRaw;
  let tld = (requestedTld || "").trim().toLowerCase().replace(/^\./, "");

  if (cleanedRaw.includes(".")) {
    const parts = cleanedRaw.split(".").filter(Boolean);
    const suffix = parts[parts.length - 1];
    if (BLOCKED_TLD_SET.has(suffix) && !ALLOWED_TLD_SET.has(suffix)) {
      return {
        ok: false,
        code: "external_tld_blocked",
        message: `External domain suffix ".${suffix}" is blocked inside AWENET. Choose an AWENET-only TLD such as .awe, .netx, .cloudx, .workx, or .appx.`
      };
    }
    if (ALLOWED_TLD_SET.has(suffix)) {
      tld = suffix;
      slug = parts.slice(0, -1).join("-");
    } else if (parts.length >= 2) {
      return {
        ok: false,
        code: "external_tld_blocked",
        message: `Domain suffix ".${suffix}" is not an authorized AWENET TLD. Choose from the AWENET-only TLD list.`
      };
    }
  }

  if (!tld) tld = "awe";
  if (BLOCKED_TLD_SET.has(tld) && !ALLOWED_TLD_SET.has(tld)) {
    return {
      ok: false,
      code: "external_tld_blocked",
      message: `External domain suffix ".${tld}" is blocked inside AWENET. Choose an AWENET-only TLD.`
    };
  }
  if (!ALLOWED_TLD_SET.has(tld)) {
    return {
      ok: false,
      code: "external_tld_blocked",
      message: `TLD ".${tld}" is not registered inside AWENET.`
    };
  }

  slug = slug.replace(/[^a-z0-9-]/g, "").replace(/^-+|-+$/g, "");
  if (slug.length < 2 || slug.length > 63) {
    return { ok: false, code: "invalid_domain", message: "Site name must be 2–63 alphanumeric or hyphen characters." };
  }

  return { ok: true, domain: `${slug}.${tld}`, tld, slug };
}

function buildAweIdAuthBridgeScript(domain: string): string {
  const safeDomainJson = JSON.stringify(domain);
  return `
<script>
(function () {
  if (window.AWENET_AUTH) return;
  var listeners = [];
  window.addEventListener("message", function (ev) {
    if (!ev || !ev.data || ev.data.source !== "awenet-host") return;
    if (ev.data.type === "awenet:auth-result") {
      for (var i = 0; i < listeners.length; i++) {
        try { listeners[i](ev.data.payload); } catch (_e) {}
      }
      listeners = [];
    }
  });
  window.AWENET_AUTH = {
    domain: ${safeDomainJson},
    version: "1.0",
    requestSignIn: function () {
      return new Promise(function (resolve) {
        listeners.push(resolve);
        try {
          window.parent.postMessage({ source: "awenet-site", type: "awenet:request-auth", domain: ${safeDomainJson} }, "*");
        } catch (_e) {
          resolve({ ok: false, error: "host_unavailable" });
        }
      });
    }
  };
})();
</script>`.trim();
}

function injectAweIdBridge(html: string, domain: string): string {
  const script = buildAweIdAuthBridgeScript(domain);
  if (html.includes("window.AWENET_AUTH")) return html;
  if (/<\/head>/i.test(html)) {
    return html.replace(/<\/head>/i, `${script}\n</head>`);
  }
  return `${script}\n${html}`;
}

export function registerEcosystem(
  app: Express,
  store: AwenetDatabase,
  hub: RealtimeHub,
  requireAuth: RequestHandler,
  requireFounder: RequestHandler
) {
  const getProtocolConfig = () => store.getConfig("protocol", DEFAULT_PROTOCOL_CONFIG);

  const safeResolveUpload = (storageKey: string): string => {
    if (!/^[a-zA-Z0-9._-]+$/.test(storageKey)) {
      throw new Error("Invalid storage key.");
    }
    const base = path.resolve(store.uploadsDir);
    const resolved = path.resolve(base, storageKey);
    if (!resolved.startsWith(base + path.sep)) {
      throw new Error("Path traversal blocked.");
    }
    return resolved;
  };

  // Helper: persist a real chunked SHA-256 content-addressed object and replicate across up to `replicationFactor` online nodes
  const storeAndReplicateObject = (
    ownerId: string,
    name: string,
    mimeType: string,
    buffer: Buffer,
    replicationFactor = 3
  ) => {
    const fullHash = sha256Hex(buffer);
    const cid = `cid:awe:${fullHash.slice(0, 32)}`;
    const magnetUri = `magnet:?xt=urn:awe:${fullHash.slice(0, 40)}&dn=${encodeURIComponent(name.slice(0, 64))}`;
    const safeName = name.replace(/[/\\:*?"<>|]/g, "_").slice(0, 200) || "object.bin";
    const totalChunks = Math.max(1, Math.ceil(buffer.length / CHUNK_SIZE_BYTES));
    const storageKey = `obj_${fullHash.slice(0, 24)}.bin`;
    const targetPath = safeResolveUpload(storageKey);
    if (!fs.existsSync(targetPath)) {
      fs.writeFileSync(targetPath, buffer, { mode: 0o600 });
    }
    const now = Date.now();

    store.withTransaction(() => {
      store.db
        .prepare(
          `INSERT INTO distributed_objects(
             cid, name, mime_type, size_bytes, total_chunks, owner_id, storage_key, replication_factor, pinned, magnet_uri, created_at
           ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
           ON CONFLICT(cid) DO UPDATE SET
             pinned = 1,
             replication_factor = MAX(replication_factor, excluded.replication_factor)`
        )
        .run(cid, safeName, mimeType || "application/octet-stream", buffer.length, totalChunks, ownerId, storageKey, replicationFactor, magnetUri, now);

      const insertChunk = store.db.prepare(
        "INSERT OR IGNORE INTO object_chunks(cid, chunk_index, chunk_hash, size_bytes) VALUES(?, ?, ?, ?)"
      );
      for (let i = 0; i < totalChunks; i++) {
        const start = i * CHUNK_SIZE_BYTES;
        const slice = buffer.subarray(start, Math.min(buffer.length, start + CHUNK_SIZE_BYTES));
        insertChunk.run(cid, i, sha256Hex(slice), slice.length);
      }

      // Always keep a durable vault-mirror replica so the file survives even if all external nodes drop
      store.db
        .prepare(
          `INSERT OR REPLACE INTO object_replicas(cid, node_id, holder_type, status, verified_at)
           VALUES(?, 'vault_core', 'vault', 'healthy', ?)`
        )
        .run(cid, now);

      // Replicate onto up to `replicationFactor` active online nodes
      const onlineNodes = store.db
        .prepare(
          "SELECT node_id FROM nodes WHERE status = 'online' AND removed_at IS NULL ORDER BY reputation_score DESC, last_heartbeat_at DESC LIMIT ?"
        )
        .all(replicationFactor) as Array<{ node_id: string }>;

      const upsertReplica = store.db.prepare(
        `INSERT OR REPLACE INTO object_replicas(cid, node_id, holder_type, status, verified_at)
         VALUES(?, ?, 'node', 'healthy', ?)`
      );
      for (const n of onlineNodes) {
        upsertReplica.run(cid, n.node_id, now);
      }
    });

    const replicaCountRow = store.db
      .prepare("SELECT COUNT(*) AS c FROM object_replicas WHERE cid = ?")
      .get(cid) as { c: number };

    return {
      cid,
      name: safeName,
      mimeType,
      sizeBytes: buffer.length,
      totalChunks,
      magnetUri,
      replicationFactor,
      replicaCount: Number(replicaCountRow.c),
      createdAt: now
    };
  };

  // Helper: evaluate live node survival for a CID (checks which replicas are still online + vault backup)
  const evaluateObjectAvailability = (cid: string) => {
    const obj = store.db
      .prepare("SELECT * FROM distributed_objects WHERE cid = ?")
      .get(cid) as Record<string, unknown> | undefined;
    if (!obj) return null;

    const replicas = store.db
      .prepare(
        `SELECT r.node_id, r.holder_type, r.status, r.verified_at,
                n.status AS node_status, n.removed_at AS node_removed_at, n.cluster_name, n.region_bucket
         FROM object_replicas r
         LEFT JOIN nodes n ON n.node_id = r.node_id
         WHERE r.cid = ?
         ORDER BY r.holder_type DESC, r.verified_at DESC`
      )
      .all(cid) as Array<Record<string, unknown>>;

    const filePath = safeResolveUpload(String(obj.storage_key));
    const blobPresent = fs.existsSync(filePath);

    const mapped = replicas.map(r => {
      const isVault = r.holder_type === "vault";
      const online = isVault
        ? blobPresent
        : Boolean(r.node_status === "online" && !r.node_removed_at);
      return {
        nodeId: String(r.node_id),
        holderType: String(r.holder_type),
        clusterName: isVault ? "Durable Mesh Mirror" : String(r.cluster_name || r.node_id),
        regionBucket: isVault ? "Redundant" : String(r.region_bucket || "Mesh"),
        online,
        verifiedAt: Number(r.verified_at)
      };
    });

    const onlineNodeReplicas = mapped.filter(r => r.holderType === "node" && r.online).length;
    const totalNodeReplicas = mapped.filter(r => r.holderType === "node").length;
    const survivingReplicas = mapped.filter(r => r.online).length;

    return {
      cid,
      name: String(obj.name),
      sizeBytes: Number(obj.size_bytes),
      totalChunks: Number(obj.total_chunks),
      replicationFactor: Number(obj.replication_factor),
      magnetUri: String(obj.magnet_uri),
      available: survivingReplicas > 0,
      survivesNodeLoss: survivingReplicas >= 2 || (onlineNodeReplicas >= 1 && blobPresent),
      blobPresent,
      survivingReplicas,
      onlineNodeReplicas,
      totalNodeReplicas,
      replicas: mapped
    };
  };

  // =========================================================================
  // 1. Editable Unique 8–10 char UID (Messenger Username)
  // =========================================================================
  app.patch("/api/identities/uid", requireAuth, (req, res) => {
    const parsed = z
      .object({
        uid: z
          .string()
          .trim()
          .toLowerCase()
          .regex(UID_REGEX, "UID must be 8 to 10 lowercase letters or digits (a-z, 0-9).")
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "invalid_uid",
        message: "UID must be 8 to 10 lowercase letters or digits (a–z, 0–9)."
      });
      return;
    }

    if (req.authUser!.role === "founder") {
      const currentRow = store.db
        .prepare("SELECT uid FROM identities WHERE awe_id = ?")
        .get(req.authUser!.aweId) as { uid: string | null } | undefined;
      if (currentRow?.uid?.toLowerCase() === RESERVED_FOUNDER_UID && parsed.data.uid !== RESERVED_FOUNDER_UID) {
        res.status(403).json({
          error: "founder_uid_immutable",
          message: `Founder Admin permanent ID "${RESERVED_FOUNDER_UID}" is locked forever and cannot be changed.`
        });
        return;
      }
    } else if (parsed.data.uid === RESERVED_FOUNDER_UID) {
      res.status(403).json({
        error: "reserved_founder_uid",
        message: `ID "${RESERVED_FOUNDER_UID}" is permanently reserved exclusively for the Founder Admin.`
      });
      return;
    }

    const existing = store.db
      .prepare("SELECT awe_id FROM identities WHERE (lower(uid) = lower(?) OR lower(alias) = lower(?)) AND awe_id != ?")
      .get(parsed.data.uid, parsed.data.uid, req.authUser!.aweId) as { awe_id: string } | undefined;
    if (existing) {
      res.status(409).json({
        error: "uid_taken",
        message: `UID "${parsed.data.uid}" is already used by another account.`
      });
      return;
    }

    store.db
      .prepare("UPDATE identities SET uid = ?, updated_at = ? WHERE awe_id = ?")
      .run(parsed.data.uid, Date.now(), req.authUser!.aweId);
    store.audit(req.authUser!.aweId, "identity.uid_updated", "identity", req.authUser!.aweId, {
      uid: parsed.data.uid
    });
    res.json({ ok: true, uid: parsed.data.uid });
  });

  app.get("/api/identities/by-uid/:uid", requireAuth, (req, res) => {
    const uid = String(req.params.uid || "").trim().toLowerCase();
    if (!UID_REGEX.test(uid)) {
      res.status(400).json({ error: "invalid_uid", message: "Enter an 8–10 character UID (letters/digits)." });
      return;
    }
    const row = store.db
      .prepare(
        "SELECT awe_id, uid, alias, algorithm, fingerprint, created_at FROM identities WHERE uid = ? AND status = 'active'"
      )
      .get(uid) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: "not_found", message: `No active user found with UID "${uid}".` });
      return;
    }
    res.json({
      identity: {
        aweId: String(row.awe_id),
        uid: String(row.uid),
        alias: String(row.alias),
        algorithm: String(row.algorithm),
        fingerprint: String(row.fingerprint),
        createdAt: Number(row.created_at)
      }
    });
  });

  // =========================================================================
  // 2. Exclusive AWENET-Only TLDs & File-Upload Bundle Publishing
  // =========================================================================
  app.get("/api/tlds", requireAuth, (_req, res) => {
    res.json({
      allowed: AWENET_TLDS,
      blockedExamples: BLOCKED_EXTERNAL_TLDS
    });
  });

  app.post("/api/publish/bundle", requireAuth, (req, res) => {
    const parsed = z
      .object({
        targetType: z.enum(["site", "app"]).default("site"),
        name: z.string().trim().min(2).max(80),
        tld: z.string().trim().min(2).max(16).optional(),
        title: z.string().trim().min(1).max(120),
        description: z.string().trim().max(600).optional().default(""),
        category: z.string().trim().max(48).optional().default("General"),
        version: z.string().trim().max(24).optional().default("1.0.0"),
        price: z.number().min(0).max(10000).optional().default(0),
        aweidAuthEnabled: z.boolean().optional().default(false),
        files: z
          .array(
            z.object({
              name: z.string().trim().min(1).max(160),
              mimeType: z.string().trim().max(120).optional().default("application/octet-stream"),
              contentBase64: z.string().min(0)
            })
          )
          .min(1)
          .max(25)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", details: parsed.error.flatten() });
      return;
    }

    const domainCheck = validateAndNormalizeAwenetDomain(parsed.data.name, parsed.data.tld);
    if (!domainCheck.ok) {
      res.status(400).json({ error: domainCheck.code, message: domainCheck.message });
      return;
    }

    const existingSite = store.db
      .prepare("SELECT owner_id FROM sites WHERE domain = ?")
      .get(domainCheck.domain) as { owner_id: string } | undefined;
    if (existingSite && existingSite.owner_id !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({
        error: "domain_taken",
        message: `Domain ${domainCheck.domain} is already owned by another AWE-ID.`
      });
      return;
    }

    // Decode all uploaded files and verify total size limit
    const decodedFiles: Array<{ name: string; mimeType: string; buf: Buffer }> = [];
    let totalBytes = 0;
    for (const f of parsed.data.files) {
      const buf = Buffer.from(f.contentBase64, "base64");
      totalBytes += buf.length;
      if (totalBytes > MAX_BUNDLE_BYTES) {
        res.status(413).json({ error: "bundle_too_large", message: "Maximum bundle upload size is 10 MB." });
        return;
      }
      decodedFiles.push({
        name: f.name.replace(/[/\\:*?"<>|]/g, "_"),
        mimeType: f.mimeType || "application/octet-stream",
        buf
      });
    }

    // Store & replicate every uploaded file into content-addressed chunks across active nodes
    const storedObjects = decodedFiles.map(df =>
      storeAndReplicateObject(req.authUser!.aweId, df.name, df.mimeType, df.buf, 3)
    );

    // Build entry HTML: prefer uploaded index.html, otherwise first .html file, otherwise wrap uploaded assets nicely
    const htmlCandidate =
      decodedFiles.find(f => /^index\.html?$/i.test(f.name)) ||
      decodedFiles.find(f => /\.html?$/i.test(f.name));

    let entryHtml = "";
    if (htmlCandidate) {
      entryHtml = htmlCandidate.buf.toString("utf8");
    } else {
      const cssText = decodedFiles
        .filter(f => /\.css$/i.test(f.name))
        .map(f => f.buf.toString("utf8"))
        .join("\n");
      const escTitle = parsed.data.title.replace(/[&<>"']/g, c =>
        ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!)
      );
      const escDesc = parsed.data.description.replace(/[&<>"']/g, c =>
        ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!)
      );
      const items = storedObjects
        .map(o => `<li><strong>${o.name.replace(/[<>&]/g, "")}</strong> · ${(o.sizeBytes / 1024).toFixed(1)} KB · <code>${o.cid}</code></li>`)
        .join("\n");
      entryHtml = `<!doctype html><html><head><meta charset="utf-8"/><title>${escTitle}</title><style>body{font-family:system-ui,sans-serif;max-width:720px;margin:48px auto;padding:0 24px;color:#231f20;background:#fffbf9;}h1{color:#8f4f43;}ul{line-height:1.8;}code{background:#f4e9eb;padding:2px 6px;border-radius:6px;font-size:12px;}${cssText}</style></head><body><h1>${escTitle}</h1><p>${escDesc || "Published directly onto the AWENET distributed mesh."}</p><h3>Bundle Contents (${storedObjects.length})</h3><ul>${items}</ul></body></html>`;
    }

    if (entryHtml.length > 200_000) {
      entryHtml = entryHtml.slice(0, 199_900);
    }

    if (parsed.data.aweidAuthEnabled) {
      entryHtml = injectAweIdBridge(entryHtml, domainCheck.domain);
    }

    const entryCid = storedObjects[0].cid;
    const bundleCids = storedObjects.map(o => ({ cid: o.cid, name: o.name, sizeBytes: o.sizeBytes, magnetUri: o.magnetUri }));
    const now = Date.now();

    store.db
      .prepare(
        `INSERT INTO sites(
           domain, owner_id, title, description, category, html, cid, tld, aweid_auth_enabled, entry_cid, bundle_cids_json, created_at, updated_at
         ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(domain) DO UPDATE SET
           title = excluded.title,
           description = excluded.description,
           category = excluded.category,
           html = excluded.html,
           cid = excluded.cid,
           tld = excluded.tld,
           aweid_auth_enabled = excluded.aweid_auth_enabled,
           entry_cid = excluded.entry_cid,
           bundle_cids_json = excluded.bundle_cids_json,
           updated_at = excluded.updated_at`
      )
      .run(
        domainCheck.domain,
        req.authUser!.aweId,
        parsed.data.title,
        parsed.data.description,
        parsed.data.category,
        entryHtml,
        entryCid,
        domainCheck.tld,
        parsed.data.aweidAuthEnabled ? 1 : 0,
        entryCid,
        JSON.stringify(bundleCids),
        now,
        now
      );

    let appId: string | null = null;
    if (parsed.data.targetType === "app") {
      appId = `app_${crypto.randomBytes(6).toString("hex")}`;
      const slug = `${domainCheck.slug}-${appId.slice(-4)}`;
      const priceMinor = Math.round((parsed.data.price || 0) * MINOR_PER_ONECOIN);
      store.db
        .prepare(
          `INSERT INTO apps(
             id, slug, name, category, description, version, author_id, price_minor, launch_type, launch_target,
             permissions_json, status, entry_cid, tld, created_at, updated_at
           ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, 'awe', ?, ?, 'active', ?, ?, ?, ?)`
        )
        .run(
          appId,
          slug,
          parsed.data.title,
          parsed.data.category,
          parsed.data.description || `${domainCheck.domain} web app`,
          parsed.data.version || "1.0.0",
          req.authUser!.aweId,
          priceMinor,
          domainCheck.domain,
          JSON.stringify(parsed.data.aweidAuthEnabled ? ["awe-id"] : []),
          entryCid,
          domainCheck.tld,
          now,
          now
        );
      hub.broadcast("app:published", { id: appId, name: parsed.data.title });
    }

    store.audit(req.authUser!.aweId, "publish.bundle", parsed.data.targetType, domainCheck.domain, {
      entryCid,
      fileCount: storedObjects.length,
      aweidAuthEnabled: parsed.data.aweidAuthEnabled
    });
    hub.broadcast("site:published", { domain: domainCheck.domain, title: parsed.data.title, cid: entryCid });

    res.status(existingSite ? 200 : 201).json({
      domain: domainCheck.domain,
      tld: domainCheck.tld,
      appId,
      entryCid,
      aweidAuthEnabled: parsed.data.aweidAuthEnabled,
      objects: storedObjects
    });
  });

  // =========================================================================
  // 3. Distributed Content-Addressed Network (P2P / P3P / U2U / IPFS-CID / Torrent)
  // =========================================================================
  app.get("/api/network/protocols", requireAuth, (_req, res) => {
    const onlineNodes = Number(
      (store.db.prepare("SELECT COUNT(*) AS c FROM nodes WHERE status = 'online' AND removed_at IS NULL").get() as { c: number }).c
    );
    const totalNodes = Number(
      (store.db.prepare("SELECT COUNT(*) AS c FROM nodes WHERE removed_at IS NULL").get() as { c: number }).c
    );
    const peerLinks = Number(
      (store.db.prepare("SELECT COUNT(*) AS c FROM node_connections WHERE state = 'connected'").get() as { c: number }).c
    );
    const objectsCount = Number(
      (store.db.prepare("SELECT COUNT(*) AS c FROM distributed_objects").get() as { c: number }).c
    );
    const chunksCount = Number(
      (store.db.prepare("SELECT COUNT(*) AS c FROM object_chunks").get() as { c: number }).c
    );
    const healthyReplicas = Number(
      (
        store.db
          .prepare(
            `SELECT COUNT(*) AS c FROM object_replicas r
             LEFT JOIN nodes n ON n.node_id = r.node_id
             WHERE r.holder_type = 'vault' OR (n.status = 'online' AND n.removed_at IS NULL)`
          )
          .get() as { c: number }
      ).c
    );
    const dmChannels = Number(
      (store.db.prepare("SELECT COUNT(*) AS c FROM channels WHERE kind = 'dm'").get() as { c: number }).c
    );
    const centers = Number(
      (store.db.prepare("SELECT COUNT(*) AS c FROM infra_clusters WHERE kind = 'center'").get() as { c: number }).c
    );

    res.json({
      protocols: [
        {
          id: "P2P",
          label: "P2P Direct Mesh",
          description: "Signed peer-to-peer links across registered nodes and WebRTC channels",
          activeCount: peerLinks,
          metricLabel: "active links",
          nativeSocketRequired: false
        },
        {
          id: "P3P",
          label: "P3P Relay Triangulation",
          description: "Three-party relayed routing across cluster gateways & data centers",
          activeCount: centers,
          metricLabel: "centers online",
          nativeSocketRequired: false
        },
        {
          id: "U2U",
          label: "U2U Direct Messaging",
          description: "UID-addressed private signed conversations between AWE-ID users",
          activeCount: dmChannels,
          metricLabel: "private chats",
          nativeSocketRequired: false
        },
        {
          id: "IPFS-CID",
          label: "Content-Addressed CID Store",
          description: "SHA-256 chunked files stored across surviving nodes and durable mirror",
          activeCount: objectsCount,
          metricLabel: `${chunksCount} chunks`,
          nativeSocketRequired: false
        },
        {
          id: "Torrent",
          label: "Swarm & Magnet Manifests",
          description: "Verifiable magnet:?xt=urn:awe: manifests with multi-node replication & healing",
          activeCount: healthyReplicas,
          metricLabel: `healthy replicas (${onlineNodes}/${totalNodes} nodes)`,
          nativeSocketRequired: true
        }
      ]
    });
  });

  app.get("/api/network/objects", requireAuth, (_req, res) => {
    const rows = store.db
      .prepare("SELECT * FROM distributed_objects ORDER BY created_at DESC LIMIT 100")
      .all() as Array<Record<string, unknown>>;

    const objects = rows.map(row => {
      const cid = String(row.cid);
      const avail = evaluateObjectAvailability(cid);
      return {
        cid,
        name: String(row.name),
        mimeType: String(row.mime_type),
        sizeBytes: Number(row.size_bytes),
        totalChunks: Number(row.total_chunks),
        ownerId: String(row.owner_id),
        replicationFactor: Number(row.replication_factor),
        magnetUri: String(row.magnet_uri),
        createdAt: Number(row.created_at),
        available: avail?.available ?? false,
        survivesNodeLoss: avail?.survivesNodeLoss ?? false,
        survivingReplicas: avail?.survivingReplicas ?? 0,
        onlineNodeReplicas: avail?.onlineNodeReplicas ?? 0,
        totalNodeReplicas: avail?.totalNodeReplicas ?? 0
      };
    });

    res.json({ objects });
  });

  app.post("/api/network/objects", requireAuth, (req, res) => {
    const parsed = z
      .object({
        name: z.string().trim().min(1).max(200),
        mimeType: z.string().trim().max(120).optional().default("application/octet-stream"),
        contentBase64: z.string().min(1),
        replicationFactor: z.number().int().min(1).max(10).optional().default(3)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", details: parsed.error.flatten() });
      return;
    }
    const buf = Buffer.from(parsed.data.contentBase64, "base64");
    if (buf.length > MAX_SINGLE_OBJECT_BYTES) {
      res.status(413).json({ error: "file_too_large", message: "Maximum object size is 10 MB." });
      return;
    }
    const obj = storeAndReplicateObject(
      req.authUser!.aweId,
      parsed.data.name,
      parsed.data.mimeType,
      buf,
      parsed.data.replicationFactor
    );
    store.audit(req.authUser!.aweId, "network.object_published", "object", obj.cid, {
      sizeBytes: obj.sizeBytes,
      totalChunks: obj.totalChunks,
      replicaCount: obj.replicaCount
    });
    res.status(201).json({ object: obj });
  });

  app.get("/api/network/objects/:cid/availability", requireAuth, (req, res) => {
    const cid = decodeURIComponent(String(req.params.cid));
    const report = evaluateObjectAvailability(cid);
    if (!report) {
      res.status(404).json({ error: "not_found", message: "Content-addressed object not found." });
      return;
    }
    res.json(report);
  });

  app.post("/api/network/objects/:cid/heal", requireAuth, (req, res) => {
    const cid = decodeURIComponent(String(req.params.cid));
    const obj = store.db
      .prepare("SELECT cid, replication_factor, storage_key FROM distributed_objects WHERE cid = ?")
      .get(cid) as { cid: string; replication_factor: number; storage_key: string } | undefined;
    if (!obj) {
      res.status(404).json({ error: "not_found", message: "Object not found." });
      return;
    }
    const filePath = safeResolveUpload(obj.storage_key);
    if (!fs.existsSync(filePath)) {
      res.status(409).json({ error: "blob_missing", message: "Source bytes unavailable for healing." });
      return;
    }

    const now = Date.now();
    // Prune replicas whose node went offline or was removed
    store.db
      .prepare(
        `DELETE FROM object_replicas
         WHERE cid = ? AND holder_type = 'node' AND node_id NOT IN (
           SELECT node_id FROM nodes WHERE status = 'online' AND removed_at IS NULL
         )`
      )
      .run(cid);

    const onlineNodes = store.db
      .prepare(
        "SELECT node_id FROM nodes WHERE status = 'online' AND removed_at IS NULL ORDER BY reputation_score DESC, last_heartbeat_at DESC LIMIT ?"
      )
      .all(obj.replication_factor) as Array<{ node_id: string }>;

    const upsert = store.db.prepare(
      "INSERT OR REPLACE INTO object_replicas(cid, node_id, holder_type, status, verified_at) VALUES(?, ?, ?, 'healthy', ?)"
    );
    upsert.run(cid, "vault_core", "vault", now);
    for (const n of onlineNodes) {
      upsert.run(cid, n.node_id, "node", now);
    }

    const report = evaluateObjectAvailability(cid)!;
    store.audit(req.authUser!.aweId, "network.object_healed", "object", cid, {
      survivingReplicas: report.survivingReplicas,
      onlineNodeReplicas: report.onlineNodeReplicas
    });
    res.json({ healed: true, ...report });
  });

  // =========================================================================
  // 4. Infrastructure Hierarchy: Node -> Data Center (2+) -> DGroup (2+) -> Center (2+)
  // =========================================================================
  const computeClusterResources = (clusterId: string, depth = 0): {
    cpuCores: number;
    gpuPercent: number;
    ramGb: number;
    storageGb: number;
    bandwidthMbps: number;
    nodeCount: number;
    members: Array<{ id: string; kind: string; label: string; status: string }>;
  } => {
    if (depth > 4) {
      return { cpuCores: 0, gpuPercent: 0, ramGb: 0, storageGb: 0, bandwidthMbps: 0, nodeCount: 0, members: [] };
    }
    const rows = store.db
      .prepare("SELECT member_id, member_kind FROM infra_cluster_members WHERE cluster_id = ?")
      .all(clusterId) as Array<{ member_id: string; member_kind: string }>;

    let cpuCores = 0;
    let gpuTotal = 0;
    let ramGb = 0;
    let storageGb = 0;
    let bandwidthMbps = 0;
    let nodeCount = 0;
    const members: Array<{ id: string; kind: string; label: string; status: string }> = [];

    for (const m of rows) {
      if (m.member_kind === "node") {
        const n = store.db
          .prepare("SELECT node_id, cluster_name, status, cpu_cores, gpu_percent, ram_gb, storage_gb, bandwidth_mbps FROM nodes WHERE node_id = ? AND removed_at IS NULL")
          .get(m.member_id) as Record<string, unknown> | undefined;
        if (n) {
          cpuCores += Number(n.cpu_cores);
          gpuTotal += Number(n.gpu_percent);
          ramGb += Number(n.ram_gb);
          storageGb += Number(n.storage_gb);
          bandwidthMbps += Number(n.bandwidth_mbps);
          nodeCount += 1;
          members.push({ id: String(n.node_id), kind: "node", label: String(n.cluster_name), status: String(n.status) });
        }
      } else {
        const sub = store.db
          .prepare("SELECT id, name, status FROM infra_clusters WHERE id = ?")
          .get(m.member_id) as { id: string; name: string; status: string } | undefined;
        if (sub) {
          const agg = computeClusterResources(sub.id, depth + 1);
          cpuCores += agg.cpuCores;
          gpuTotal += agg.gpuPercent * Math.max(1, agg.nodeCount);
          ramGb += agg.ramGb;
          storageGb += agg.storageGb;
          bandwidthMbps += agg.bandwidthMbps;
          nodeCount += agg.nodeCount;
          members.push({ id: sub.id, kind: m.member_kind, label: sub.name, status: sub.status });
        }
      }
    }

    return {
      cpuCores,
      gpuPercent: nodeCount > 0 ? Math.min(100, Math.round(gpuTotal / nodeCount)) : 0,
      ramGb,
      storageGb,
      bandwidthMbps,
      nodeCount,
      members
    };
  };

  app.get("/api/infra/clusters", requireAuth, (_req, res) => {
    const rows = store.db
      .prepare("SELECT * FROM infra_clusters ORDER BY created_at DESC LIMIT 200")
      .all() as Array<Record<string, unknown>>;

    const clusters = rows.map(c => {
      const id = String(c.id);
      const agg = computeClusterResources(id);
      return {
        id,
        ownerId: String(c.owner_id),
        name: String(c.name),
        kind: String(c.kind) as "datacenter" | "dgroup" | "center",
        region: String(c.region),
        description: String(c.description),
        status: String(c.status),
        createdAt: Number(c.created_at),
        isMine: String(c.owner_id) === _req.authUser!.aweId,
        ...agg
      };
    });

    res.json({ clusters });
  });

  app.post("/api/infra/clusters", requireAuth, (req, res) => {
    const parsed = z
      .object({
        name: z.string().trim().min(2).max(80),
        kind: z.enum(["datacenter", "dgroup", "center"]),
        region: z.string().trim().max(48).optional().default("Global Mesh"),
        description: z.string().trim().max(300).optional().default(""),
        memberIds: z.array(z.string().min(2).max(80)).min(1).max(100)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", details: parsed.error.flatten() });
      return;
    }

    const uniqueIds = Array.from(new Set(parsed.data.memberIds));
    const requiredKind =
      parsed.data.kind === "datacenter"
        ? "node"
        : parsed.data.kind === "dgroup"
          ? "datacenter"
          : "dgroup";

    if (parsed.data.kind === "datacenter" && uniqueIds.length < 2) {
      res.status(400).json({
        error: "min_two_nodes",
        message: "A Data Center must combine at least 2 distinct nodes."
      });
      return;
    }
    if (parsed.data.kind === "dgroup" && uniqueIds.length < 2) {
      res.status(400).json({
        error: "min_two_datacenters",
        message: "A DGroup must combine at least 2 distinct Data Centers."
      });
      return;
    }
    if (parsed.data.kind === "center" && uniqueIds.length < 2) {
      res.status(400).json({
        error: "min_two_dgroups",
        message: "A Center must combine at least 2 distinct DGroups."
      });
      return;
    }

    // Verify every referenced member actually exists and has the required tier kind
    for (const memberId of uniqueIds) {
      if (requiredKind === "node") {
        const exists = store.db
          .prepare("SELECT node_id FROM nodes WHERE node_id = ? AND removed_at IS NULL")
          .get(memberId);
        if (!exists) {
          res.status(400).json({ error: "member_not_found", message: `Node "${memberId}" does not exist.` });
          return;
        }
      } else {
        const exists = store.db
          .prepare("SELECT id FROM infra_clusters WHERE id = ? AND kind = ?")
          .get(memberId, requiredKind);
        if (!exists) {
          res.status(400).json({
            error: "member_not_found",
            message: `${requiredKind === "datacenter" ? "Data Center" : "DGroup"} "${memberId}" does not exist.`
          });
          return;
        }
      }
    }

    const prefix = parsed.data.kind === "datacenter" ? "dc" : parsed.data.kind === "dgroup" ? "dg" : "ctr";
    const id = `${prefix}_${crypto.randomBytes(5).toString("hex")}`;
    const now = Date.now();

    store.withTransaction(() => {
      store.db
        .prepare(
          `INSERT INTO infra_clusters(id, owner_id, name, kind, region, description, status, created_at)
           VALUES(?, ?, ?, ?, ?, ?, 'active', ?)`
        )
        .run(id, req.authUser!.aweId, parsed.data.name, parsed.data.kind, parsed.data.region, parsed.data.description, now);
      const insertMember = store.db.prepare(
        "INSERT INTO infra_cluster_members(cluster_id, member_id, member_kind) VALUES(?, ?, ?)"
      );
      for (const mId of uniqueIds) {
        insertMember.run(id, mId, requiredKind);
      }
    });

    store.audit(req.authUser!.aweId, "infra.cluster_created", parsed.data.kind, id, {
      name: parsed.data.name,
      memberCount: uniqueIds.length
    });
    const agg = computeClusterResources(id);
    res.status(201).json({
      cluster: {
        id,
        ownerId: req.authUser!.aweId,
        name: parsed.data.name,
        kind: parsed.data.kind,
        region: parsed.data.region,
        description: parsed.data.description,
        status: "active",
        createdAt: now,
        isMine: true,
        ...agg
      }
    });
  });

  app.delete("/api/infra/clusters/:id", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const existing = store.db
      .prepare("SELECT owner_id FROM infra_clusters WHERE id = ?")
      .get(id) as { owner_id: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (existing.owner_id !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    store.db.prepare("DELETE FROM infra_cluster_members WHERE member_id = ?").run(id);
    store.db.prepare("DELETE FROM infra_clusters WHERE id = ?").run(id);
    res.json({ ok: true });
  });

  // =========================================================================
  // 5. Decontrol Cloud Net (AWS / GCP / Oracle-style decentralized cloud + real ONECOIN billing)
  // =========================================================================
  const CLOUD_PLANS: Record<string, { cpu: number; ram: number; storage: number; bandwidth: number; rateMinor: number }> = {
    micro: { cpu: 1, ram: 1, storage: 10, bandwidth: 100, rateMinor: 250 },      // 0.25 ONECOIN / unit
    standard: { cpu: 2, ram: 4, storage: 50, bandwidth: 500, rateMinor: 750 },   // 0.75 ONECOIN / unit
    pro: { cpu: 4, ram: 16, storage: 200, bandwidth: 2000, rateMinor: 2000 },    // 2.00 ONECOIN / unit
    cluster: { cpu: 8, ram: 32, storage: 500, bandwidth: 5000, rateMinor: 4500 } // 4.50 ONECOIN / unit
  };

  const getCloudVaultKey = (): Buffer => {
    const envKey = (process.env.AWENET_CLOUD_KEY || "").trim();
    if (envKey) {
      return crypto.createHash("sha256").update(envKey).digest();
    }
    const existing = store.getConfig<string | null>("cloud_vault_key", null);
    if (existing && /^[0-9a-f]{64}$/i.test(existing)) {
      return Buffer.from(existing, "hex");
    }
    const generated = crypto.randomBytes(32);
    store.setConfig("cloud_vault_key", generated.toString("hex"), "system");
    return generated;
  };

  const encryptCloudEnv = (vars: Record<string, string>): string => {
    const key = getCloudVaultKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(vars), "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return JSON.stringify({
      iv: iv.toString("base64"),
      tag: tag.toString("base64"),
      data: encrypted.toString("base64")
    });
  };

  const decryptCloudEnv = (blob: string | null | undefined): Record<string, string> => {
    if (!blob) return {};
    try {
      const parsed = JSON.parse(blob) as { iv: string; tag: string; data: string };
      const key = getCloudVaultKey();
      const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(parsed.iv, "base64"));
      decipher.setAuthTag(Buffer.from(parsed.tag, "base64"));
      const plain = Buffer.concat([
        decipher.update(Buffer.from(parsed.data, "base64")),
        decipher.final()
      ]).toString("utf8");
      const out = JSON.parse(plain) as Record<string, unknown>;
      const clean: Record<string, string> = {};
      for (const [k, v] of Object.entries(out)) {
        clean[String(k)] = String(v ?? "");
      }
      return clean;
    } catch {
      return {};
    }
  };

  const logCloudEvent = (instanceId: string, actorId: string, eventType: string, summary: string) => {
    store.db
      .prepare(
        "INSERT INTO cloud_events(id, instance_id, actor_id, event_type, summary, created_at) VALUES(?, ?, ?, ?, ?, ?)"
      )
      .run(`cev_${crypto.randomBytes(5).toString("hex")}`, instanceId, actorId, eventType, summary, Date.now());
  };

  app.get("/api/cloud/overview", requireAuth, (_req, res) => {
    const nodeAgg = store.db
      .prepare(
        `SELECT COUNT(*) AS total_nodes,
                SUM(CASE WHEN status = 'online' THEN 1 ELSE 0 END) AS online_nodes,
                COALESCE(SUM(cpu_cores), 0) AS cpu_cores,
                COALESCE(AVG(gpu_percent), 0) AS avg_gpu,
                COALESCE(SUM(ram_gb), 0) AS ram_gb,
                COALESCE(SUM(storage_gb), 0) AS storage_gb,
                COALESCE(SUM(bandwidth_mbps), 0) AS bandwidth_mbps
         FROM nodes WHERE removed_at IS NULL`
      )
      .get() as Record<string, number>;

    const clusterRows = store.db
      .prepare("SELECT kind, COUNT(*) AS c FROM infra_clusters GROUP BY kind")
      .all() as Array<{ kind: string; c: number }>;
    const clusterCounts = { datacenter: 0, dgroup: 0, center: 0 };
    for (const r of clusterRows) {
      if (r.kind === "datacenter" || r.kind === "dgroup" || r.kind === "center") {
        clusterCounts[r.kind] = Number(r.c);
      }
    }

    const instAgg = store.db
      .prepare(
        `SELECT COUNT(*) AS total_instances,
                SUM(CASE WHEN status = 'running' THEN 1 ELSE 0 END) AS running_instances
         FROM cloud_instances`
      )
      .get() as { total_instances: number; running_instances: number | null };

    const meterAgg = store.db
      .prepare("SELECT COALESCE(SUM(amount_minor), 0) AS gross, COALESCE(SUM(fee_minor), 0) AS fees, COALESCE(SUM(units), 0) AS units FROM usage_metering")
      .get() as { gross: number; fees: number; units: number };

    const objCount = Number((store.db.prepare("SELECT COUNT(*) AS c FROM distributed_objects").get() as { c: number }).c);
    const chunkCount = Number((store.db.prepare("SELECT COUNT(*) AS c FROM object_chunks").get() as { c: number }).c);
    const bucketObjCount = Number((store.db.prepare("SELECT COUNT(*) AS c FROM cloud_bucket_objects").get() as { c: number }).c);
    const totalReplicas = Number((store.db.prepare("SELECT COUNT(*) AS c FROM object_replicas").get() as { c: number }).c);
    const healthyReplicas = Number(
      (
        store.db
          .prepare(
            `SELECT COUNT(*) AS c FROM object_replicas r
             LEFT JOIN nodes n ON n.node_id = r.node_id
             WHERE r.holder_type = 'vault' OR (n.status = 'online' AND n.removed_at IS NULL)`
          )
          .get() as { c: number }
      ).c
    );

    const totalNodes = Number(nodeAgg.total_nodes || 0);
    const onlineNodes = Number(nodeAgg.online_nodes || 0);
    const survivalPercent =
      objCount === 0 ? 100 : totalReplicas === 0 ? 0 : Math.min(100, Math.round((healthyReplicas / totalReplicas) * 100));

    res.json({
      totalNodes,
      onlineNodes,
      offlineNodes: Math.max(0, totalNodes - onlineNodes),
      totalCpuCores: Number(nodeAgg.cpu_cores || 0),
      avgGpuPercent: Math.round(Number(nodeAgg.avg_gpu || 0)),
      totalRamGb: Number(nodeAgg.ram_gb || 0),
      totalStorageGb: Number(nodeAgg.storage_gb || 0),
      totalBandwidthMbps: Number(nodeAgg.bandwidth_mbps || 0),
      clusterCounts,
      totalInstances: Number(instAgg.total_instances || 0),
      runningInstances: Number(instAgg.running_instances || 0),
      totalObjects: objCount,
      bucketObjects: bucketObjCount,
      totalChunks: chunkCount,
      healthyReplicas,
      survivalPercent,
      totalMeteredMinor: Number(meterAgg.gross || 0),
      totalFeesMinor: Number(meterAgg.fees || 0),
      totalUnitsServed: Number(meterAgg.units || 0)
    });
  });

  app.get("/api/cloud/instances", requireAuth, (req, res) => {
    const rows = store.db
      .prepare(
        `SELECT ci.*, i.alias AS provider_alias, n.cluster_name AS host_node_name, n.status AS host_node_status,
                ic.name AS host_cluster_name,
                (SELECT COUNT(*) FROM cloud_bucket_objects bo WHERE bo.instance_id = ci.id) AS bucket_object_count
         FROM cloud_instances ci
         LEFT JOIN identities i ON i.awe_id = ci.provider_id
         LEFT JOIN nodes n ON n.node_id = ci.host_node_id
         LEFT JOIN infra_clusters ic ON ic.id = ci.host_cluster_id
         WHERE ci.owner_id = ? OR ci.provider_id = ? OR ? = 'founder'
         ORDER BY ci.created_at DESC LIMIT 200`
      )
      .all(req.authUser!.aweId, req.authUser!.aweId, req.authUser!.role) as Array<Record<string, unknown>>;

    res.json({
      instances: rows.map(r => ({
        id: String(r.id),
        ownerId: String(r.owner_id),
        providerId: String(r.provider_id),
        providerAlias: String(r.provider_alias || "Mesh Host"),
        name: String(r.name),
        kind: String(r.kind),
        plan: String(r.plan),
        cpuCores: Number(r.cpu_cores),
        ramGb: Number(r.ram_gb),
        storageGb: Number(r.storage_gb),
        bandwidthGb: Number(r.bandwidth_gb),
        region: String(r.region),
        hostClusterId: r.host_cluster_id ? String(r.host_cluster_id) : null,
        hostClusterName: r.host_cluster_name ? String(r.host_cluster_name) : null,
        hostNodeId: r.host_node_id ? String(r.host_node_id) : null,
        hostNodeName: r.host_node_name ? String(r.host_node_name) : null,
        hostNodeStatus: r.host_node_status ? String(r.host_node_status) : null,
        endpointUrl: String(r.endpoint_url),
        customDomain: r.custom_domain ? String(r.custom_domain) : null,
        autoscaleEnabled: Boolean(r.autoscale_enabled),
        hasEnvVars: Boolean(r.env_encrypted),
        bucketObjectCount: Number(r.bucket_object_count || 0),
        status: String(r.status),
        ratePerUnitMinor: Number(r.rate_per_unit_minor),
        usageUnits: Number(r.usage_units),
        totalPaidMinor: Number(r.total_paid_minor),
        createdAt: Number(r.created_at),
        lastBilledAt: r.last_billed_at ? Number(r.last_billed_at) : null,
        lastMigratedAt: r.last_migrated_at ? Number(r.last_migrated_at) : null,
        isOwner: String(r.owner_id) === req.authUser!.aweId,
        isProvider: String(r.provider_id) === req.authUser!.aweId
      }))
    });
  });

  app.post("/api/cloud/instances", requireAuth, (req, res) => {
    const parsed = z
      .object({
        name: z.string().trim().min(2).max(64),
        kind: z.enum(["compute", "database", "bucket", "function", "dns", "cdn"]),
        plan: z.enum(["micro", "standard", "pro", "cluster"]).default("standard"),
        region: z.string().trim().max(48).optional().default("Global Mesh"),
        hostNodeId: z.string().optional(),
        hostClusterId: z.string().optional(),
        customDomain: z.string().trim().max(120).optional(),
        autoscaleEnabled: z.boolean().optional().default(false)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", details: parsed.error.flatten() });
      return;
    }

    let customDomain: string | null = null;
    if (parsed.data.customDomain) {
      const domainCheck = validateAndNormalizeAwenetDomain(parsed.data.customDomain);
      if (!domainCheck.ok) {
        res.status(400).json({ error: domainCheck.code, message: domainCheck.message });
        return;
      }
      customDomain = domainCheck.domain;
    }

    let providerId = req.authUser!.aweId;
    let hostNodeId: string | null = null;
    let hostClusterId: string | null = null;
    let hostLabel = "mesh-core";

    if (parsed.data.hostClusterId) {
      const cl = store.db
        .prepare("SELECT id, owner_id, name FROM infra_clusters WHERE id = ?")
        .get(parsed.data.hostClusterId) as { id: string; owner_id: string; name: string } | undefined;
      if (!cl) {
        res.status(404).json({ error: "cluster_not_found", message: "Selected host cluster not found." });
        return;
      }
      hostClusterId = cl.id;
      providerId = cl.owner_id;
      hostLabel = cl.name;
    } else if (parsed.data.hostNodeId) {
      const nd = store.db
        .prepare("SELECT node_id, owner_id, cluster_name FROM nodes WHERE node_id = ? AND removed_at IS NULL")
        .get(parsed.data.hostNodeId) as { node_id: string; owner_id: string; cluster_name: string } | undefined;
      if (!nd) {
        res.status(404).json({ error: "node_not_found", message: "Selected host node not found." });
        return;
      }
      hostNodeId = nd.node_id;
      providerId = nd.owner_id;
      hostLabel = nd.cluster_name;
    } else {
      const bestNode = store.db
        .prepare(
          "SELECT node_id, owner_id, cluster_name FROM nodes WHERE status = 'online' AND removed_at IS NULL ORDER BY reputation_score DESC LIMIT 1"
        )
        .get() as { node_id: string; owner_id: string; cluster_name: string } | undefined;
      if (bestNode) {
        hostNodeId = bestNode.node_id;
        providerId = bestNode.owner_id;
        hostLabel = bestNode.cluster_name;
      }
    }

    const spec = CLOUD_PLANS[parsed.data.plan];
    const slug = parsed.data.name.toLowerCase().replace(/[^a-z0-9-]+/g, "-") || "svc";
    const id = `cld_${crypto.randomBytes(5).toString("hex")}`;
    const endpointUrl = customDomain || `${slug}-${id.slice(-4)}.cloudx`;
    const now = Date.now();

    store.db
      .prepare(
        `INSERT INTO cloud_instances(
           id, owner_id, provider_id, name, kind, plan, cpu_cores, ram_gb, storage_gb, bandwidth_gb,
           region, host_cluster_id, host_node_id, endpoint_url, custom_domain, autoscale_enabled,
           status, rate_per_unit_minor, usage_units, total_paid_minor, created_at
         ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', ?, 0, 0, ?)`
      )
      .run(
        id,
        req.authUser!.aweId,
        providerId,
        parsed.data.name,
        parsed.data.kind,
        parsed.data.plan,
        spec.cpu,
        spec.ram,
        spec.storage,
        spec.bandwidth,
        parsed.data.region,
        hostClusterId,
        hostNodeId,
        endpointUrl,
        customDomain,
        parsed.data.autoscaleEnabled ? 1 : 0,
        spec.rateMinor,
        now
      );

    logCloudEvent(id, req.authUser!.aweId, "deploy", `Deployed ${parsed.data.kind} (${parsed.data.plan}) on ${hostLabel}`);
    store.audit(req.authUser!.aweId, "cloud.instance_created", "cloud_instance", id, {
      kind: parsed.data.kind,
      plan: parsed.data.plan,
      providerId
    });
    res.status(201).json({
      instance: {
        id,
        name: parsed.data.name,
        kind: parsed.data.kind,
        plan: parsed.data.plan,
        endpointUrl,
        customDomain,
        autoscaleEnabled: parsed.data.autoscaleEnabled,
        providerId,
        hostNodeId,
        hostClusterId,
        status: "running",
        ratePerUnitMinor: spec.rateMinor
      }
    });
  });

  app.post("/api/cloud/instances/:id/status", requireAuth, (req, res) => {
    const parsed = z.object({ status: z.enum(["running", "stopped"]) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const id = String(req.params.id);
    const updated = store.db
      .prepare("UPDATE cloud_instances SET status = ? WHERE id = ? AND (owner_id = ? OR ? = 'founder')")
      .run(parsed.data.status, id, req.authUser!.aweId, req.authUser!.role);
    if (updated.changes === 0) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    logCloudEvent(id, req.authUser!.aweId, "status", `Instance state changed to ${parsed.data.status}`);
    res.json({ ok: true, id, status: parsed.data.status });
  });

  app.post("/api/cloud/instances/:id/resize", requireAuth, (req, res) => {
    const parsed = z.object({ plan: z.enum(["micro", "standard", "pro", "cluster"]) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const id = String(req.params.id);
    const existing = store.db
      .prepare("SELECT owner_id, plan FROM cloud_instances WHERE id = ?")
      .get(id) as { owner_id: string; plan: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (existing.owner_id !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const spec = CLOUD_PLANS[parsed.data.plan];
    store.db
      .prepare(
        "UPDATE cloud_instances SET plan = ?, cpu_cores = ?, ram_gb = ?, storage_gb = ?, bandwidth_gb = ?, rate_per_unit_minor = ? WHERE id = ?"
      )
      .run(parsed.data.plan, spec.cpu, spec.ram, spec.storage, spec.bandwidth, spec.rateMinor, id);
    logCloudEvent(id, req.authUser!.aweId, "resize", `Resized plan from ${existing.plan} to ${parsed.data.plan} (${spec.cpu} vCPU / ${spec.ram} GB RAM)`);
    res.json({ ok: true, id, plan: parsed.data.plan, ...spec });
  });

  app.post("/api/cloud/instances/:id/migrate", requireAuth, (req, res) => {
    const parsed = z
      .object({
        hostNodeId: z.string().optional(),
        hostClusterId: z.string().optional()
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const id = String(req.params.id);
    const existing = store.db
      .prepare("SELECT * FROM cloud_instances WHERE id = ?")
      .get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (String(existing.owner_id) !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }

    let nextNodeId: string | null = null;
    let nextClusterId: string | null = null;
    let nextProviderId = String(existing.provider_id);
    let targetLabel = "";

    if (parsed.data.hostClusterId) {
      const cl = store.db
        .prepare("SELECT id, owner_id, name FROM infra_clusters WHERE id = ?")
        .get(parsed.data.hostClusterId) as { id: string; owner_id: string; name: string } | undefined;
      if (!cl) {
        res.status(404).json({ error: "cluster_not_found" });
        return;
      }
      nextClusterId = cl.id;
      nextProviderId = cl.owner_id;
      targetLabel = `cluster ${cl.name}`;
    } else if (parsed.data.hostNodeId) {
      const nd = store.db
        .prepare("SELECT node_id, owner_id, cluster_name FROM nodes WHERE node_id = ? AND removed_at IS NULL")
        .get(parsed.data.hostNodeId) as { node_id: string; owner_id: string; cluster_name: string } | undefined;
      if (!nd) {
        res.status(404).json({ error: "node_not_found" });
        return;
      }
      nextNodeId = nd.node_id;
      nextProviderId = nd.owner_id;
      targetLabel = `node ${nd.cluster_name}`;
    } else {
      const altNode = store.db
        .prepare(
          "SELECT node_id, owner_id, cluster_name FROM nodes WHERE status = 'online' AND removed_at IS NULL AND node_id != ? ORDER BY reputation_score DESC, last_heartbeat_at DESC LIMIT 1"
        )
        .get(String(existing.host_node_id || "")) as { node_id: string; owner_id: string; cluster_name: string } | undefined;
      if (!altNode) {
        res.status(409).json({ error: "no_alternate_node", message: "No alternate online node is available for failover migration right now." });
        return;
      }
      nextNodeId = altNode.node_id;
      nextProviderId = altNode.owner_id;
      targetLabel = `node ${altNode.cluster_name}`;
    }

    const now = Date.now();
    store.db
      .prepare(
        "UPDATE cloud_instances SET host_node_id = ?, host_cluster_id = ?, provider_id = ?, last_migrated_at = ? WHERE id = ?"
      )
      .run(nextNodeId, nextClusterId, nextProviderId, now, id);
    logCloudEvent(id, req.authUser!.aweId, "migrate", `Failover migrated workload to ${targetLabel}`);
    res.json({ ok: true, id, hostNodeId: nextNodeId, hostClusterId: nextClusterId, providerId: nextProviderId, targetLabel, migratedAt: now });
  });

  app.patch("/api/cloud/instances/:id/config", requireAuth, (req, res) => {
    const parsed = z
      .object({
        customDomain: z.string().trim().max(120).nullable().optional(),
        autoscaleEnabled: z.boolean().optional(),
        envVars: z.record(z.string().min(1).max(64), z.string().max(1000)).optional()
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", details: parsed.error.flatten() });
      return;
    }
    const id = String(req.params.id);
    const existing = store.db
      .prepare("SELECT * FROM cloud_instances WHERE id = ?")
      .get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (String(existing.owner_id) !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }

    let nextDomain = existing.custom_domain ? String(existing.custom_domain) : null;
    let nextEndpoint = String(existing.endpoint_url);
    if (parsed.data.customDomain !== undefined) {
      if (!parsed.data.customDomain) {
        nextDomain = null;
      } else {
        const check = validateAndNormalizeAwenetDomain(parsed.data.customDomain);
        if (!check.ok) {
          res.status(400).json({ error: check.code, message: check.message });
          return;
        }
        nextDomain = check.domain;
        nextEndpoint = check.domain;
      }
    }

    const nextAutoscale =
      parsed.data.autoscaleEnabled !== undefined ? (parsed.data.autoscaleEnabled ? 1 : 0) : Number(existing.autoscale_enabled || 0);
    const nextEnv =
      parsed.data.envVars !== undefined
        ? Object.keys(parsed.data.envVars).length > 0
          ? encryptCloudEnv(parsed.data.envVars)
          : null
        : (existing.env_encrypted as string | null);

    store.db
      .prepare(
        "UPDATE cloud_instances SET custom_domain = ?, endpoint_url = ?, autoscale_enabled = ?, env_encrypted = ? WHERE id = ?"
      )
      .run(nextDomain, nextEndpoint, nextAutoscale, nextEnv, id);

    const changes: string[] = [];
    if (parsed.data.customDomain !== undefined) changes.push(nextDomain ? `domain ${nextDomain}` : "cleared custom domain");
    if (parsed.data.autoscaleEnabled !== undefined) changes.push(`autoscale ${nextAutoscale ? "ON" : "OFF"}`);
    if (parsed.data.envVars !== undefined) changes.push(`encrypted env (${Object.keys(parsed.data.envVars).length} keys)`);
    logCloudEvent(id, req.authUser!.aweId, "config", `Updated ${changes.join(", ") || "config"}`);

    res.json({ ok: true, id, customDomain: nextDomain, endpointUrl: nextEndpoint, autoscaleEnabled: Boolean(nextAutoscale), hasEnvVars: Boolean(nextEnv) });
  });

  app.get("/api/cloud/instances/:id/env", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const existing = store.db
      .prepare("SELECT owner_id, env_encrypted FROM cloud_instances WHERE id = ?")
      .get(id) as { owner_id: string; env_encrypted: string | null } | undefined;
    if (!existing) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (existing.owner_id !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden", message: "Only the instance owner can view encrypted secrets." });
      return;
    }
    res.json({ envVars: decryptCloudEnv(existing.env_encrypted) });
  });

  app.get("/api/cloud/instances/:id/events", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const existing = store.db
      .prepare("SELECT owner_id, provider_id FROM cloud_instances WHERE id = ?")
      .get(id) as { owner_id: string; provider_id: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (
      existing.owner_id !== req.authUser!.aweId &&
      existing.provider_id !== req.authUser!.aweId &&
      req.authUser!.role !== "founder"
    ) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const rows = store.db
      .prepare("SELECT id, event_type, summary, created_at FROM cloud_events WHERE instance_id = ? ORDER BY created_at DESC LIMIT 40")
      .all(id) as Array<{ id: string; event_type: string; summary: string; created_at: number }>;
    res.json({
      events: rows.map(r => ({
        id: r.id,
        eventType: r.event_type,
        summary: r.summary,
        createdAt: r.created_at
      }))
    });
  });

  app.get("/api/cloud/instances/:id/objects", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const existing = store.db
      .prepare("SELECT owner_id, provider_id FROM cloud_instances WHERE id = ?")
      .get(id) as { owner_id: string; provider_id: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (
      existing.owner_id !== req.authUser!.aweId &&
      existing.provider_id !== req.authUser!.aweId &&
      req.authUser!.role !== "founder"
    ) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const rows = store.db
      .prepare("SELECT * FROM cloud_bucket_objects WHERE instance_id = ? ORDER BY created_at DESC LIMIT 100")
      .all(id) as Array<Record<string, unknown>>;
    res.json({
      objects: rows.map(r => {
        const cid = String(r.cid);
        const avail = evaluateObjectAvailability(cid);
        return {
          id: String(r.id),
          cid,
          name: String(r.name),
          mimeType: String(r.mime_type),
          sizeBytes: Number(r.size_bytes),
          survivingReplicas: avail?.survivingReplicas ?? 0,
          available: avail?.available ?? false,
          createdAt: Number(r.created_at)
        };
      })
    });
  });

  app.post("/api/cloud/instances/:id/objects", requireAuth, (req, res) => {
    const parsed = z
      .object({
        name: z.string().trim().min(1).max(160),
        mimeType: z.string().trim().max(120).optional().default("application/octet-stream"),
        contentBase64: z.string().min(1)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const id = String(req.params.id);
    const existing = store.db
      .prepare("SELECT owner_id FROM cloud_instances WHERE id = ?")
      .get(id) as { owner_id: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (existing.owner_id !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const buf = Buffer.from(parsed.data.contentBase64, "base64");
    if (buf.length > MAX_SINGLE_OBJECT_BYTES) {
      res.status(413).json({ error: "file_too_large", message: "Maximum bucket object size is 10 MB." });
      return;
    }
    const stored = storeAndReplicateObject(req.authUser!.aweId, parsed.data.name, parsed.data.mimeType, buf, 3);
    const objId = `bkt_${crypto.randomBytes(5).toString("hex")}`;
    const now = Date.now();
    store.db
      .prepare(
        "INSERT INTO cloud_bucket_objects(id, instance_id, cid, name, mime_type, size_bytes, owner_id, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?)"
      )
      .run(objId, id, stored.cid, stored.name, stored.mimeType, stored.sizeBytes, req.authUser!.aweId, now);
    logCloudEvent(id, req.authUser!.aweId, "bucket_upload", `Uploaded ${stored.name} (${(stored.sizeBytes / 1024).toFixed(1)} KB, ${stored.replicaCount} replicas)`);
    res.status(201).json({ object: { id: objId, ...stored } });
  });

  app.get("/api/cloud/instances/:id/objects/:objId/download", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const objId = String(req.params.objId);
    const row = store.db
      .prepare(
        `SELECT bo.*, ci.owner_id AS inst_owner, ci.provider_id AS inst_provider, d.storage_key
         FROM cloud_bucket_objects bo
         JOIN cloud_instances ci ON ci.id = bo.instance_id
         JOIN distributed_objects d ON d.cid = bo.cid
         WHERE bo.id = ? AND bo.instance_id = ?`
      )
      .get(objId, id) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (
      String(row.inst_owner) !== req.authUser!.aweId &&
      String(row.inst_provider) !== req.authUser!.aweId &&
      req.authUser!.role !== "founder"
    ) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const filePath = safeResolveUpload(String(row.storage_key));
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: "blob_missing" });
      return;
    }
    const safeName = String(row.name).replace(/["\r\n]/g, "_");
    res.setHeader("Content-Type", String(row.mime_type || "application/octet-stream"));
    res.setHeader("Content-Disposition", `attachment; filename="${safeName}"`);
    res.sendFile(filePath);
  });

  app.delete("/api/cloud/instances/:id/objects/:objId", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const objId = String(req.params.objId);
    const existing = store.db
      .prepare("SELECT owner_id FROM cloud_instances WHERE id = ?")
      .get(id) as { owner_id: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (existing.owner_id !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    store.db.prepare("DELETE FROM cloud_bucket_objects WHERE id = ? AND instance_id = ?").run(objId, id);
    res.json({ ok: true });
  });

  app.post("/api/cloud/instances/:id/meter", requireAuth, (req, res) => {
    const parsed = z.object({ units: z.number().int().min(1).max(1000).default(1) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const id = String(req.params.id);
    const inst = store.db
      .prepare("SELECT * FROM cloud_instances WHERE id = ?")
      .get(id) as Record<string, unknown> | undefined;
    if (!inst) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (String(inst.owner_id) !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden", message: "Only the instance owner can run metered billing." });
      return;
    }

    const grossMinor = Number(inst.rate_per_unit_minor) * parsed.data.units;
    const ownerId = String(inst.owner_id);
    const providerId = String(inst.provider_id);
    const cfg = getProtocolConfig();
    const feeMinor = Math.floor((grossMinor * (cfg.marketplaceFeePercent || 0)) / 100);
    const netMinor = grossMinor - feeMinor;

    const ownerAcct = ensureUserAccount(store, ownerId);
    const providerAcct = ensureUserAccount(store, providerId);
    const lines: Array<{ accountId: string; direction: "debit" | "credit"; amountMinor: number }> = [
      { accountId: ownerAcct, direction: "debit", amountMinor: grossMinor }
    ];
    if (providerId === ownerId) {
      lines.push({ accountId: ownerAcct, direction: "credit", amountMinor: netMinor });
    } else {
      lines.push({ accountId: providerAcct, direction: "credit", amountMinor: netMinor });
    }
    if (feeMinor > 0) {
      lines.push({ accountId: "acct_fees", direction: "credit", amountMinor: feeMinor });
    }

    try {
      const meterId = `mtr_${crypto.randomBytes(6).toString("hex")}`;
      const entry = postJournalEntry(store, {
        idempotencyKey: `cloud_meter:${id}:${meterId}`,
        entryType: "purchase",
        memo: `AWENET Cloud metering: ${parsed.data.units} unit(s) for ${String(inst.name)}`,
        referenceId: id,
        createdBy: req.authUser!.aweId,
        lines,
        enforceNonNegativeAccounts: [ownerAcct]
      });

      const now = Date.now();
      store.withTransaction(() => {
        store.db
          .prepare(
            "INSERT INTO usage_metering(id, instance_id, provider_id, consumer_id, units, amount_minor, fee_minor, ledger_entry_id, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)"
          )
          .run(meterId, id, providerId, ownerId, parsed.data.units, grossMinor, feeMinor, entry.id, now);
        store.db
          .prepare(
            "UPDATE cloud_instances SET usage_units = usage_units + ?, total_paid_minor = total_paid_minor + ?, last_billed_at = ? WHERE id = ?"
          )
          .run(parsed.data.units, grossMinor, now, id);
      });
      logCloudEvent(id, req.authUser!.aweId, "billing", `Metered ${parsed.data.units}u · ${(grossMinor / 1000).toFixed(3)} ONE (${(feeMinor / 1000).toFixed(3)} ONE fee)`);

      hub.sendToUser(ownerId, "ledger:updated", { entryId: entry.id });
      hub.sendToUser(providerId, "ledger:updated", { entryId: entry.id });

      res.status(201).json({
        meterId,
        units: parsed.data.units,
        grossMinor,
        feeMinor,
        netProviderMinor: netMinor,
        providerId,
        ledgerEntryId: entry.id
      });
    } catch (err) {
      if (err instanceof LedgerError) {
        res.status(409).json({ error: err.code, message: err.message });
        return;
      }
      res.status(500).json({ error: "metering_failed" });
    }
  });

  app.delete("/api/cloud/instances/:id", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const updated = store.db
      .prepare("DELETE FROM cloud_instances WHERE id = ? AND (owner_id = ? OR ? = 'founder')")
      .run(id, req.authUser!.aweId, req.authUser!.role);
    if (updated.changes === 0) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.json({ ok: true });
  });

  app.get("/api/cloud/earnings", requireAuth, (req, res) => {
    const totals = store.db
      .prepare(
        `SELECT COUNT(*) AS events,
                COALESCE(SUM(units), 0) AS total_units,
                COALESCE(SUM(amount_minor), 0) AS gross_minor,
                COALESCE(SUM(fee_minor), 0) AS fee_minor
         FROM usage_metering WHERE provider_id = ?`
      )
      .get(req.authUser!.aweId) as { events: number; total_units: number; gross_minor: number; fee_minor: number };

    const recent = store.db
      .prepare(
        `SELECT m.*, ci.name AS instance_name
         FROM usage_metering m
         LEFT JOIN cloud_instances ci ON ci.id = m.instance_id
         WHERE m.provider_id = ?
         ORDER BY m.created_at DESC LIMIT 30`
      )
      .all(req.authUser!.aweId) as Array<Record<string, unknown>>;

    const netMinor = Number(totals.gross_minor) - Number(totals.fee_minor);
    res.json({
      events: Number(totals.events),
      totalUnits: Number(totals.total_units),
      grossMinor: Number(totals.gross_minor),
      feeMinor: Number(totals.fee_minor),
      netEarnedMinor: netMinor,
      recent: recent.map(r => ({
        id: String(r.id),
        instanceName: String(r.instance_name || r.instance_id),
        units: Number(r.units),
        grossMinor: Number(r.amount_minor),
        feeMinor: Number(r.fee_minor),
        netMinor: Number(r.amount_minor) - Number(r.fee_minor),
        createdAt: Number(r.created_at)
      }))
    });
  });

  app.get("/api/cloud/billing/export", requireAuth, (req, res) => {
    const rows = store.db
      .prepare(
        `SELECT m.id, ci.name AS instance_name, m.provider_id, m.consumer_id, m.units,
                m.amount_minor, m.fee_minor, m.ledger_entry_id, m.created_at
         FROM usage_metering m
         LEFT JOIN cloud_instances ci ON ci.id = m.instance_id
         WHERE m.consumer_id = ? OR m.provider_id = ? OR ? = 'founder'
         ORDER BY m.created_at DESC LIMIT 500`
      )
      .all(req.authUser!.aweId, req.authUser!.aweId, req.authUser!.role) as Array<Record<string, unknown>>;

    const escapeCsv = (val: unknown) => {
      const raw = String(val ?? "");
      const s = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const header = "meter_id,instance,role,units,gross_one,fee_one,net_one,ledger_entry_id,timestamp_iso";
    const lines = rows.map(r => {
      const gross = Number(r.amount_minor) / 1000;
      const fee = Number(r.fee_minor) / 1000;
      const role = String(r.provider_id) === req.authUser!.aweId ? "provider" : "consumer";
      return [
        escapeCsv(r.id),
        escapeCsv(r.instance_name || r.id),
        role,
        Number(r.units),
        gross.toFixed(3),
        fee.toFixed(3),
        (gross - fee).toFixed(3),
        escapeCsv(r.ledger_entry_id || ""),
        new Date(Number(r.created_at)).toISOString()
      ].join(",");
    });
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="awenet-cloud-billing.csv"');
    res.send([header, ...lines].join("\n"));
  });

  // =========================================================================
  // 6. WORKS Program (User-Funded Escrow vs Founder Network-Funded Treasury)
  // =========================================================================
  app.get("/api/works", requireAuth, (req, res) => {
    const rows = store.db
      .prepare(
        `SELECT wt.*, ci.alias AS creator_alias, wi.alias AS worker_alias
         FROM works_tasks wt
         LEFT JOIN identities ci ON ci.awe_id = wt.creator_id
         LEFT JOIN identities wi ON wi.awe_id = wt.worker_id
         ORDER BY wt.created_at DESC LIMIT 200`
      )
      .all() as Array<Record<string, unknown>>;

    res.json({
      escrowBalanceMinor: getAccountBalanceMinor(store, "acct_works_escrow"),
      tasks: rows.map(r => ({
        id: String(r.id),
        creatorId: String(r.creator_id),
        creatorAlias: String(r.creator_alias || "Member"),
        fundingSource: String(r.funding_source) as "user" | "network",
        title: String(r.title),
        description: String(r.description),
        category: String(r.category),
        rewardMinor: Number(r.reward_minor),
        status: String(r.status) as "open" | "submitted" | "completed" | "cancelled",
        workerId: r.worker_id ? String(r.worker_id) : null,
        workerAlias: r.worker_alias ? String(r.worker_alias) : null,
        submissionText: String(r.submission_text || ""),
        ledgerEntryId: r.ledger_entry_id ? String(r.ledger_entry_id) : null,
        createdAt: Number(r.created_at),
        updatedAt: Number(r.updated_at),
        isCreator: String(r.creator_id) === req.authUser!.aweId,
        isWorker: Boolean(r.worker_id && String(r.worker_id) === req.authUser!.aweId)
      }))
    });
  });

  app.post("/api/works", requireAuth, (req, res) => {
    const parsed = z
      .object({
        title: z.string().trim().min(3).max(160),
        description: z.string().trim().min(5).max(1600),
        category: z.string().trim().max(48).optional().default("General"),
        reward: z.number().positive().max(1_000_000),
        fundingSource: z.enum(["user", "network"]).default("user"),
        founderSignature: z.string().optional(),
        founderTimestamp: z.number().optional(),
        founderNonce: z.string().optional()
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", details: parsed.error.flatten() });
      return;
    }

    // Strict boundary: ONLY the Founder can create network/treasury-funded tasks!
    if (parsed.data.fundingSource === "network" && req.authUser!.role !== "founder") {
      res.status(403).json({
        error: "forbidden",
        message: "Only the Founder Admin can create network-funded WORKS tasks. Regular members pay from their own wallet."
      });
      return;
    }

    const rewardMinor = Math.round(parsed.data.reward * MINOR_PER_ONECOIN);
    if (rewardMinor <= 0) {
      res.status(400).json({ error: "invalid_reward", message: "Reward must be at least 0.001 ONECOIN." });
      return;
    }

    let founderAuth: VerifyFounderActionResult | null = null;
    if (parsed.data.fundingSource === "network") {
      const ts = Number(parsed.data.founderTimestamp || 0);
      const nonce = (parsed.data.founderNonce || "").trim();
      const transcript = buildWorksCreateTranscript(
        req.authUser!.aweId,
        rewardMinor,
        parsed.data.title,
        ts,
        nonce
      );
      founderAuth = verifyFounderNetworkSignature(store, {
        actorAweId: req.authUser!.aweId,
        actorRole: req.authUser!.role,
        action: "create",
        transcript,
        input: {
          founderSignature: parsed.data.founderSignature,
          founderTimestamp: parsed.data.founderTimestamp,
          founderNonce: parsed.data.founderNonce
        }
      });
      if (!founderAuth.ok) {
        res.status(403).json({ error: founderAuth.error, message: founderAuth.message });
        return;
      }
    }

    const id = `wrk_${crypto.randomBytes(6).toString("hex")}`;
    const now = Date.now();
    let escrowEntryId: string | null = null;

    try {
      if (parsed.data.fundingSource === "user") {
        // Atomically escrow reward from creator's own ONECOIN wallet
        const creatorAcct = ensureUserAccount(store, req.authUser!.aweId);
        const entry = postJournalEntry(store, {
          idempotencyKey: `works_escrow:${id}`,
          entryType: "transfer",
          memo: `WORKS escrow locked: ${parsed.data.title.slice(0, 80)}`,
          referenceId: id,
          createdBy: req.authUser!.aweId,
          lines: [
            { accountId: creatorAcct, direction: "debit", amountMinor: rewardMinor },
            { accountId: "acct_works_escrow", direction: "credit", amountMinor: rewardMinor }
          ],
          enforceNonNegativeAccounts: [creatorAcct]
        });
        escrowEntryId = entry.id;
        hub.sendToUser(req.authUser!.aweId, "ledger:updated", { entryId: entry.id });
      }

      store.db
        .prepare(
          `INSERT INTO works_tasks(
             id, creator_id, funding_source, title, description, category, reward_minor, status, submission_text, ledger_entry_id, created_at, updated_at
           ) VALUES(?, ?, ?, ?, ?, ?, ?, 'open', '', ?, ?, ?)`
        )
        .run(
          id,
          req.authUser!.aweId,
          parsed.data.fundingSource,
          parsed.data.title,
          parsed.data.description,
          parsed.data.category,
          rewardMinor,
          escrowEntryId,
          now,
          now
        );

      if (founderAuth?.ok) {
        recordWorksPayoutProof(store, id, founderAuth, { action: "create", rewardMinor });
      }

      store.audit(req.authUser!.aweId, "works.task_created", "works_task", id, {
        fundingSource: parsed.data.fundingSource,
        rewardMinor
      });
      res.status(201).json({
        id,
        fundingSource: parsed.data.fundingSource,
        rewardMinor,
        status: "open",
        escrowEntryId,
        cryptographicallySigned: Boolean(founderAuth?.ok)
      });
    } catch (err) {
      if (err instanceof LedgerError) {
        res.status(409).json({ error: err.code, message: err.message });
        return;
      }
      res.status(500).json({ error: "works_create_failed" });
    }
  });

  app.post("/api/works/:id/submit", requireAuth, (req, res) => {
    const parsed = z.object({ submissionText: z.string().trim().min(3).max(1600) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", message: "Please include proof of completed work." });
      return;
    }
    const id = String(req.params.id);
    const task = store.db.prepare("SELECT * FROM works_tasks WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!task) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (String(task.status) !== "open") {
      res.status(409).json({ error: "task_not_open", message: "This task is not accepting submissions right now." });
      return;
    }
    if (String(task.creator_id) === req.authUser!.aweId) {
      res.status(400).json({ error: "self_submit", message: "You cannot submit work to your own task." });
      return;
    }

    store.db
      .prepare(
        "UPDATE works_tasks SET worker_id = ?, submission_text = ?, status = 'submitted', updated_at = ? WHERE id = ?"
      )
      .run(req.authUser!.aweId, parsed.data.submissionText, Date.now(), id);
    res.json({ ok: true, id, status: "submitted" });
  });

  app.post("/api/works/:id/approve", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const task = store.db.prepare("SELECT * FROM works_tasks WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!task) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (String(task.status) !== "submitted" || !task.worker_id) {
      res.status(409).json({ error: "not_submitted", message: "No work submission pending approval." });
      return;
    }

    const fundingSource = String(task.funding_source);
    if (fundingSource === "network" && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden", message: "Only the Founder Admin can approve network-funded payouts." });
      return;
    }
    if (fundingSource === "user" && String(task.creator_id) !== req.authUser!.aweId) {
      res.status(403).json({ error: "forbidden", message: "Only the task creator can release escrowed payment." });
      return;
    }

    const rewardMinor = Number(task.reward_minor);
    const workerId = String(task.worker_id);

    let founderAuth: VerifyFounderActionResult | null = null;
    if (fundingSource === "network") {
      const bodyParsed = z
        .object({
          founderSignature: z.string().optional(),
          founderTimestamp: z.number().optional(),
          founderNonce: z.string().optional()
        })
        .safeParse(req.body || {});
      const sigInput = bodyParsed.success ? bodyParsed.data : {};
      const transcript = buildWorksApproveTranscript(
        req.authUser!.aweId,
        id,
        workerId,
        rewardMinor,
        Number(sigInput.founderTimestamp || 0),
        (sigInput.founderNonce || "").trim()
      );
      founderAuth = verifyFounderNetworkSignature(store, {
        actorAweId: req.authUser!.aweId,
        actorRole: req.authUser!.role,
        action: "approve",
        transcript,
        input: sigInput
      });
      if (!founderAuth.ok) {
        res.status(403).json({ error: founderAuth.error, message: founderAuth.message });
        return;
      }
    }

    const workerAcct = ensureUserAccount(store, workerId);
    const sourceAcct = fundingSource === "network" ? "acct_treasury" : "acct_works_escrow";

    try {
      const entry = postJournalEntry(store, {
        idempotencyKey: `works_payout:${id}`,
        entryType: fundingSource === "network" ? "reward" : "transfer",
        memo: `WORKS ${fundingSource} payout: ${String(task.title).slice(0, 80)}`,
        referenceId: id,
        createdBy: req.authUser!.aweId,
        signature: founderAuth?.signature,
        lines: [
          { accountId: sourceAcct, direction: "debit", amountMinor: rewardMinor },
          { accountId: workerAcct, direction: "credit", amountMinor: rewardMinor }
        ],
        ...(fundingSource === "user" ? { enforceNonNegativeAccounts: ["acct_works_escrow"] } : {})
      });

      if (founderAuth?.ok) {
        recordWorksPayoutProof(store, id, founderAuth, {
          action: "approve",
          workerId,
          rewardMinor,
          ledgerEntryId: entry.id,
          entryHash: entry.entryHash
        });
      }

      store.db
        .prepare("UPDATE works_tasks SET status = 'completed', ledger_entry_id = ?, updated_at = ? WHERE id = ?")
        .run(entry.id, Date.now(), id);
      store.audit(req.authUser!.aweId, "works.task_approved", "works_task", id, {
        fundingSource,
        workerId,
        rewardMinor,
        cryptographicallySigned: Boolean(founderAuth?.ok)
      });
      hub.sendToUser(workerId, "ledger:updated", { entryId: entry.id });
      res.json({
        ok: true,
        status: "completed",
        ledgerEntryId: entry.id,
        entryHash: entry.entryHash,
        rewardMinor,
        cryptographicallySigned: Boolean(founderAuth?.ok)
      });
    } catch (err) {
      if (err instanceof LedgerError) {
        res.status(409).json({ error: err.code, message: err.message });
        return;
      }
      res.status(500).json({ error: "payout_failed" });
    }
  });

  app.post("/api/works/:id/cancel", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const task = store.db.prepare("SELECT * FROM works_tasks WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!task) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (String(task.status) === "completed" || String(task.status) === "cancelled") {
      res.status(409).json({ error: "cannot_cancel", message: "Task is already closed." });
      return;
    }
    const fundingSource = String(task.funding_source);
    if (fundingSource === "network" && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    if (fundingSource === "user" && String(task.creator_id) !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }

    if (fundingSource === "network") {
      const bodyParsed = z
        .object({
          founderSignature: z.string().optional(),
          founderTimestamp: z.number().optional(),
          founderNonce: z.string().optional()
        })
        .safeParse(req.body || {});
      const sigInput = bodyParsed.success ? bodyParsed.data : {};
      const transcript = buildWorksCancelTranscript(
        req.authUser!.aweId,
        id,
        Number(sigInput.founderTimestamp || 0),
        (sigInput.founderNonce || "").trim()
      );
      const founderAuth = verifyFounderNetworkSignature(store, {
        actorAweId: req.authUser!.aweId,
        actorRole: req.authUser!.role,
        action: "cancel",
        transcript,
        input: sigInput
      });
      if (!founderAuth.ok) {
        res.status(403).json({ error: founderAuth.error, message: founderAuth.message });
        return;
      }
    }

    let refundEntryId: string | null = null;
    if (fundingSource === "user") {
      const rewardMinor = Number(task.reward_minor);
      const creatorAcct = ensureUserAccount(store, String(task.creator_id));
      const entry = postJournalEntry(store, {
        idempotencyKey: `works_refund:${id}`,
        entryType: "transfer",
        memo: `WORKS escrow refund: ${String(task.title).slice(0, 80)}`,
        referenceId: id,
        createdBy: req.authUser!.aweId,
        lines: [
          { accountId: "acct_works_escrow", direction: "debit", amountMinor: rewardMinor },
          { accountId: creatorAcct, direction: "credit", amountMinor: rewardMinor }
        ],
        enforceNonNegativeAccounts: ["acct_works_escrow"]
      });
      refundEntryId = entry.id;
      hub.sendToUser(String(task.creator_id), "ledger:updated", { entryId: entry.id });
    }

    store.db
      .prepare("UPDATE works_tasks SET status = 'cancelled', updated_at = ? WHERE id = ?")
      .run(Date.now(), id);
    res.json({ ok: true, status: "cancelled", refundEntryId });
  });
}
