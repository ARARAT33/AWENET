import crypto from "node:crypto";
import type { Express, RequestHandler } from "express";
import { z } from "zod";
import { sha256Hex } from "./crypto.ts";
import type { AwenetDatabase } from "./db.ts";
import type { AwenetRealtimeHub } from "./ws.ts";

const PostCategorySchema = z.enum([
  "General",
  "Engineering",
  "Governance",
  "Knowledge",
  "Showcase",
  "Marketplace"
]);

const CreatePostSchema = z.object({
  postType: z.enum(["post", "forum_thread"]).default("post"),
  title: z.string().trim().max(160).optional().default(""),
  body: z.string().trim().min(1).max(20_000),
  category: PostCategorySchema.optional().default("General"),
  tags: z.array(z.string().trim().min(1).max(32)).max(10).optional().default([]),
  linkedRef: z.string().trim().max(160).optional().default("")
});

const CreateCommentSchema = z.object({
  body: z.string().trim().min(1).max(4000),
  parentCommentId: z.string().trim().max(80).optional()
});

const VoteSchema = z.object({
  value: z.union([z.literal(1), z.literal(-1), z.literal(0)])
});

function formatPostRow(row: Record<string, unknown>, viewerId: string) {
  let tags: string[] = [];
  try {
    const parsed = JSON.parse(String(row.tags_json || "[]"));
    if (Array.isArray(parsed)) tags = parsed.map(String);
  } catch {
    tags = [];
  }
  return {
    id: String(row.id),
    postType: String(row.post_type) as "post" | "forum_thread",
    title: String(row.title || ""),
    body: String(row.body),
    category: String(row.category),
    tags,
    linkedRef: row.linked_ref ? String(row.linked_ref) : null,
    authorId: String(row.author_id),
    authorAlias: String(row.author_alias || "Unknown"),
    authorUid: row.author_uid ? String(row.author_uid) : null,
    authorRole: String(row.author_role || "member"),
    cid: String(row.cid),
    pinned: Boolean(row.pinned),
    score: Number(row.score || 0),
    commentCount: Number(row.comment_count || 0),
    myVote: Number(row.my_vote || 0),
    isFollowingAuthor: Boolean(row.is_following_author),
    isMine: String(row.author_id) === viewerId,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at)
  };
}

