import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import type { Express, Request, RequestHandler } from "express";
import { z } from "zod";
import { randomToken, sha256Hex } from "./crypto.ts";
import type { AwenetDatabase } from "./db.ts";
import type { RealtimeHub } from "./ws.ts";

function isSafeWebhookUrl(rawUrl: string): boolean {
  if (!rawUrl) return true;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
  const host = parsed.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") || host === "metadata.google.internal") {
    return false;
  }
  if (net.isIP(host) === 4) {
    const [a, b] = host.split(".").map(Number);
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) {
      return false;
    }
  }
  if (net.isIP(host) === 6) {
    if (host === "::1" || host === "::" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80")) {
      return false;
    }
  }
  return true;
}

export function registerMessengerExtensions(
  app: Express,
  store: AwenetDatabase,
  hub: RealtimeHub,
  requireAuth: RequestHandler
) {
  const ensureChannelSettings = (channelId: string) => {
    const ch = store.db.prepare("SELECT id, kind, description FROM channels WHERE id = ?").get(channelId) as
      | { id: string; kind: string; description: string }
      | undefined;
    if (!ch) return null;
    const now = Date.now();
    store.db
      .prepare(
        `INSERT OR IGNORE INTO channel_settings(channel_id, visibility, channel_type, topic, updated_at)
         VALUES(?, ?, ?, ?, ?)`
      )
      .run(
        ch.id,
        ch.kind === "dm" ? "private" : "public",
        ch.kind === "dm" ? "dm" : "group",
        (ch.description || "").slice(0, 160),
        now
      );
    return store.db.prepare("SELECT * FROM channel_settings WHERE channel_id = ?").get(channelId) as Record<
      string,
      unknown
    >;
  };

  const getMemberRole = (channelId: string, aweId: string): string => {
    const ch = store.db.prepare("SELECT created_by FROM channels WHERE id = ?").get(channelId) as
      | { created_by: string }
      | undefined;
    if (ch?.created_by === aweId) return "owner";
    const row = store.db
      .prepare("SELECT role FROM channel_member_roles WHERE channel_id = ? AND awe_id = ?")
      .get(channelId, aweId) as { role: string } | undefined;
    return row?.role || "member";
  };

  const canModerate = (channelId: string, aweId: string, globalRole: string): boolean => {
    if (globalRole === "founder") return true;
    const r = getMemberRole(channelId, aweId);
    return r === "owner" || r === "admin" || r === "moderator";
  };

  // =========================================================================
  // 1. Discover Public Channels / Communities / Groups
  // =========================================================================
  app.get("/api/messenger/discover", requireAuth, (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const typeFilter = typeof req.query.type === "string" ? req.query.type.trim() : "";
    const rows = store.db
      .prepare(
        `SELECT c.id, c.name, c.kind, c.description, c.created_by, c.created_at,
                COALESCE(cs.visibility, 'public') AS visibility,
                COALESCE(cs.channel_type, c.kind) AS channel_type,
                COALESCE(cs.topic, c.description) AS topic,
                cs.invite_code,
                (SELECT COUNT(*) FROM channel_members cm WHERE cm.channel_id = c.id) AS member_count,
                (SELECT COUNT(*) FROM messages m WHERE m.channel_id = c.id AND m.deleted_at IS NULL) AS message_count,
                (SELECT COUNT(*) FROM channel_replicas cr WHERE cr.channel_id = c.id AND cr.status = 'synced') AS replica_count,
                EXISTS(SELECT 1 FROM channel_members cm2 WHERE cm2.channel_id = c.id AND cm2.awe_id = ?) AS is_member
         FROM channels c
         LEFT JOIN channel_settings cs ON cs.channel_id = c.id
         WHERE c.kind != 'dm' AND COALESCE(cs.visibility, 'public') = 'public' AND COALESCE(cs.archived, 0) = 0
         ORDER BY member_count DESC, c.created_at DESC
         LIMIT 80`
      )
      .all(req.authUser!.aweId) as Array<Record<string, unknown>>;

    const filtered = rows.filter(r => {
      if (typeFilter && typeFilter !== "all" && String(r.channel_type) !== typeFilter) return false;
      if (!q) return true;
      const needle = q.toLowerCase();
      return (
        String(r.name).toLowerCase().includes(needle) ||
        String(r.description).toLowerCase().includes(needle) ||
        String(r.topic).toLowerCase().includes(needle)
      );
    });

    res.json({
      channels: filtered.map(r => ({
        id: String(r.id),
        name: String(r.name),
        kind: String(r.kind),
        channelType: String(r.channel_type),
        visibility: String(r.visibility),
        description: String(r.description),
        topic: String(r.topic || ""),
        inviteCode: r.invite_code ? String(r.invite_code) : null,
        memberCount: Number(r.member_count || 0),
        messageCount: Number(r.message_count || 0),
        replicaCount: Number(r.replica_count || 0),
        isMember: Boolean(r.is_member),
        createdAt: Number(r.created_at)
      }))
    });
  });

  // =========================================================================
  // 2. Channel Settings, Invite Links & Joining
  // =========================================================================
  app.get("/api/messenger/channels/:id/meta", requireAuth, (req, res) => {
    const channelId = String(req.params.id);
    const settings = ensureChannelSettings(channelId);
    if (!settings) {
      res.status(404).json({ error: "channel_not_found" });
      return;
    }
    const pinnedId = settings.pinned_message_id ? String(settings.pinned_message_id) : null;
    const pinnedMessage = pinnedId
      ? (store.db
          .prepare(
            `SELECT m.id, m.body, m.sender_id, m.created_at, i.alias AS sender_alias
             FROM messages m JOIN identities i ON i.awe_id = m.sender_id
             WHERE m.id = ? AND m.deleted_at IS NULL`
          )
          .get(pinnedId) as Record<string, unknown> | undefined)
      : undefined;

    const myRole = req.authUser!.role === "founder" ? "owner" : getMemberRole(channelId, req.authUser!.aweId);
    res.json({
      channelId,
      visibility: String(settings.visibility),
      channelType: String(settings.channel_type),
      topic: String(settings.topic || ""),
      inviteCode: settings.invite_code ? String(settings.invite_code) : null,
      slowModeSec: Number(settings.slow_mode_sec || 0),
      archived: Boolean(settings.archived),
      myRole,
      pinnedMessage: pinnedMessage
        ? {
            id: String(pinnedMessage.id),
            body: String(pinnedMessage.body),
            senderId: String(pinnedMessage.sender_id),
            senderAlias: String(pinnedMessage.sender_alias),
            createdAt: Number(pinnedMessage.created_at)
          }
        : null
    });
  });

  app.patch("/api/messenger/channels/:id/settings", requireAuth, (req, res) => {
    const channelId = String(req.params.id);
    if (!canModerate(channelId, req.authUser!.aweId, req.authUser!.role)) {
      res.status(403).json({ error: "forbidden", message: "Only channel admins or moderators can update settings." });
      return;
    }
    const cur = ensureChannelSettings(channelId);
    if (!cur) {
      res.status(404).json({ error: "channel_not_found" });
      return;
    }
    const parsed = z
      .object({
        visibility: z.enum(["public", "private"]).optional(),
        channelType: z.enum(["dm", "group", "channel", "community"]).optional(),
        topic: z.string().trim().max(160).optional(),
        slowModeSec: z.number().int().min(0).max(300).optional(),
        archived: z.boolean().optional()
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    store.db
      .prepare(
        `UPDATE channel_settings
         SET visibility = ?, channel_type = ?, topic = ?, slow_mode_sec = ?, archived = ?, updated_at = ?
         WHERE channel_id = ?`
      )
      .run(
        parsed.data.visibility ?? String(cur.visibility),
        parsed.data.channelType ?? String(cur.channel_type),
        parsed.data.topic ?? String(cur.topic || ""),
        parsed.data.slowModeSec ?? Number(cur.slow_mode_sec || 0),
        parsed.data.archived !== undefined ? (parsed.data.archived ? 1 : 0) : Number(cur.archived || 0),
        Date.now(),
        channelId
      );
    hub.broadcast("channels:changed", { channelId });
    res.json({ ok: true });
  });

  app.post("/api/messenger/channels/:id/invite", requireAuth, (req, res) => {
    const channelId = String(req.params.id);
    const cur = ensureChannelSettings(channelId);
    if (!cur) {
      res.status(404).json({ error: "channel_not_found" });
      return;
    }
    if (!canModerate(channelId, req.authUser!.aweId, req.authUser!.role)) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const inviteCode = `awe-${crypto.randomBytes(5).toString("hex")}`;
    store.db
      .prepare("UPDATE channel_settings SET invite_code = ?, updated_at = ? WHERE channel_id = ?")
      .run(inviteCode, Date.now(), channelId);
    res.json({ ok: true, inviteCode, inviteUri: `awenet://join/${inviteCode}` });
  });

  app.post("/api/messenger/join/:code", requireAuth, (req, res) => {
    const code = String(req.params.code).trim();
    const row = store.db
      .prepare("SELECT channel_id FROM channel_settings WHERE invite_code = ?")
      .get(code) as { channel_id: string } | undefined;
    if (!row) {
      // Also allow joining public channel directly by channelId
      const pub = store.db
        .prepare(
          `SELECT c.id FROM channels c LEFT JOIN channel_settings cs ON cs.channel_id = c.id
           WHERE c.id = ? AND c.kind != 'dm' AND COALESCE(cs.visibility, 'public') = 'public'`
        )
        .get(code) as { id: string } | undefined;
      if (!pub) {
        res.status(404).json({ error: "invite_not_found", message: "Invite link not found or expired." });
        return;
      }
      store.db
        .prepare("INSERT OR IGNORE INTO channel_members(channel_id, awe_id, joined_at) VALUES(?, ?, ?)")
        .run(pub.id, req.authUser!.aweId, Date.now());
      hub.broadcast("channels:changed", { channelId: pub.id });
      res.json({ ok: true, channelId: pub.id });
      return;
    }
    store.db
      .prepare("INSERT OR IGNORE INTO channel_members(channel_id, awe_id, joined_at) VALUES(?, ?, ?)")
      .run(row.channel_id, req.authUser!.aweId, Date.now());
    hub.broadcast("channels:changed", { channelId: row.channel_id });
    res.json({ ok: true, channelId: row.channel_id });
  });

  // =========================================================================
  // 3. Members, Roles & Moderation + Blocklist
  // =========================================================================
  app.get("/api/messenger/channels/:id/members", requireAuth, (req, res) => {
    const channelId = String(req.params.id);
    const ch = store.db.prepare("SELECT created_by FROM channels WHERE id = ?").get(channelId) as
      | { created_by: string }
      | undefined;
    if (!ch) {
      res.status(404).json({ error: "channel_not_found" });
      return;
    }
    const rows = store.db
      .prepare(
        `SELECT cm.awe_id, cm.joined_at, i.alias, i.uid, i.role AS global_role,
                COALESCE(cmr.role, 'member') AS member_role,
                COALESCE(cmr.muted, 0) AS muted
         FROM channel_members cm
         JOIN identities i ON i.awe_id = cm.awe_id
         LEFT JOIN channel_member_roles cmr ON cmr.channel_id = cm.channel_id AND cmr.awe_id = cm.awe_id
         WHERE cm.channel_id = ?
         ORDER BY cm.joined_at ASC`
      )
      .all(channelId) as Array<Record<string, unknown>>;

    const online = new Set(hub.onlineUserIds());
    res.json({
      members: rows.map(r => ({
        aweId: String(r.awe_id),
        alias: String(r.alias),
        uid: r.uid ? String(r.uid) : "",
        role: String(r.awe_id) === ch.created_by ? "owner" : String(r.member_role),
        muted: Boolean(r.muted),
        online: online.has(String(r.awe_id)),
        joinedAt: Number(r.joined_at)
      }))
    });
  });

  app.patch("/api/messenger/channels/:id/members/:aweId", requireAuth, (req, res) => {
    const channelId = String(req.params.id);
    const targetId = String(req.params.aweId);
    if (!canModerate(channelId, req.authUser!.aweId, req.authUser!.role)) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const parsed = z
      .object({
        role: z.enum(["admin", "moderator", "member"]).optional(),
        muted: z.boolean().optional()
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const existing = store.db
      .prepare("SELECT role, muted FROM channel_member_roles WHERE channel_id = ? AND awe_id = ?")
      .get(channelId, targetId) as { role: string; muted: number } | undefined;
    store.db
      .prepare(
        `INSERT INTO channel_member_roles(channel_id, awe_id, role, muted, updated_at)
         VALUES(?, ?, ?, ?, ?)
         ON CONFLICT(channel_id, awe_id) DO UPDATE SET role = excluded.role, muted = excluded.muted, updated_at = excluded.updated_at`
      )
      .run(
        channelId,
        targetId,
        parsed.data.role ?? existing?.role ?? "member",
        parsed.data.muted !== undefined ? (parsed.data.muted ? 1 : 0) : (existing?.muted ?? 0),
        Date.now()
      );
    store.audit(req.authUser!.aweId, "messenger.member_updated", "channel", channelId, {
      targetId,
      role: parsed.data.role,
      muted: parsed.data.muted
    });
    res.json({ ok: true });
  });

  app.get("/api/messenger/blocks", requireAuth, (req, res) => {
    const rows = store.db
      .prepare(
        `SELECT b.blocked_id, b.reason, b.created_at, i.alias
         FROM user_blocks b JOIN identities i ON i.awe_id = b.blocked_id
         WHERE b.blocker_id = ? ORDER BY b.created_at DESC`
      )
      .all(req.authUser!.aweId) as Array<Record<string, unknown>>;
    res.json({
      blocks: rows.map(b => ({
        aweId: String(b.blocked_id),
        alias: String(b.alias),
        reason: String(b.reason),
        createdAt: Number(b.created_at)
      }))
    });
  });

  app.post("/api/messenger/blocks", requireAuth, (req, res) => {
    const parsed = z
      .object({ aweId: z.string().min(8).max(64), reason: z.string().trim().max(200).optional().default("") })
      .safeParse(req.body);
    if (!parsed.success || parsed.data.aweId === req.authUser!.aweId) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    store.db
      .prepare("INSERT OR REPLACE INTO user_blocks(blocker_id, blocked_id, reason, created_at) VALUES(?, ?, ?, ?)")
      .run(req.authUser!.aweId, parsed.data.aweId, parsed.data.reason, Date.now());
    res.status(201).json({ ok: true });
  });

  app.delete("/api/messenger/blocks/:aweId", requireAuth, (req, res) => {
    store.db
      .prepare("DELETE FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?")
      .run(req.authUser!.aweId, String(req.params.aweId));
    res.json({ ok: true });
  });

  // =========================================================================
  // 4. Pinned Messages & Saved Bookmarks / Reminders
  // =========================================================================
  app.post("/api/messenger/channels/:id/pin-message", requireAuth, (req, res) => {
    const channelId = String(req.params.id);
    const parsed = z.object({ messageId: z.string().min(3).max(80) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    ensureChannelSettings(channelId);
    store.db
      .prepare("UPDATE channel_settings SET pinned_message_id = ?, updated_at = ? WHERE channel_id = ?")
      .run(parsed.data.messageId, Date.now(), channelId);
    hub.broadcast("messenger:pinned", { channelId, messageId: parsed.data.messageId });
    res.json({ ok: true });
  });

  app.delete("/api/messenger/channels/:id/pin-message", requireAuth, (req, res) => {
    const channelId = String(req.params.id);
    ensureChannelSettings(channelId);
    store.db
      .prepare("UPDATE channel_settings SET pinned_message_id = NULL, updated_at = ? WHERE channel_id = ?")
      .run(Date.now(), channelId);
    hub.broadcast("messenger:pinned", { channelId, messageId: null });
    res.json({ ok: true });
  });

  app.get("/api/messenger/bookmarks", requireAuth, (req, res) => {
    const rows = store.db
      .prepare(
        `SELECT b.message_id, b.note, b.remind_at, b.created_at,
                m.channel_id, m.body, m.sender_id, i.alias AS sender_alias, c.name AS channel_name
         FROM message_bookmarks b
         JOIN messages m ON m.id = b.message_id
         JOIN identities i ON i.awe_id = m.sender_id
         JOIN channels c ON c.id = m.channel_id
         WHERE b.awe_id = ?
         ORDER BY b.created_at DESC LIMIT 100`
      )
      .all(req.authUser!.aweId) as Array<Record<string, unknown>>;
    res.json({
      bookmarks: rows.map(r => ({
        messageId: String(r.message_id),
        channelId: String(r.channel_id),
        channelName: String(r.channel_name),
        senderId: String(r.sender_id),
        senderAlias: String(r.sender_alias),
        body: String(r.body),
        note: String(r.note || ""),
        remindAt: r.remind_at ? Number(r.remind_at) : null,
        createdAt: Number(r.created_at)
      }))
    });
  });

  app.post("/api/messenger/bookmarks", requireAuth, (req, res) => {
    const parsed = z
      .object({
        messageId: z.string().min(3).max(80),
        note: z.string().trim().max(240).optional().default(""),
        remindAt: z.number().int().positive().nullable().optional().default(null)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    store.db
      .prepare(
        `INSERT OR REPLACE INTO message_bookmarks(awe_id, message_id, note, remind_at, created_at)
         VALUES(?, ?, ?, ?, ?)`
      )
      .run(req.authUser!.aweId, parsed.data.messageId, parsed.data.note, parsed.data.remindAt, Date.now());
    res.status(201).json({ ok: true });
  });

  app.delete("/api/messenger/bookmarks/:messageId", requireAuth, (req, res) => {
    store.db
      .prepare("DELETE FROM message_bookmarks WHERE awe_id = ? AND message_id = ?")
      .run(req.authUser!.aweId, String(req.params.messageId));
    res.json({ ok: true });
  });

  // =========================================================================
  // 5. Polls & Voting
  // =========================================================================
  const formatPoll = (p: Record<string, unknown>, myAweId: string) => {
    const options = JSON.parse(String(p.options_json)) as string[];
    const votes = store.db
      .prepare("SELECT option_index, voter_id FROM chat_poll_votes WHERE poll_id = ?")
      .all(String(p.id)) as Array<{ option_index: number; voter_id: string }>;
    const counts = options.map((_, i) => votes.filter(v => v.option_index === i).length);
    const myVotes = votes.filter(v => v.voter_id === myAweId).map(v => v.option_index);
    return {
      id: String(p.id),
      channelId: String(p.channel_id),
      question: String(p.question),
      options,
      counts,
      totalVotes: votes.length,
      myVotes,
      multiSelect: Boolean(p.multi_select),
      closed: Boolean(p.closed),
      createdBy: String(p.created_by),
      createdAt: Number(p.created_at)
    };
  };

  app.get("/api/messenger/channels/:id/polls", requireAuth, (req, res) => {
    const rows = store.db
      .prepare("SELECT * FROM chat_polls WHERE channel_id = ? ORDER BY created_at DESC LIMIT 30")
      .all(String(req.params.id)) as Array<Record<string, unknown>>;
    res.json({ polls: rows.map(p => formatPoll(p, req.authUser!.aweId)) });
  });

  app.post("/api/messenger/channels/:id/polls", requireAuth, (req, res) => {
    const channelId = String(req.params.id);
    const parsed = z
      .object({
        question: z.string().trim().min(2).max(240),
        options: z.array(z.string().trim().min(1).max(80)).min(2).max(8),
        multiSelect: z.boolean().default(false)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", message: "Poll needs a question and 2–8 options." });
      return;
    }
    const id = `poll_${crypto.randomBytes(6).toString("hex")}`;
    store.db
      .prepare(
        `INSERT INTO chat_polls(id, channel_id, created_by, question, options_json, multi_select, closed, created_at)
         VALUES(?, ?, ?, ?, ?, ?, 0, ?)`
      )
      .run(id, channelId, req.authUser!.aweId, parsed.data.question, JSON.stringify(parsed.data.options), parsed.data.multiSelect ? 1 : 0, Date.now());
    const row = store.db.prepare("SELECT * FROM chat_polls WHERE id = ?").get(id) as Record<string, unknown>;
    const formatted = formatPoll(row, req.authUser!.aweId);
    hub.broadcast("messenger:poll", { channelId, poll: formatted });
    res.status(201).json({ ok: true, poll: formatted });
  });

  app.post("/api/messenger/polls/:pollId/vote", requireAuth, (req, res) => {
    const pollId = String(req.params.pollId);
    const parsed = z.object({ optionIndex: z.number().int().min(0).max(7) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const poll = store.db.prepare("SELECT * FROM chat_polls WHERE id = ?").get(pollId) as Record<string, unknown> | undefined;
    if (!poll || Boolean(poll.closed)) {
      res.status(404).json({ error: "poll_closed_or_missing" });
      return;
    }
    const options = JSON.parse(String(poll.options_json)) as string[];
    if (parsed.data.optionIndex >= options.length) {
      res.status(400).json({ error: "invalid_option" });
      return;
    }
    if (!Boolean(poll.multi_select)) {
      store.db.prepare("DELETE FROM chat_poll_votes WHERE poll_id = ? AND voter_id = ?").run(pollId, req.authUser!.aweId);
    }
    store.db
      .prepare("INSERT OR REPLACE INTO chat_poll_votes(poll_id, option_index, voter_id, created_at) VALUES(?, ?, ?, ?)")
      .run(pollId, parsed.data.optionIndex, req.authUser!.aweId, Date.now());
    const formatted = formatPoll(poll, req.authUser!.aweId);
    hub.broadcast("messenger:poll", { channelId: String(poll.channel_id), poll: formatted });
    res.json({ ok: true, poll: formatted });
  });

  // =========================================================================
  // 6. Node-Backed Channel Replication & History Integrity Digest
  // =========================================================================
  app.get("/api/messenger/channels/:id/replication", requireAuth, (req, res) => {
    const channelId = String(req.params.id);
    const msgs = store.db
      .prepare("SELECT id, body, signature, created_at FROM messages WHERE channel_id = ? AND deleted_at IS NULL ORDER BY created_at ASC")
      .all(channelId) as Array<{ id: string; body: string; signature: string; created_at: number }>;
    const digest = sha256Hex(msgs.map(m => `${m.id}:${m.signature}:${m.created_at}`).join("|"));
    const replicas = store.db
      .prepare(
        `SELECT cr.*, n.cluster_name, n.status AS node_status, n.region_bucket
         FROM channel_replicas cr JOIN nodes n ON n.node_id = cr.node_id
         WHERE cr.channel_id = ? ORDER BY cr.role ASC, cr.synced_at DESC`
      )
      .all(channelId) as Array<Record<string, unknown>>;

    res.json({
      channelId,
      messageCount: msgs.length,
      digestSha256: digest,
      replicationMode: replicas.length > 0 ? "node_replicated" : "local_sqlite_primary",
      replicas: replicas.map(r => ({
        nodeId: String(r.node_id),
        clusterName: String(r.cluster_name),
        region: String(r.region_bucket),
        role: String(r.role),
        status: String(r.status),
        nodeStatus: String(r.node_status),
        digestSha256: String(r.digest_sha256),
        messageCount: Number(r.message_count),
        syncedAt: Number(r.synced_at),
        inSync: String(r.digest_sha256) === digest
      })),
      honestNotice:
        replicas.length > 0
          ? "Replication metadata & SHA-256 history digests anchored to registered nodes. Full multi-host WAN transport requires running remote AWENET node daemons."
          : "Stored in local ACID SQLite WAL primary. Register online nodes and click Replicate to anchor SHA-256 replicas."
    });
  });

  app.post("/api/messenger/channels/:id/replicate", requireAuth, (req, res) => {
    const channelId = String(req.params.id);
    const onlineNodes = store.db
      .prepare("SELECT node_id FROM nodes WHERE status = 'online' AND removed_at IS NULL ORDER BY reputation_score DESC LIMIT 5")
      .all() as Array<{ node_id: string }>;
    if (onlineNodes.length === 0) {
      res.status(409).json({
        error: "no_online_nodes",
        message: "Register at least one online node in Node Dash before replicating channel history."
      });
      return;
    }
    const msgs = store.db
      .prepare("SELECT id, signature, created_at FROM messages WHERE channel_id = ? AND deleted_at IS NULL ORDER BY created_at ASC")
      .all(channelId) as Array<{ id: string; signature: string; created_at: number }>;
    const digest = sha256Hex(msgs.map(m => `${m.id}:${m.signature}:${m.created_at}`).join("|"));
    const now = Date.now();
    const stmt = store.db.prepare(
      `INSERT INTO channel_replicas(channel_id, node_id, role, digest_sha256, message_count, status, synced_at)
       VALUES(?, ?, ?, ?, ?, 'synced', ?)
       ON CONFLICT(channel_id, node_id) DO UPDATE SET digest_sha256 = excluded.digest_sha256, message_count = excluded.message_count, status = 'synced', synced_at = excluded.synced_at`
    );
    onlineNodes.forEach((n, idx) => {
      stmt.run(channelId, n.node_id, idx === 0 ? "primary" : "replica", digest, msgs.length, now);
    });
    res.json({ ok: true, replicatedCount: onlineNodes.length, digestSha256: digest });
  });

  // =========================================================================
  // 7. WebRTC Call Sessions, History & Join Links
  // =========================================================================
  app.get("/api/messenger/channels/:id/calls", requireAuth, (req, res) => {
    const rows = store.db
      .prepare(
        `SELECT cs.*, i.alias AS starter_alias FROM call_sessions cs
         JOIN identities i ON i.awe_id = cs.started_by
         WHERE cs.channel_id = ? ORDER BY cs.started_at DESC LIMIT 30`
      )
      .all(String(req.params.id)) as Array<Record<string, unknown>>;
    res.json({
      calls: rows.map(c => ({
        id: String(c.id),
        channelId: String(c.channel_id),
        joinCode: String(c.join_code),
        joinUrl: `awenet://call/${String(c.join_code)}`,
        callType: String(c.call_type),
        startedBy: String(c.started_by),
        starterAlias: String(c.starter_alias),
        status: String(c.status),
        participants: JSON.parse(String(c.participants_json || "[]")),
        startedAt: Number(c.started_at),
        endedAt: c.ended_at ? Number(c.ended_at) : null
      }))
    });
  });

  app.post("/api/messenger/channels/:id/calls", requireAuth, (req, res) => {
    const channelId = String(req.params.id);
    const parsed = z.object({ callType: z.enum(["audio", "video", "room", "screen"]).default("audio") }).safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const id = `call_${crypto.randomBytes(6).toString("hex")}`;
    const joinCode = `meet-${crypto.randomBytes(4).toString("hex")}`;
    const now = Date.now();
    const participants = [{ aweId: req.authUser!.aweId, alias: req.authUser!.alias, joinedAt: now }];
    store.db
      .prepare(
        `INSERT INTO call_sessions(id, channel_id, join_code, call_type, started_by, status, participants_json, started_at)
         VALUES(?, ?, ?, ?, ?, 'active', ?, ?)`
      )
      .run(id, channelId, joinCode, parsed.data.callType, req.authUser!.aweId, JSON.stringify(participants), now);
    hub.broadcast("call:started", { id, channelId, joinCode, callType: parsed.data.callType, startedBy: req.authUser!.aweId, alias: req.authUser!.alias });
    res.status(201).json({ ok: true, id, joinCode, joinUrl: `awenet://call/${joinCode}`, callType: parsed.data.callType });
  });

  app.post("/api/messenger/calls/:callId/join", requireAuth, (req, res) => {
    const callId = String(req.params.callId);
    const row = store.db.prepare("SELECT * FROM call_sessions WHERE id = ? OR join_code = ?").get(callId, callId) as
      | Record<string, unknown>
      | undefined;
    if (!row || String(row.status) !== "active") {
      res.status(404).json({ error: "call_not_active" });
      return;
    }
    const participants = JSON.parse(String(row.participants_json || "[]")) as Array<{ aweId: string; alias: string; joinedAt: number }>;
    if (!participants.some(p => p.aweId === req.authUser!.aweId)) {
      participants.push({ aweId: req.authUser!.aweId, alias: req.authUser!.alias, joinedAt: Date.now() });
      store.db.prepare("UPDATE call_sessions SET participants_json = ? WHERE id = ?").run(JSON.stringify(participants), String(row.id));
    }
    res.json({ ok: true, id: String(row.id), channelId: String(row.channel_id), callType: String(row.call_type), participants });
  });

  app.post("/api/messenger/calls/:callId/end", requireAuth, (req, res) => {
    const callId = String(req.params.callId);
    store.db
      .prepare("UPDATE call_sessions SET status = 'ended', ended_at = ? WHERE id = ? AND status = 'active'")
      .run(Date.now(), callId);
    hub.broadcast("call:ended", { id: callId, endedBy: req.authUser!.aweId });
    res.json({ ok: true });
  });

  // =========================================================================
  // 8. Bots Ecosystem & Authenticated Bot API
  // =========================================================================
  app.get("/api/messenger/bots", requireAuth, (req, res) => {
    const rows = store.db
      .prepare(
        `SELECT id, owner_id, name, handle, description, token_prefix, webhook_url, commands_json, auto_replies_json, enabled, created_at
         FROM chat_bots WHERE owner_id = ? OR ? = 'founder' ORDER BY created_at DESC`
      )
      .all(req.authUser!.aweId, req.authUser!.role) as Array<Record<string, unknown>>;
    res.json({
      bots: rows.map(b => {
        const bound = store.db
          .prepare("SELECT channel_id FROM chat_bot_channels WHERE bot_id = ?")
          .all(String(b.id)) as Array<{ channel_id: string }>;
        return {
          id: String(b.id),
          name: String(b.name),
          handle: String(b.handle),
          description: String(b.description),
          tokenPrefix: String(b.token_prefix),
          webhookUrl: String(b.webhook_url),
          commands: JSON.parse(String(b.commands_json || "[]")),
          autoReplies: JSON.parse(String(b.auto_replies_json || "[]")),
          enabled: Boolean(b.enabled),
          channelIds: bound.map(x => x.channel_id),
          createdAt: Number(b.created_at)
        };
      })
    });
  });

  app.post("/api/messenger/bots", requireAuth, (req, res) => {
    const parsed = z
      .object({
        name: z.string().trim().min(2).max(60),
        handle: z.string().trim().toLowerCase().regex(/^[a-z0-9_]{3,32}$/),
        description: z.string().trim().max(300).optional().default(""),
        webhookUrl: z.string().trim().max(300).optional().default(""),
        commands: z.array(z.string().trim().min(1).max(32)).max(20).optional().default(["/help", "/status"]),
        autoReplies: z
          .array(z.object({ trigger: z.string().trim().min(1).max(60), response: z.string().trim().min(1).max(400) }))
          .max(20)
          .optional()
          .default([])
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", message: "Handle must be 3–32 lowercase alphanumeric/underscore chars." });
      return;
    }
    if (!isSafeWebhookUrl(parsed.data.webhookUrl)) {
      res.status(400).json({ error: "blocked_webhook_url", message: "Private/localhost webhook URLs are blocked." });
      return;
    }
    const id = `bot_${crypto.randomBytes(6).toString("hex")}`;
    const rawToken = `awe_bot_${crypto.randomBytes(18).toString("base64url")}`;
    const webhookSecret = `bwh_${crypto.randomBytes(16).toString("base64url")}`;
    try {
      store.db
        .prepare(
          `INSERT INTO chat_bots(id, owner_id, name, handle, description, token_prefix, token_hash, webhook_url, webhook_secret, commands_json, auto_replies_json, enabled, created_at)
           VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
        )
        .run(
          id,
          req.authUser!.aweId,
          parsed.data.name,
          parsed.data.handle,
          parsed.data.description,
          rawToken.slice(0, 14),
          sha256Hex(rawToken),
          parsed.data.webhookUrl,
          webhookSecret,
          JSON.stringify(parsed.data.commands),
          JSON.stringify(parsed.data.autoReplies),
          Date.now()
        );
    } catch {
      res.status(409).json({ error: "duplicate_handle", message: "Bot handle is already taken." });
      return;
    }
    res.status(201).json({
      ok: true,
      id,
      handle: parsed.data.handle,
      oneTimeBotToken: rawToken,
      oneTimeWebhookSecret: webhookSecret,
      warning: "Save your bot token now — it is hashed in SQLite and cannot be viewed again."
    });
  });

  app.post("/api/messenger/bots/:id/channels", requireAuth, (req, res) => {
    const botId = String(req.params.id);
    const parsed = z.object({ channelId: z.string().min(3).max(80) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const bot = store.db.prepare("SELECT owner_id FROM chat_bots WHERE id = ?").get(botId) as { owner_id: string } | undefined;
    if (!bot || (bot.owner_id !== req.authUser!.aweId && req.authUser!.role !== "founder")) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    store.db
      .prepare("INSERT OR IGNORE INTO chat_bot_channels(bot_id, channel_id, added_by, added_at) VALUES(?, ?, ?, ?)")
      .run(botId, parsed.data.channelId, req.authUser!.aweId, Date.now());
    res.json({ ok: true });
  });

  app.delete("/api/messenger/bots/:id", requireAuth, (req, res) => {
    const botId = String(req.params.id);
    const bot = store.db.prepare("SELECT owner_id FROM chat_bots WHERE id = ?").get(botId) as { owner_id: string } | undefined;
    if (!bot || (bot.owner_id !== req.authUser!.aweId && req.authUser!.role !== "founder")) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    store.db.prepare("DELETE FROM chat_bots WHERE id = ?").run(botId);
    res.json({ ok: true });
  });

  // External Bot API — authenticated via X-AWENET-BOT-TOKEN header
  app.post("/api/bots/messages", (req, res) => {
    const rawToken = String(req.headers["x-awenet-bot-token"] || "").trim();
    if (!rawToken) {
      res.status(401).json({ error: "missing_bot_token" });
      return;
    }
    const bot = store.db
      .prepare("SELECT * FROM chat_bots WHERE token_hash = ? AND enabled = 1")
      .get(sha256Hex(rawToken)) as Record<string, unknown> | undefined;
    if (!bot) {
      res.status(401).json({ error: "invalid_bot_token" });
      return;
    }
    const parsed = z
      .object({
        channelId: z.string().min(3).max(80),
        text: z.string().trim().min(1).max(4000)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const bound = store.db
      .prepare("SELECT 1 FROM chat_bot_channels WHERE bot_id = ? AND channel_id = ?")
      .get(String(bot.id), parsed.data.channelId);
    if (!bound) {
      res.status(403).json({ error: "bot_not_in_channel", message: "Install this bot in the target channel first." });
      return;
    }
    const msgId = `msg_bot_${crypto.randomBytes(6).toString("hex")}`;
    const now = Date.now();
    const botSig = `bot-hmac:${crypto.createHmac("sha256", String(bot.webhook_secret)).update(`${msgId}|${parsed.data.channelId}|${parsed.data.text}`).digest("hex")}`;
    store.db
      .prepare(
        `INSERT INTO messages(id, channel_id, sender_id, body, encoding, signature, verified, created_at)
         VALUES(?, ?, ?, ?, 'signed-plain', ?, 1, ?)`
      )
      .run(msgId, parsed.data.channelId, String(bot.owner_id), `[BOT @${String(bot.handle)}] ${parsed.data.text}`, botSig, now);
    hub.broadcast("message:new", { channelId: parsed.data.channelId, messageId: msgId, botHandle: String(bot.handle) });
    res.status(201).json({ ok: true, messageId: msgId, channelId: parsed.data.channelId });
  });

  // =========================================================================
  // 9. Expiring File Share Links
  // =========================================================================
  app.post("/api/files/:id/share-link", requireAuth, (req, res) => {
    const fileId = String(req.params.id);
    const file = store.db.prepare("SELECT id, owner_id, name FROM files WHERE id = ?").get(fileId) as
      | { id: string; owner_id: string; name: string }
      | undefined;
    if (!file) {
      res.status(404).json({ error: "file_not_found" });
      return;
    }
    if (file.owner_id !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const parsed = z
      .object({
        ttlHours: z.number().int().min(1).max(720).default(24),
        maxDownloads: z.number().int().min(1).max(1000).nullable().optional().default(null)
      })
      .safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const token = randomToken(18);
    const now = Date.now();
    const expiresAt = now + parsed.data.ttlHours * 3600000;
    store.db
      .prepare(
        "INSERT INTO file_share_links(token, file_id, created_by, expires_at, downloads, max_downloads, created_at) VALUES(?, ?, ?, ?, 0, ?, ?)"
      )
      .run(token, file.id, req.authUser!.aweId, expiresAt, parsed.data.maxDownloads, now);
    res.status(201).json({ ok: true, token, sharePath: `/api/files/shared/${token}`, expiresAt });
  });

  app.get("/api/files/shared/:token", (req, res) => {
    const token = String(req.params.token);
    const link = store.db.prepare("SELECT * FROM file_share_links WHERE token = ?").get(token) as
      | Record<string, unknown>
      | undefined;
    if (!link) {
      res.status(404).json({ error: "link_not_found" });
      return;
    }
    if (Number(link.expires_at) < Date.now()) {
      res.status(410).json({ error: "link_expired" });
      return;
    }
    if (link.max_downloads !== null && Number(link.downloads) >= Number(link.max_downloads)) {
      res.status(410).json({ error: "download_limit_reached" });
      return;
    }
    const file = store.db.prepare("SELECT name, mime_type, storage_key FROM files WHERE id = ?").get(String(link.file_id)) as
      | { name: string; mime_type: string; storage_key: string }
      | undefined;
    if (!file) {
      res.status(404).json({ error: "file_missing" });
      return;
    }
    const safeRoot = path.resolve(store.uploadsDir) + path.sep;
    const resolved = path.resolve(store.uploadsDir, path.basename(file.storage_key));
    if (!resolved.startsWith(safeRoot) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: "file_blob_missing" });
      return;
    }
    store.db.prepare("UPDATE file_share_links SET downloads = downloads + 1 WHERE token = ?").run(token);
    res.setHeader("Content-Type", file.mime_type || "application/octet-stream");
    res.setHeader("Content-Disposition", `attachment; filename="${file.name.replace(/["\\\r\n]/g, "_")}"`);
    fs.createReadStream(resolved).pipe(res);
  });
}
