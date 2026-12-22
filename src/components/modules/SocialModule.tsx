import React, { useCallback, useEffect, useState } from "react";
import {
  ArrowBigDown,
  ArrowBigUp,
  MessageSquare,
  Plus,
  Send,
  Shield,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X
} from "lucide-react";
import { useAwenet } from "../../context/AwenetContext";
import { apiRequest } from "../../core/api";
import { shortId } from "../../core/crypto";

interface SocialPost {
  id: string;
  postType: "post" | "forum_thread";
  title: string;
  body: string;
  category: string;
  tags: string[];
  linkedRef: string | null;
  authorId: string;
  authorAlias: string;
  authorUid: string | null;
  authorRole: string;
  cid: string;
  pinned: boolean;
  score: number;
  commentCount: number;
  myVote: number;
  isFollowingAuthor: boolean;
  isMine: boolean;
  createdAt: number;
}

interface SocialComment {
  id: string;
  postId: string;
  parentCommentId: string | null;
  authorId: string;
  authorAlias: string;
  authorUid: string | null;
  body: string;
  cid: string;
  createdAt: number;
}

interface CreatorRow {
  aweId: string;
  alias: string;
  uid: string | null;
  bio: string;
  role: string;
  followersCount: number;
  postsCount: number;
  knowledgeCount: number;
  sitesCount: number;
  isFollowing: boolean;
  isMe: boolean;
}

const CATEGORIES = ["All", "General", "Engineering", "Governance", "Knowledge", "Showcase", "Marketplace"] as const;

