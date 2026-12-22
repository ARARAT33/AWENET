/**
 * AWENET Universal Client SDK (TypeScript / JavaScript — Node.js 20+)
 * Zero external dependencies. Connects any independent app to the real AWENET Protocol v1.0 Gateway.
 */
import crypto from "node:crypto";

export interface AwenetKeypair {
  algorithm: "Ed25519";
  aweId: string;
  fingerprint: string;
  publicKeyJwk: JsonWebKey;
  privateKeyObject: crypto.KeyObject;
}

export function sortJwkKeys(jwk: Record<string, unknown>): Record<string, unknown> {
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(jwk).sort()) sorted[key] = jwk[key];
  return sorted;
}

export function sha256Hex(data: string | Buffer): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

export function deriveAweId(publicKeyJwk: JsonWebKey): { aweId: string; fingerprint: string } {
  const canonical = JSON.stringify(sortJwkKeys(publicKeyJwk as Record<string, unknown>));
  const digest = sha256Hex(canonical);
  return {
    aweId: `awe_${digest.slice(0, 24)}`,
    fingerprint: digest.slice(0, 16).match(/.{1,4}/g)?.join(":") ?? digest.slice(0, 16)
  };
}

export function generateEd25519Identity(): AwenetKeypair {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const publicKeyJwk = publicKey.export({ format: "jwk" }) as JsonWebKey;
  const { aweId, fingerprint } = deriveAweId(publicKeyJwk);
  return { algorithm: "Ed25519", aweId, fingerprint, publicKeyJwk, privateKeyObject: privateKey };
}

export function signTranscript(transcript: string, privateKey: crypto.KeyObject): string {
  return crypto.sign(null, Buffer.from(transcript, "utf8"), privateKey).toString("base64");
}

export class AwenetClient {
  private baseUrl: string;
  private token: string | null = null;

  constructor(baseUrl: string, token?: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.token = token ?? null;
  }

  setToken(token: string | null) {
    this.token = token;
  }

