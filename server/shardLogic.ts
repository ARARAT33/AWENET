import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const DEFAULT_CHUNK_SIZE = 64 * 1024; // 64 KB chunks

export interface StorageServerNode {
  serverId: string;
  label: string;
  region: string;
  role: string;
  kind: "pool" | "node";
}

export const BUILTIN_STORAGE_SERVERS: StorageServerNode[] = [
  {
    serverId: "srv-eu-core",
    label: "Frankfurt Core Pool",
    region: "EU-Central",
    role: "Primary Vault",
    kind: "pool"
  },
  {
    serverId: "srv-am-yerevan",
    label: "Yerevan Edge Vault",
    region: "Caucasus-AM",
    role: "Regional Mirror",
    kind: "pool"
  },
  {
    serverId: "srv-na-relay",
    label: "Virginia Mesh Relay",
    region: "US-East",
    role: "Failover Pool",
    kind: "pool"
  },
  {
    serverId: "srv-sg-archive",
    label: "Singapore Archive Pool",
    region: "AP-South",
    role: "Cold Parity",
    kind: "pool"
  }
];

export interface FileChunkSpec {
  chunkIndex: number;
  chunkHash: string;
  sizeBytes: number;
  data: Buffer;
}

export interface ServerPlacementSpec {
  serverId: string;
  serverLabel: string;
  region: string;
  role: string;
  chunkIndices: number[];
  totalBytes: number;
}

export interface PerServerVerification {
  serverId: string;
  serverLabel: string;
  region: string;
  status: "healthy" | "degraded" | "missing";
  verifiedChunks: number;
  expectedChunks: number;
  bytesOnDisk: number;
}

export function sha256HexBuf(buf: Buffer): string {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

export function computeCid(buf: Buffer): string {
  return `cid:sha256:${sha256HexBuf(buf).slice(0, 32)}`;
}

export function splitBufferIntoChunks(
  buffer: Buffer,
  chunkSize = DEFAULT_CHUNK_SIZE
): FileChunkSpec[] {
  const safeSize = Math.max(1024, chunkSize);
  const totalChunks = Math.max(1, Math.ceil(buffer.length / safeSize));
  const chunks: FileChunkSpec[] = [];
  for (let i = 0; i < totalChunks; i++) {
    const start = i * safeSize;
    const end = Math.min(buffer.length, start + safeSize);
    const data = buffer.subarray(start, end);
    chunks.push({
      chunkIndex: i,
      chunkHash: sha256HexBuf(data),
      sizeBytes: data.length,
      data
    });
  }
  return chunks;
}

export function sanitizeSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]/g, "_");
}

export function resolveServerShardDir(
  uploadsDir: string,
  serverId: string,
  fileId: string
): string {
  const serversRoot = path.resolve(uploadsDir, "servers");
  const safeServer = sanitizeSegment(serverId);
  const safeFile = sanitizeSegment(fileId);
  if (!safeServer || !safeFile) {
    throw new Error("Invalid shard path segment");
  }
  const target = path.resolve(serversRoot, safeServer, safeFile);
  if (!target.startsWith(serversRoot + path.sep)) {
    throw new Error("Path traversal rejected for server shard directory");
  }
  return target;
}

export function selectReplicaServers(
  servers: StorageServerNode[],
  replicationFactor: number,
  chunkIndex = 0
): StorageServerNode[] {
  if (servers.length === 0) return [];
  const count = Math.min(servers.length, Math.max(1, Math.floor(replicationFactor)));
  const offset = chunkIndex % servers.length;
  const chosen: StorageServerNode[] = [];
  for (let i = 0; i < count; i++) {
    chosen.push(servers[(offset + i) % servers.length]);
  }
  return chosen;
}

export function writeFileShardsAcrossServers(params: {
  uploadsDir: string;
  fileId: string;
  buffer: Buffer;
  servers?: StorageServerNode[];
  replicationFactor?: number;
  chunkSize?: number;
}): {
  cid: string;
  chunks: Array<{ chunkIndex: number; chunkHash: string; sizeBytes: number }>;
  placements: ServerPlacementSpec[];
} {
  const servers = params.servers?.length ? params.servers : BUILTIN_STORAGE_SERVERS;
  const factor = Math.min(servers.length, Math.max(2, params.replicationFactor ?? 3));
  const chunks = splitBufferIntoChunks(params.buffer, params.chunkSize);
  const cid = computeCid(params.buffer);

  const placementMap = new Map<string, ServerPlacementSpec>();

  for (const chunk of chunks) {
    const targets = selectReplicaServers(servers, factor, chunk.chunkIndex);
    for (const srv of targets) {
      const dir = resolveServerShardDir(params.uploadsDir, srv.serverId, params.fileId);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const shardFile = path.join(dir, `chunk-${chunk.chunkIndex}.bin`);
      fs.writeFileSync(shardFile, chunk.data, { mode: 0o600 });

      const existing = placementMap.get(srv.serverId);
      if (existing) {
        existing.chunkIndices.push(chunk.chunkIndex);
        existing.totalBytes += chunk.sizeBytes;
      } else {
        placementMap.set(srv.serverId, {
          serverId: srv.serverId,
          serverLabel: srv.label,
          region: srv.region,
          role: srv.role,
          chunkIndices: [chunk.chunkIndex],
          totalBytes: chunk.sizeBytes
        });
      }
    }
  }

  return {
    cid,
    chunks: chunks.map(c => ({
      chunkIndex: c.chunkIndex,
      chunkHash: c.chunkHash,
      sizeBytes: c.sizeBytes
    })),
    placements: Array.from(placementMap.values())
  };
}