export function SocialModule() {
  const { notify } = useAwenet();
  const [feed, setFeed] = useState<"all" | "forums" | "posts" | "following" | "creators">("all");
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>("All");
  const [posts, setPosts] = useState<SocialPost[]>([]);
  const [creators, setCreators] = useState<CreatorRow[]>([]);
  const [loading, setLoading] = useState(false);

  const [showComposer, setShowComposer] = useState(false);
  const [postType, setPostType] = useState<"post" | "forum_thread">("forum_thread");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [formCategory, setFormCategory] = useState("Engineering");
  const [tagsText, setTagsText] = useState("");

  const [selectedPost, setSelectedPost] = useState<SocialPost | null>(null);
  const [comments, setComments] = useState<SocialComment[]>([]);
  const [replyBody, setReplyBody] = useState("");

  const loadFeed = useCallback(async () => {
    setLoading(true);
    try {
      if (feed === "creators") {
        const res = await apiRequest<{ creators: CreatorRow[] }>("GET", "/api/social/creators");
        setCreators(res.creators || []);
      } else {
        const qs = new URLSearchParams({ feed });
        if (category !== "All") qs.set("category", category);
        const res = await apiRequest<{ posts: SocialPost[] }>("GET", `/api/social/posts?${qs.toString()}`);
        setPosts(res.posts || []);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to load community feed.");
    } finally {
      setLoading(false);
    }
  }, [feed, category, notify]);

  useEffect(() => {
    void loadFeed();
  }, [loadFeed]);

  const openThread = async (post: SocialPost) => {
    setSelectedPost(post);
    try {
      const res = await apiRequest<{ post: SocialPost; comments: SocialComment[] }>("GET", `/api/social/posts/${post.id}`);
      setSelectedPost(res.post);
      setComments(res.comments || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to load thread.");
    }
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!body.trim()) {
      notify("Post body cannot be empty.");
      return;
    }
    if (postType === "forum_thread" && title.trim().length < 3) {
      notify("Forum threads need a title (at least 3 characters).");
      return;
    }
    try {
      const tags = tagsText
        .split(",")
        .map(t => t.trim())
        .filter(Boolean);
      const created = await apiRequest<{ id: string }>("POST", "/api/social/posts", {
        postType,
        title: title.trim(),
        body: body.trim(),
        category: formCategory,
        tags
      });
      setTitle("");
      setBody("");
      setTagsText("");
      setShowComposer(false);
      notify(postType === "forum_thread" ? "Forum thread published." : "Community post published.");
      await loadFeed();
      if (created.id) {
        const detail = await apiRequest<{ post: SocialPost; comments: SocialComment[] }>("GET", `/api/social/posts/${created.id}`);
        setSelectedPost(detail.post);
        setComments(detail.comments || []);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : "Publish failed.");
    }
  };

  const handleVote = async (post: SocialPost, targetVal: 1 | -1) => {
    const nextVal = post.myVote === targetVal ? 0 : targetVal;
    try {
      const res = await apiRequest<{ score: number; myVote: number }>("POST", `/api/social/posts/${post.id}/vote`, {
        value: nextVal
      });
      setPosts(prev => prev.map(p => (p.id === post.id ? { ...p, score: res.score, myVote: res.myVote } : p)));
      if (selectedPost?.id === post.id) {
        setSelectedPost({ ...selectedPost, score: res.score, myVote: res.myVote });
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : "Vote failed.");
    }
  };

  const handleReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPost || !replyBody.trim()) return;
    try {
      await apiRequest("POST", `/api/social/posts/${selectedPost.id}/comments`, {
        body: replyBody.trim()
      });
      setReplyBody("");
      notify("Reply posted (append-only CID).");
      await openThread(selectedPost);
      void loadFeed();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Reply failed.");
    }
  };

  const handleFollowToggle = async (targetId: string, currentlyFollowing: boolean) => {
    try {
      await apiRequest(currentlyFollowing ? "DELETE" : "POST", `/api/social/follow/${encodeURIComponent(targetId)}`);
      notify(currentlyFollowing ? "Unfollowed creator." : "Following creator.");
      void loadFeed();
      if (selectedPost?.authorId === targetId) {
        setSelectedPost({ ...selectedPost, isFollowingAuthor: !currentlyFollowing });
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : "Follow update failed.");
    }
  };

  const handleDelete = async (postId: string) => {
    try {
      await apiRequest("DELETE", `/api/social/posts/${postId}`);
      notify("Post deleted.");
      if (selectedPost?.id === postId) {
        setSelectedPost(null);
        setComments([]);
      }
      void loadFeed();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Delete failed.");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F3F7FC]">Social &amp; Public Forums</h1>
          <p className="mt-1 text-sm text-[#8FA2B7]">
            Community feed, threaded public discussions, creator follows &amp; CID-stamped comments synced in real time.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowComposer(true)}
          className="inline-flex items-center gap-2 rounded-xl bg-[#DFC07A] px-4 py-2 text-sm font-semibold text-[#0B1119] hover:opacity-95"
        >
          <Plus className="h-4 w-4" />
          New Post / Thread
        </button>
      </div>

      <div className="flex flex-wrap gap-1.5 rounded-xl border border-[#223042] bg-[#0D141D] p-1.5">
        {([
          { id: "all", label: "All Activity" },
          { id: "forums", label: "Public Forums" },
          { id: "posts", label: "Posts" },
          { id: "following", label: "Following" },
          { id: "creators", label: "Creators" }
        ] as const).map(item => (
          <button
            key={item.id}
            type="button"
            onClick={() => setFeed(item.id)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              feed === item.id ? "bg-[#182433] text-[#DFC07A]" : "text-[#8FA2B7] hover:text-[#ECF1F7]"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {feed !== "creators" && (
        <div className="flex flex-wrap gap-1.5">
          {CATEGORIES.map(cat => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                category === cat
                  ? "border-[#DFC07A]/60 bg-[#DFC07A]/10 text-[#DFC07A]"
                  : "border-[#223042] bg-[#111924] text-[#8FA2B7] hover:text-[#ECF1F7]"
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      )}

      {feed === "creators" ? (
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {creators.map(c => (
            <div key={c.aweId} className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5 text-sm font-semibold text-[#F3F7FC]">
                    {c.alias}
                    {c.role === "founder" && <Shield className="h-3.5 w-3.5 text-[#DFC07A]" />}
                  </div>
                  <div className="font-mono text-[11px] text-[#7E92A8]">
                    {c.uid ? `@${c.uid} · ` : ""}
                    {shortId(c.aweId, 6, 4)}
                  </div>
                </div>
                {!c.isMe && (
                  <button
                    type="button"
                    onClick={() => void handleFollowToggle(c.aweId, c.isFollowing)}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                      c.isFollowing
                        ? "border-[#4EC49F]/50 bg-[#4EC49F]/10 text-[#4EC49F]"
                        : "border-[#223042] text-[#ECF1F7] hover:border-[#DFC07A]/50"
                    }`}
                  >
                    {c.isFollowing ? <UserCheck className="h-3.5 w-3.5" /> : <UserPlus className="h-3.5 w-3.5" />}
                    {c.isFollowing ? "Following" : "Follow"}
                  </button>
                )}
              </div>
              {c.bio && <p className="text-xs text-[#8FA2B7]">{c.bio}</p>}
              <div className="grid grid-cols-3 gap-2 border-t border-[#223042] pt-2.5 text-center text-[11px]">
                <div>
                  <div className="font-mono font-semibold text-[#F3F7FC]">{c.followersCount}</div>
                  <div className="text-[#7E92A8]">Followers</div>
                </div>
                <div>
                  <div className="font-mono font-semibold text-[#F3F7FC]">{c.postsCount}</div>
                  <div className="text-[#7E92A8]">Posts</div>
                </div>
                <div>
                  <div className="font-mono font-semibold text-[#F3F7FC]">{c.knowledgeCount + c.sitesCount}</div>
                  <div className="text-[#7E92A8]">Published</div>
                </div>
              </div>
            </div>
          ))}
          {!loading && creators.length === 0 && (
            <div className="col-span-full rounded-xl border border-dashed border-[#223042] p-8 text-center text-sm text-[#7E92A8]">
              <Users className="mx-auto mb-2 h-6 w-6 opacity-60" />
              No active creators found yet.
            </div>
          )}
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[1fr_1.15fr]">
          <div className="space-y-3">
            {posts.map(p => (
              <div
                key={p.id}
                className={`rounded-xl border p-4 transition ${
                  selectedPost?.id === p.id
                    ? "border-[#DFC07A]/60 bg-[#14202F]"
                    : "border-[#223042] bg-[#111924] hover:border-[#2A3A4F]"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <button type="button" onClick={() => void openThread(p)} className="min-w-0 flex-1 text-left">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#7E92A8]">
                      <span className="font-medium text-[#DFC07A]">
                        {p.postType === "forum_thread" ? "Forum Thread" : "Post"}
                      </span>
                      <span>· {p.category}</span>
                      <span>· {p.authorAlias}</span>
                    </div>
                    {p.title && <h3 className="mt-1 text-sm font-semibold text-[#F3F7FC]">{p.title}</h3>}
                    <p className="mt-1 line-clamp-3 text-xs text-[#8FA2B7]">{p.body}</p>
                  </button>
                  <div className="flex flex-col items-center gap-0.5 text-xs">
                    <button
                      type="button"
                      aria-label={`Upvote ${p.title || p.id}`}
                      onClick={() => void handleVote(p, 1)}
                      className={`rounded p-0.5 ${p.myVote === 1 ? "text-[#4EC49F]" : "text-[#7E92A8] hover:text-[#F3F7FC]"}`}
                    >
                      <ArrowBigUp className="h-4 w-4" />
                    </button>
                    <span className="font-mono text-[11px] font-semibold tabular-nums text-[#F3F7FC]">{p.score}</span>
                    <button
                      type="button"
                      aria-label={`Downvote ${p.title || p.id}`}
                      onClick={() => void handleVote(p, -1)}
                      className={`rounded p-0.5 ${p.myVote === -1 ? "text-rose-400" : "text-[#7E92A8] hover:text-[#F3F7FC]"}`}
                    >
                      <ArrowBigDown className="h-4 w-4" />
                    </button>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#223042] pt-2 text-[11px] text-[#7E92A8]">
                  <button
                    type="button"
                    onClick={() => void openThread(p)}
                    className="inline-flex items-center gap-1 hover:text-[#ECF1F7]"
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    {p.commentCount} {p.commentCount === 1 ? "reply" : "replies"}
                  </button>
                  <span className="font-mono">{shortId(p.cid, 12, 6)}</span>
                </div>
              </div>
            ))}
            {!loading && posts.length === 0 && (
              <div className="rounded-xl border border-dashed border-[#223042] p-8 text-center text-sm text-[#7E92A8]">
                No posts yet in this feed. Start the first discussion thread or community update.
              </div>
            )}
          </div>

          <div className="rounded-xl border border-[#223042] bg-[#111924] p-5">
            {selectedPost ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="text-[11px] text-[#DFC07A]">
                      {selectedPost.postType === "forum_thread" ? "Public Forum Thread" : "Community Post"} ·{" "}
                      {selectedPost.category}
                    </div>
                    <h2 className="mt-1 font-display text-lg font-bold text-[#F3F7FC]">
                      {selectedPost.title || `Post by ${selectedPost.authorAlias}`}
                    </h2>
                    <div className="mt-0.5 text-xs text-[#7E92A8]">
                      By {selectedPost.authorAlias} ({shortId(selectedPost.authorId, 8, 4)})
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {!selectedPost.isMine && (
                      <button
                        type="button"
                        onClick={() => void handleFollowToggle(selectedPost.authorId, selectedPost.isFollowingAuthor)}
                        className="rounded-lg border border-[#223042] px-2.5 py-1 text-xs text-[#ECF1F7] hover:border-[#DFC07A]/50"
                      >
                        {selectedPost.isFollowingAuthor ? "Following" : "Follow"}
                      </button>
                    )}
                    {selectedPost.isMine && (
                      <button
                        type="button"
                        aria-label="Delete post"
                        onClick={() => void handleDelete(selectedPost.id)}
                        className="rounded-lg border border-rose-500/30 p-1.5 text-rose-400 hover:bg-rose-500/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-2 font-mono text-[11px] text-[#4EC49F]">
                  CID: {selectedPost.cid}
                </div>

                <p className="whitespace-pre-wrap text-sm leading-relaxed text-[#ECF1F7]">{selectedPost.body}</p>

                <div className="border-t border-[#223042] pt-4 space-y-3">
                  <div className="text-xs font-semibold text-[#ECF1F7]">
                    Append-Only Replies ({comments.length})
                  </div>
                  <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                    {comments.map(c => (
                      <div key={c.id} className="rounded-lg border border-[#223042] bg-[#0D141D] p-3 text-xs">
                        <div className="flex items-center justify-between text-[11px] text-[#7E92A8]">
                          <span className="font-semibold text-[#ECF1F7]">{c.authorAlias}</span>
                          <span className="font-mono">{shortId(c.cid, 10, 4)}</span>
                        </div>
                        <p className="mt-1 whitespace-pre-wrap text-[#ECF1F7]">{c.body}</p>
                      </div>
                    ))}
                    {comments.length === 0 && (
                      <div className="text-xs text-[#7E92A8]">No replies yet. Add the first response below.</div>
                    )}
                  </div>
                  <form onSubmit={handleReply} className="flex gap-2">
                    <input
                      value={replyBody}
                      onChange={e => setReplyBody(e.target.value)}
                      placeholder="Write a reply…"
                      className="flex-1 rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-2 text-xs text-[#F3F7FC] outline-none focus:border-[#DFC07A]"
                    />
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#DFC07A] px-3 py-2 text-xs font-semibold text-[#0B1119]"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Reply
                    </button>
                  </form>
                </div>
              </div>
            ) : (
              <div className="flex h-full min-h-[240px] flex-col items-center justify-center text-center text-sm text-[#7E92A8]">
                <MessageSquare className="mb-2 h-6 w-6 opacity-50" />
                Select a post or forum thread to inspect its CID and threaded replies.
              </div>
            )}
          </div>
        </div>
      )}

      {showComposer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <form
            onSubmit={handlePublish}
            className="w-full max-w-xl space-y-4 rounded-2xl border border-[#2A3A4F] bg-[#111924] p-6"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-[#F3F7FC]">Publish to AWENET Community</h2>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setShowComposer(false)}
                className="rounded-lg p-1 text-[#7E92A8] hover:text-[#F3F7FC]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <select
                value={postType}
                onChange={e => setPostType(e.target.value as "post" | "forum_thread")}
                className="rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-2 text-xs text-[#F3F7FC]"
              >
                <option value="forum_thread">Public Forum Thread</option>
                <option value="post">Community Post</option>
              </select>
              <select
                value={formCategory}
                onChange={e => setFormCategory(e.target.value)}
                className="rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-2 text-xs text-[#F3F7FC]"
              >
                {CATEGORIES.filter(c => c !== "All").map(c => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <input
              value={title}
              onChange={e => setTitle(e.target.value)}
              placeholder={postType === "forum_thread" ? "Thread title (required)" : "Optional headline"}
              className="w-full rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-2 text-xs text-[#F3F7FC] outline-none focus:border-[#DFC07A]"
            />
            <textarea
              value={body}
              onChange={e => setBody(e.target.value)}
              rows={5}
              placeholder="Share research, engineering updates, governance proposals, or questions…"
              className="w-full rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-2 text-xs text-[#F3F7FC] outline-none focus:border-[#DFC07A]"
            />
            <input
              value={tagsText}
              onChange={e => setTagsText(e.target.value)}
              placeholder="Tags (comma-separated, e.g. routing, security)"
              className="w-full rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-2 text-xs text-[#F3F7FC] outline-none focus:border-[#DFC07A]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowComposer(false)}
                className="rounded-lg border border-[#223042] px-4 py-2 text-xs text-[#8FA2B7]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#DFC07A] px-4 py-2 text-xs font-semibold text-[#0B1119]"
              >
                Publish CID Post
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