  private async request<T = Record<string, unknown>>(
    method: string,
    route: string,
    body?: unknown
  ): Promise<{ status: number; ok: boolean; data: T }> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    const res = await fetch(`${this.baseUrl}${route}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const data = (await res.json().catch(() => ({}))) as T;
    return { status: res.status, ok: res.ok, data };
  }

  // Open Protocol v1.0 Gateway
  getManifest() {
    return this.request("GET", "/api/protocol/v1/manifest");
  }

  getFeatureRegistry(status?: string) {
    const qs = status ? `?status=${encodeURIComponent(status)}` : "";
    return this.request("GET", `/api/protocol/v1/features${qs}`);
  }

  getTestVectors() {
    return this.request("GET", "/api/protocol/v1/test-vectors");
  }

  negotiate(params: {
    clientName: string;
    clientLanguage: string;
    versions?: string[];
    algorithms?: string[];
    capabilities?: string[];
  }) {
    return this.request("POST", "/api/protocol/v1/negotiate", {
      clientName: params.clientName,
      clientLanguage: params.clientLanguage,
      versions: params.versions ?? ["1.0.0"],
      algorithms: params.algorithms ?? ["Ed25519"],
      capabilities: params.capabilities ?? ["identity", "search", "knowledge", "sites", "storage", "messaging", "wallet"]
    });
  }

  async verifySignedPacket(
    identity: AwenetKeypair,
    type: string,
    payload: unknown,
    overrides?: { nonce?: string; timestampMs?: number; version?: string; signature?: string }
  ) {
    const version = overrides?.version ?? "1.0.0";
    const timestampMs = overrides?.timestampMs ?? Date.now();
    const nonce = overrides?.nonce ?? crypto.randomBytes(12).toString("hex");
    const payloadSha256 = sha256Hex(JSON.stringify(payload ?? null));
    const transcript = `AWENET/PKT/V1|${version}|${type}|${identity.aweId}|${timestampMs}|${nonce}|${payloadSha256}`;
    const signature = overrides?.signature ?? signTranscript(transcript, identity.privateKeyObject);
    return this.request("POST", "/api/protocol/v1/packet/verify", {
      version,
      type,
      senderAweId: identity.aweId,
      algorithm: identity.algorithm,
      publicKeyJwk: identity.publicKeyJwk,
      timestampMs,
      nonce,
      payload,
      signature
    });
  }

  // Identity & Auth
  async registerIdentity(identity: AwenetKeypair, alias: string, bio = "") {
    const ch = await this.request<{ nonce: string; transcript: string }>("POST", "/api/auth/challenge", {
      aweId: identity.aweId,
      purpose: "register"
    });
    if (!ch.ok) return ch;
    const signature = signTranscript(ch.data.transcript, identity.privateKeyObject);
    const reg = await this.request<{ token: string; identity: Record<string, unknown> }>("POST", "/api/auth/register", {
      algorithm: identity.algorithm,
      publicKeyJwk: identity.publicKeyJwk,
      alias,
      bio,
      deviceLabel: "AWENET JS SDK Client",
      devicePlatform: "Node.js",
      nonce: ch.data.nonce,
      signature
    });
    if (reg.ok && reg.data.token) this.token = reg.data.token;
    return reg;
  }

  async loginIdentity(identity: AwenetKeypair) {
    const ch = await this.request<{ nonce: string; transcript: string }>("POST", "/api/auth/challenge", {
      aweId: identity.aweId,
      purpose: "login"
    });
    if (!ch.ok) return ch;
    const signature = signTranscript(ch.data.transcript, identity.privateKeyObject);
    const res = await this.request<{ token: string; identity: Record<string, unknown> }>("POST", "/api/auth/login", {
      aweId: identity.aweId,
      nonce: ch.data.nonce,
      signature
    });
    if (res.ok && res.data.token) this.token = res.data.token;
    return res;
  }

  // Search & Decentralized Knowledge Network
  search(query: string, scope: "all" | "sites" | "knowledge" | "apps" | "files" | "nodes" | "tasks" | "social" | "compute" = "all") {
    return this.request("GET", `/api/search?q=${encodeURIComponent(query)}&scope=${encodeURIComponent(scope)}`);
  }

  publishKnowledge(entry: {
    title: string;
    summary?: string;
    body: string;
    category?: "Encyclopedia" | "Science" | "Education" | "Dataset" | "Archive" | "Media" | "Protocol";
    license?: string;
    tags?: string[];
  }) {
    return this.request("POST", "/api/knowledge", entry);
  }

  verifyKnowledge(entryId: string) {
    return this.request("GET", `/api/knowledge/${encodeURIComponent(entryId)}/verify`);
  }

  // Sites, Nodes, Files, Wallet & Security
  listSites() {
    return this.request("GET", "/api/sites");
  }

  recordSiteVisit(domain: string) {
    return this.request("POST", `/api/sites/${encodeURIComponent(domain)}/visit`);
  }

  getSiteAnalytics(domain: string) {
    return this.request("GET", `/api/sites/${encodeURIComponent(domain)}/analytics`);
  }

  verifySiteOwnership(domain: string) {
    return this.request("GET", `/api/sites/${encodeURIComponent(domain)}/verify-ownership`);
  }

  getWallet() {
    return this.request("GET", "/api/wallet");
  }

  listNodes() {
    return this.request("GET", "/api/nodes");
  }

  getThreatModel() {
    return this.request("GET", "/api/security/threat-model");
  }

  reportReputation(targetType: "node" | "identity" | "site", targetId: string, signal: "positive" | "spam" | "malicious" | "downtime", reason = "") {
    return this.request("POST", "/api/security/reputation/report", { targetType, targetId, signal, reason });
  }

  // Social Graph & Public Forums
  listSocialPosts(feed: "all" | "posts" | "forums" | "following" = "all", category = "") {
    const qs = new URLSearchParams({ feed });
    if (category) qs.set("category", category);
    return this.request("GET", `/api/social/posts?${qs.toString()}`);
  }

  createSocialPost(post: {
    postType?: "post" | "forum_thread";
    title?: string;
    body: string;
    category?: "General" | "Engineering" | "Governance" | "Knowledge" | "Showcase" | "Marketplace";
    tags?: string[];
  }) {
    return this.request("POST", "/api/social/posts", post);
  }

  commentOnPost(postId: string, body: string, parentCommentId?: string) {
    return this.request("POST", `/api/social/posts/${encodeURIComponent(postId)}/comments`, { body, parentCommentId });
  }

  followIdentity(aweId: string) {
    return this.request("POST", `/api/social/follow/${encodeURIComponent(aweId)}`);
  }

  // Verifiable Distributed Compute Jobs
  listComputeJobs(status = "") {
    const qs = status ? `?status=${encodeURIComponent(status)}` : "";
    return this.request("GET", `/api/compute/jobs${qs}`);
  }

  submitComputeJob(job: {
    title: string;
    workload: "sha256_pow_batch" | "merkle_tree_build" | "text_index_stats" | "matrix_multiply";
    input: unknown;
    rewardOnecoin?: number;
  }) {
    return this.request("POST", "/api/compute/jobs", job);
  }

  executeComputeJob(jobId: string, nodeId?: string, claimedResultHash?: string) {
    return this.request("POST", `/api/compute/jobs/${encodeURIComponent(jobId)}/execute`, { nodeId, claimedResultHash });
  }

  verifyComputeJob(jobId: string) {
    return this.request("POST", `/api/compute/jobs/${encodeURIComponent(jobId)}/verify`);
  }

  // Decentralized DNS & Site Versioning
  resolveDomain(domain: string) {
    return this.request("GET", `/api/dns/resolve/${encodeURIComponent(domain)}`);
  }

  snapshotSite(domain: string, note = "SDK snapshot") {
    return this.request("POST", `/api/sites/${encodeURIComponent(domain)}/versions`, { note });
  }

  listSiteVersions(domain: string) {
    return this.request("GET", `/api/sites/${encodeURIComponent(domain)}/versions`);
  }

  rollbackSite(domain: string, version: number) {
    return this.request("POST", `/api/sites/${encodeURIComponent(domain)}/versions/${version}/rollback`);
  }
}
