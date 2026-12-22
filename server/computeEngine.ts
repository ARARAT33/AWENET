import crypto from "node:crypto";
import { z } from "zod";

export const ComputeWorkloadSchema = z.enum([
  "sha256_pow_batch",
  "merkle_tree_build",
  "text_index_stats",
  "matrix_multiply"
]);

export type ComputeWorkload = z.infer<typeof ComputeWorkloadSchema>;

export const PowInputSchema = z.object({
  prefix: z.string().min(1).max(120),
  startNonce: z.number().int().min(0).max(10_000_000).default(0),
  count: z.number().int().min(1).max(25_000).default(1500),
  difficulty: z.number().int().min(1).max(3).default(2)
});

export const MerkleInputSchema = z.object({
  items: z.array(z.string().min(1).max(512)).min(1).max(256)
});

export const TextStatsInputSchema = z.object({
  text: z.string().min(1).max(50_000)
});

export const MatrixInputSchema = z.object({
  a: z
    .array(z.array(z.number().finite()).min(1).max(24))
    .min(1)
    .max(24),
  b: z
    .array(z.array(z.number().finite()).min(1).max(24))
    .min(1)
    .max(24)
});

function sha256(data: string): string {
  return crypto.createHash("sha256").update(data, "utf8").digest("hex");
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(v => stableJson(v)).join(",")}]`;
  }
  if (value && typeof value === "object") {
    const rec = value as Record<string, unknown>;
    const keys = Object.keys(rec).sort();
    return `{${keys.map(k => `${JSON.stringify(k)}:${stableJson(rec[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function validateComputeInput(workload: ComputeWorkload, rawInput: unknown): {
  ok: true;
  input: Record<string, unknown>;
  inputCid: string;
} | {
  ok: false;
  error: string;
} {
  if (workload === "sha256_pow_batch") {
    const p = PowInputSchema.safeParse(rawInput);
    if (!p.success) return { ok: false, error: "Invalid PoW batch input (prefix required, count 1-25000, difficulty 1-3)." };
    const canonical = stableJson(p.data);
    return { ok: true, input: p.data, inputCid: `cid:sha256:${sha256(canonical).slice(0, 32)}` };
  }
  if (workload === "merkle_tree_build") {
    const p = MerkleInputSchema.safeParse(rawInput);
    if (!p.success) return { ok: false, error: "Invalid Merkle input (1-256 non-empty string items required)." };
    const canonical = stableJson(p.data);
    return { ok: true, input: p.data, inputCid: `cid:sha256:${sha256(canonical).slice(0, 32)}` };
  }
  if (workload === "text_index_stats") {
    const p = TextStatsInputSchema.safeParse(rawInput);
    if (!p.success) return { ok: false, error: "Invalid text stats input (text 1-50000 chars required)." };
    const canonical = stableJson(p.data);
    return { ok: true, input: p.data, inputCid: `cid:sha256:${sha256(canonical).slice(0, 32)}` };
  }
  const p = MatrixInputSchema.safeParse(rawInput);
  if (!p.success) return { ok: false, error: "Invalid matrix input (max 24x24 finite numeric matrices)." };
  const colsA = p.data.a[0].length;
  if (!p.data.a.every(row => row.length === colsA)) {
    return { ok: false, error: "Matrix A must have uniform row lengths." };
  }
  const colsB = p.data.b[0].length;
  if (!p.data.b.every(row => row.length === colsB)) {
    return { ok: false, error: "Matrix B must have uniform row lengths." };
  }
  if (colsA !== p.data.b.length) {
    return { ok: false, error: `Matrix dimensions incompatible: A columns (${colsA}) must equal B rows (${p.data.b.length}).` };
  }
  const canonical = stableJson(p.data);
  return { ok: true, input: p.data, inputCid: `cid:sha256:${sha256(canonical).slice(0, 32)}` };
}

export function executeComputeWorkload(
  workload: ComputeWorkload,
  rawInput: unknown
): { result: Record<string, unknown>; resultHash: string; durationMs: number } {
  const checked = validateComputeInput(workload, rawInput);
  if (!checked.ok) {
    throw new Error(checked.error);
  }
  const t0 = performance.now();
  let result: Record<string, unknown>;

  if (workload === "sha256_pow_batch") {
    const inp = checked.input as z.infer<typeof PowInputSchema>;
    const target = "0".repeat(inp.difficulty);
    const hits: Array<{ nonce: number; hash: string }> = [];
    for (let i = 0; i < inp.count; i++) {
      const nonce = inp.startNonce + i;
      const digest = sha256(`${inp.prefix}:${nonce}`);
      if (digest.startsWith(target)) {
        hits.push({ nonce, hash: digest });
      }
    }
    const proofDigest = sha256(hits.map(h => `${h.nonce}:${h.hash}`).join("|") || "none");
    result = {
      prefix: inp.prefix,
      scanned: inp.count,
      difficulty: inp.difficulty,
      hitsFound: hits.length,
      sampleHits: hits.slice(0, 12),
      proofDigest
    };
  } else if (workload === "merkle_tree_build") {
    const inp = checked.input as z.infer<typeof MerkleInputSchema>;
    const leaves = inp.items.map(item => sha256(item));
    const levels: string[][] = [leaves];
    let current = leaves;
    while (current.length > 1) {
      const next: string[] = [];
      for (let i = 0; i < current.length; i += 2) {
        const left = current[i];
        const right = current[i + 1] ?? left;
        next.push(sha256(`${left}:${right}`));
      }
      levels.push(next);
      current = next;
    }
    result = {
      leafCount: leaves.length,
      depth: levels.length,
      merkleRoot: current[0],
      leavesPreview: leaves.slice(0, 8)
    };
  } else if (workload === "text_index_stats") {
    const inp = checked.input as z.infer<typeof TextStatsInputSchema>;
    const words = inp.text
      .toLowerCase()
      .split(/[^\p{L}\p{N}_-]+/u)
      .filter(Boolean);
    const freq = new Map<string, number>();
    for (const w of words) {
      freq.set(w, (freq.get(w) ?? 0) + 1);
    }
    const total = words.length || 1;
    let entropy = 0;
    for (const count of freq.values()) {
      const p = count / total;
      entropy -= p * Math.log2(p);
    }
    const topTerms = [...freq.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 15)
      .map(([term, count]) => ({ term, count }));
    result = {
      charCount: inp.text.length,
      wordCount: words.length,
      uniqueTerms: freq.size,
      shannonEntropy: Number(entropy.toFixed(4)),
      topTerms,
      textSha256: sha256(inp.text)
    };
  } else {
    const inp = checked.input as z.infer<typeof MatrixInputSchema>;
    const rows = inp.a.length;
    const inner = inp.b.length;
    const cols = inp.b[0].length;
    const product: number[][] = Array.from({ length: rows }, () => Array(cols).fill(0));
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < cols; j++) {
        let sum = 0;
        for (let k = 0; k < inner; k++) {
          sum += inp.a[i][k] * inp.b[k][j];
        }
        product[i][j] = Number(sum.toFixed(6));
      }
    }
    result = {
      dimensions: `${rows}x${cols}`,
      product,
      checksum: sha256(stableJson(product))
    };
  }

  const durationMs = Math.max(0, Math.round((performance.now() - t0) * 100) / 100);
  const resultHash = sha256(`${workload}|${checked.inputCid}|${stableJson(result)}`);
  return { result, resultHash, durationMs };
}

export function verifyComputeProof(
  workload: ComputeWorkload,
  rawInput: unknown,
  claimedResultHash: string
): { valid: boolean; expectedHash: string; result: Record<string, unknown> } {
  const { result, resultHash } = executeComputeWorkload(workload, rawInput);
  const a = Buffer.from(resultHash, "utf8");
  const b = Buffer.from(String(claimedResultHash || ""), "utf8");
  const valid = a.length === b.length && crypto.timingSafeEqual(a, b);
  return { valid, expectedHash: resultHash, result };
}