export function verifyFileShardsOnDisk(params: {
  uploadsDir: string;
  fileId: string;
  chunks: Array<{ chunkIndex: number; chunkHash: string; sizeBytes: number }>;
  placements: Array<{
    serverId: string;
    serverLabel: string;
    region: string;
    chunkIndices: number[];
  }>;
}): {
  allChunksRecoverable: boolean;
  fullyReplicated: boolean;
  healthyServers: number;
  totalServers: number;
  perServer: PerServerVerification[];
} {
  const chunkHashMap = new Map(params.chunks.map(c => [c.chunkIndex, c.chunkHash]));
  const healthyChunks = new Set<number>();
  const perServer: PerServerVerification[] = [];

  for (const p of params.placements) {
    const dir = resolveServerShardDir(params.uploadsDir, p.serverId, params.fileId);
    let verifiedChunks = 0;
    let bytesOnDisk = 0;

    for (const idx of p.chunkIndices) {
      const shardPath = path.join(dir, `chunk-${idx}.bin`);
      if (!fs.existsSync(shardPath)) continue;
      const data = fs.readFileSync(shardPath);
      const expectedHash = chunkHashMap.get(idx);
      if (expectedHash && sha256HexBuf(data) === expectedHash) {
        verifiedChunks += 1;
        bytesOnDisk += data.length;
        healthyChunks.add(idx);
      }
    }

    const expectedChunks = p.chunkIndices.length;
    const status: PerServerVerification["status"] =
      verifiedChunks === 0
        ? "missing"
        : verifiedChunks === expectedChunks
          ? "healthy"
          : "degraded";

    perServer.push({
      serverId: p.serverId,
      serverLabel: p.serverLabel,
      region: p.region,
      status,
      verifiedChunks,
      expectedChunks,
      bytesOnDisk
    });
  }

  const healthyServers = perServer.filter(s => s.status === "healthy").length;
  const allChunksRecoverable = params.chunks.every(c => healthyChunks.has(c.chunkIndex));
  const fullyReplicated = perServer.length > 0 && healthyServers === perServer.length;

  return {
    allChunksRecoverable,
    fullyReplicated,
    healthyServers,
    totalServers: perServer.length,
    perServer
  };
}

export function reconstructBufferFromServerShards(params: {
  uploadsDir: string;
  fileId: string;
  chunks: Array<{ chunkIndex: number; chunkHash: string; sizeBytes: number }>;
  serverIds: string[];
}): { buffer: Buffer; serversUsed: string[] } | null {
  const ordered = [...params.chunks].sort((a, b) => a.chunkIndex - b.chunkIndex);
  const buffers: Buffer[] = [];
  const serversUsed = new Set<string>();

  for (const chunk of ordered) {
    let found: Buffer | null = null;
    for (const serverId of params.serverIds) {
      const dir = resolveServerShardDir(params.uploadsDir, serverId, params.fileId);
      const shardPath = path.join(dir, `chunk-${chunk.chunkIndex}.bin`);
      if (!fs.existsSync(shardPath)) continue;
      const candidate = fs.readFileSync(shardPath);
      if (sha256HexBuf(candidate) === chunk.chunkHash) {
        found = candidate;
        serversUsed.add(serverId);
        break;
      }
    }
    if (!found) return null;
    buffers.push(found);
  }

  return {
    buffer: Buffer.concat(buffers),
    serversUsed: Array.from(serversUsed)
  };
}

export function removeServerReplicaForFile(params: {
  uploadsDir: string;
  fileId: string;
  serverId: string;
}): boolean {
  const dir = resolveServerShardDir(params.uploadsDir, params.serverId, params.fileId);
  if (!fs.existsSync(dir)) return false;
  fs.rmSync(dir, { recursive: true, force: true });
  return true;
}

export function removeAllServerShardsForFile(uploadsDir: string, fileId: string): void {
  const serversRoot = path.resolve(uploadsDir, "servers");
  if (!fs.existsSync(serversRoot)) return;
  const entries = fs.readdirSync(serversRoot, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dir = resolveServerShardDir(uploadsDir, entry.name, fileId);
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
}

export function getServerStorageInventory(uploadsDir: string, servers: StorageServerNode[]) {
  const serversRoot = path.resolve(uploadsDir, "servers");
  return servers.map(srv => {
    const srvDir = path.resolve(serversRoot, sanitizeSegment(srv.serverId));
    let fileFolders = 0;
    let totalShards = 0;
    let totalBytes = 0;
    if (srvDir.startsWith(serversRoot + path.sep) && fs.existsSync(srvDir)) {
      const files = fs.readdirSync(srvDir, { withFileTypes: true });
      for (const f of files) {
        if (!f.isDirectory()) continue;
        fileFolders += 1;
        const fDir = path.join(srvDir, f.name);
        const shards = fs.readdirSync(fDir, { withFileTypes: true });
        for (const sh of shards) {
          if (!sh.isFile()) continue;
          totalShards += 1;
          totalBytes += fs.statSync(path.join(fDir, sh.name)).size;
        }
      }
    }
    return {
      ...srv,
      status: "online" as const,
      storedFiles: fileFolders,
      totalShards,
      totalBytes
    };
  });
}