export function registerSocialNetwork(
  app: Express,
  store: AwenetDatabase,
  hub: AwenetRealtimeHub,
  requireAuth: RequestHandler
) {
  app.get("/api/social/posts", requireAuth, (req, res) => {
    const viewerId = req.authUser!.aweId;
    const feed = typeof req.query.feed === "string" ? req.query.feed : "all";
    const category = typeof req.query.category === "string" ? req.query.category : "";
    const rawLimit = Number(req.query.limit ?? 60);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 100) : 60;

    const where: string[] = [];
    const params: Array<string | number> = [viewerId, viewerId];

    if (feed === "forums") {
      where.push("p.post_type = 'forum_thread'");
    } else if (feed === "posts") {
      where.push("p.post_type = 'post'");
    } else if (feed === "following") {
      where.push("EXISTS (SELECT 1 FROM social_follows sf2 WHERE sf2.follower_id = ? AND sf2.following_id = p.author_id)");
      params.push(viewerId);
    }

    if (category && PostCategorySchema.safeParse(category).success) {
      where.push("p.category = ?");
      params.push(category);
    }

    const whereClause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    params.push(limit);

    const rows = store.db
      .prepare(
        `SELECT p.*,
                i.alias AS author_alias,
                i.uid AS author_uid,
                i.role AS author_role,
                COALESCE((SELECT SUM(v.value) FROM community_votes v WHERE v.post_id = p.id), 0) AS score,
                (SELECT COUNT(*) FROM community_comments c WHERE c.post_id = p.id) AS comment_count,
                COALESCE((SELECT v2.value FROM community_votes v2 WHERE v2.post_id = p.id AND v2.voter_id = ?), 0) AS my_vote,
                CASE WHEN EXISTS (SELECT 1 FROM social_follows sf WHERE sf.follower_id = ? AND sf.following_id = p.author_id) THEN 1 ELSE 0 END AS is_following_author
         FROM community_posts p
         JOIN identities i ON i.awe_id = p.author_id
         ${whereClause}
         ORDER BY p.pinned DESC, p.created_at DESC
         LIMIT ?`
      )
      .all(...params) as Array<Record<string, unknown>>;

    res.json({
      posts: rows.map(r => formatPostRow(r, viewerId)),
      total: rows.length
    });
  });

  app.get("/api/social/posts/:id", requireAuth, (req, res) => {
    const viewerId = req.authUser!.aweId;
    const postId = String(req.params.id);
    const row = store.db
      .prepare(
        `SELECT p.*,
                i.alias AS author_alias,
                i.uid AS author_uid,
                i.role AS author_role,
                COALESCE((SELECT SUM(v.value) FROM community_votes v WHERE v.post_id = p.id), 0) AS score,
                (SELECT COUNT(*) FROM community_comments c WHERE c.post_id = p.id) AS comment_count,
                COALESCE((SELECT v2.value FROM community_votes v2 WHERE v2.post_id = p.id AND v2.voter_id = ?), 0) AS my_vote,
                CASE WHEN EXISTS (SELECT 1 FROM social_follows sf WHERE sf.follower_id = ? AND sf.following_id = p.author_id) THEN 1 ELSE 0 END AS is_following_author
         FROM community_posts p
         JOIN identities i ON i.awe_id = p.author_id
         WHERE p.id = ?`
      )
      .get(viewerId, viewerId, postId) as Record<string, unknown> | undefined;

    if (!row) {
      res.status(404).json({ error: "post_not_found" });
      return;
    }

    const comments = store.db
      .prepare(
        `SELECT c.*, i.alias AS author_alias, i.uid AS author_uid
         FROM community_comments c
         JOIN identities i ON i.awe_id = c.author_id
         WHERE c.post_id = ?
         ORDER BY c.created_at ASC
         LIMIT 500`
      )
      .all(postId) as Array<Record<string, unknown>>;

    res.json({
      post: formatPostRow(row, viewerId),
      comments: comments.map(c => ({
        id: String(c.id),
        postId: String(c.post_id),
        parentCommentId: c.parent_comment_id ? String(c.parent_comment_id) : null,
        authorId: String(c.author_id),
        authorAlias: String(c.author_alias || "Unknown"),
        authorUid: c.author_uid ? String(c.author_uid) : null,
        body: String(c.body),
        cid: String(c.cid),
        createdAt: Number(c.created_at)
      }))
    });
  });

  app.post("/api/social/posts", requireAuth, (req, res) => {
    const parsed = CreatePostSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", details: parsed.error.flatten() });
      return;
    }
    if (parsed.data.postType === "forum_thread" && parsed.data.title.length < 3) {
      res.status(400).json({ error: "title_required", message: "Forum threads require a title of at least 3 characters." });
      return;
    }
    const id = `pst_${crypto.randomBytes(6).toString("hex")}`;
    const now = Date.now();
    const authorId = req.authUser!.aweId;
    const cid = `cid:sha256:${sha256Hex(`${parsed.data.postType}|${parsed.data.title}|${parsed.data.body}|${authorId}`).slice(0, 32)}`;
    const tags = Array.from(new Set(parsed.data.tags.map(t => t.toLowerCase())));

    store.db
      .prepare(
        `INSERT INTO community_posts(id, post_type, title, body, category, tags_json, linked_ref, author_id, cid, pinned, created_at, updated_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
      )
      .run(
        id,
        parsed.data.postType,
        parsed.data.title,
        parsed.data.body,
        parsed.data.category,
        JSON.stringify(tags),
        parsed.data.linkedRef || null,
        authorId,
        cid,
        now,
        now
      );

    store.audit(authorId, "social.post_created", "post", id, { postType: parsed.data.postType, cid });
    hub.broadcast("social:post", { id, postType: parsed.data.postType, category: parsed.data.category, authorId, cid });

    res.status(201).json({
      id,
      postType: parsed.data.postType,
      title: parsed.data.title,
      body: parsed.data.body,
      category: parsed.data.category,
      tags,
      linkedRef: parsed.data.linkedRef || null,
      authorId,
      cid,
      score: 0,
      commentCount: 0,
      createdAt: now
    });
  });

  app.delete("/api/social/posts/:id", requireAuth, (req, res) => {
    const postId = String(req.params.id);
    const existing = store.db
      .prepare("SELECT id, author_id FROM community_posts WHERE id = ?")
      .get(postId) as { id: string; author_id: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: "post_not_found" });
      return;
    }
    if (existing.author_id !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    store.db.prepare("DELETE FROM community_posts WHERE id = ?").run(postId);
    store.audit(req.authUser!.aweId, "social.post_deleted", "post", postId, {});
    res.json({ ok: true, id: postId });
  });

  app.post("/api/social/posts/:id/comments", requireAuth, (req, res) => {
    const postId = String(req.params.id);
    const post = store.db.prepare("SELECT id FROM community_posts WHERE id = ?").get(postId);
    if (!post) {
      res.status(404).json({ error: "post_not_found" });
      return;
    }
    const parsed = CreateCommentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error", details: parsed.error.flatten() });
      return;
    }
    if (parsed.data.parentCommentId) {
      const parent = store.db
        .prepare("SELECT id FROM community_comments WHERE id = ? AND post_id = ?")
        .get(parsed.data.parentCommentId, postId);
      if (!parent) {
        res.status(400).json({ error: "parent_comment_not_found" });
        return;
      }
    }
    const id = `cmt_${crypto.randomBytes(6).toString("hex")}`;
    const now = Date.now();
    const authorId = req.authUser!.aweId;
    const cid = `cid:sha256:${sha256Hex(`${postId}|${authorId}|${parsed.data.body}|${now}`).slice(0, 32)}`;

    store.db
      .prepare(
        `INSERT INTO community_comments(id, post_id, parent_comment_id, author_id, body, cid, created_at)
         VALUES(?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, postId, parsed.data.parentCommentId ?? null, authorId, parsed.data.body, cid, now);

    hub.broadcast("social:comment", { id, postId, authorId, cid });
    res.status(201).json({
      id,
      postId,
      parentCommentId: parsed.data.parentCommentId ?? null,
      authorId,
      body: parsed.data.body,
      cid,
      createdAt: now
    });
  });

  app.post("/api/social/posts/:id/vote", requireAuth, (req, res) => {
    const postId = String(req.params.id);
    const post = store.db.prepare("SELECT id, author_id FROM community_posts WHERE id = ?").get(postId) as
      | { id: string; author_id: string }
      | undefined;
    if (!post) {
      res.status(404).json({ error: "post_not_found" });
      return;
    }
    const parsed = VoteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const voterId = req.authUser!.aweId;
    if (parsed.data.value === 0) {
      store.db.prepare("DELETE FROM community_votes WHERE post_id = ? AND voter_id = ?").run(postId, voterId);
    } else {
      store.db
        .prepare(
          `INSERT INTO community_votes(post_id, voter_id, value, created_at)
           VALUES(?, ?, ?, ?)
           ON CONFLICT(post_id, voter_id) DO UPDATE SET value = excluded.value, created_at = excluded.created_at`
        )
        .run(postId, voterId, parsed.data.value, Date.now());
    }
    const agg = store.db
      .prepare("SELECT COALESCE(SUM(value), 0) AS score FROM community_votes WHERE post_id = ?")
      .get(postId) as { score: number };
    res.json({ ok: true, postId, myVote: parsed.data.value, score: Number(agg.score || 0) });
  });

  app.post("/api/social/follow/:aweId", requireAuth, (req, res) => {
    const followerId = req.authUser!.aweId;
    const followingId = String(req.params.aweId);
    if (followerId === followingId) {
      res.status(400).json({ error: "cannot_follow_self" });
      return;
    }
    const target = store.db.prepare("SELECT awe_id FROM identities WHERE awe_id = ?").get(followingId);
    if (!target) {
      res.status(404).json({ error: "identity_not_found" });
      return;
    }
    store.db
      .prepare("INSERT OR IGNORE INTO social_follows(follower_id, following_id, created_at) VALUES(?, ?, ?)")
      .run(followerId, followingId, Date.now());
    res.json({ ok: true, following: true, targetId: followingId });
  });

  app.delete("/api/social/follow/:aweId", requireAuth, (req, res) => {
    const followerId = req.authUser!.aweId;
    const followingId = String(req.params.aweId);
    store.db.prepare("DELETE FROM social_follows WHERE follower_id = ? AND following_id = ?").run(followerId, followingId);
    res.json({ ok: true, following: false, targetId: followingId });
  });

  app.get("/api/social/creators", requireAuth, (req, res) => {
    const viewerId = req.authUser!.aweId;
    const rows = store.db
      .prepare(
        `SELECT i.awe_id, i.alias, i.uid, i.bio, i.role,
                (SELECT COUNT(*) FROM social_follows f WHERE f.following_id = i.awe_id) AS followers_count,
                (SELECT COUNT(*) FROM community_posts p WHERE p.author_id = i.awe_id) AS posts_count,
                (SELECT COUNT(*) FROM knowledge_entries k WHERE k.author_id = i.awe_id) AS knowledge_count,
                (SELECT COUNT(*) FROM sites s WHERE s.owner_id = i.awe_id) AS sites_count,
                CASE WHEN EXISTS (SELECT 1 FROM social_follows sf WHERE sf.follower_id = ? AND sf.following_id = i.awe_id) THEN 1 ELSE 0 END AS is_following
         FROM identities i
         WHERE i.status = 'active'
         ORDER BY followers_count DESC, posts_count DESC, knowledge_count DESC
         LIMIT 50`
      )
      .all(viewerId) as Array<Record<string, unknown>>;

    res.json({
      creators: rows.map(r => ({
        aweId: String(r.awe_id),
        alias: String(r.alias),
        uid: r.uid ? String(r.uid) : null,
        bio: String(r.bio || ""),
        role: String(r.role || "member"),
        followersCount: Number(r.followers_count || 0),
        postsCount: Number(r.posts_count || 0),
        knowledgeCount: Number(r.knowledge_count || 0),
        sitesCount: Number(r.sites_count || 0),
        isFollowing: Boolean(r.is_following),
        isMe: String(r.awe_id) === viewerId
      }))
    });
  });
}
