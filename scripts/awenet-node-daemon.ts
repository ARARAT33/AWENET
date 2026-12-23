#!/usr/bin/env tsx
/**
 * AWENET Versia net — Headless Node Daemon (Desktop / VPS Power Worker)
 *
 * Connects to any AWENET hub, registers your machine as a node, configures your
 * sharing split (0-100% — private 0%, hybrid 1-99%, public 100%), and runs a
 * live heartbeat loop. Sign with AWE-ID always remains active regardless of split.
 *
 * Usage:
 *   AWENET_TOKEN=<token> npx tsx scripts/awenet-node-daemon.ts --url https://your-hub --name my-node --share 50 --region eu-west
 */
import os from "node:os";

function parseArgs(argv: string[]) {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--") && argv[i + 1] && !argv[i + 1].startsWith("--")) {
      out[argv[i].slice(2)] = argv[i + 1];
      i++;
    }
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const hubUrl = (args.url || process.env.AWENET_URL || "http://127.0.0.1:3000").replace(/\/+$/, "");
  const token = args.token || process.env.AWENET_TOKEN || "";
  const name = args.name || `${os.hostname()}-daemon`;
  const region = args.region || "Unspecified";
  const sharePercent = Math.max(0, Math.min(100, Number(args.share ?? 100)));
  const accessMode = sharePercent === 0 ? "private" : sharePercent === 100 ? "public" : "hybrid";
  const intervalMs = Math.max(5000, Number(args.intervalMs ?? 30_000));
  const once = process.argv.includes("--once");

  const cpuCores = Math.max(1, os.cpus().length);
  const ramGb = Math.max(1, Math.round(os.totalmem() / (1024 ** 3)));

  console.log(`[AWENET Daemon] Starting "${name}" -> ${hubUrl}`);
  console.log(`[AWENET Daemon] Hardware: ${cpuCores} CPU, ${ramGb} GB RAM | Split: ${sharePercent}% (${accessMode}) | Sign with AWE-ID: ALWAYS ON`);

  const healthRes = await fetch(`${hubUrl}/api/health`);
  if (!healthRes.ok) {
    throw new Error(`Hub health check failed: HTTP ${healthRes.status}`);
  }
  const health = (await healthRes.json()) as { status: string; version: string; schemaVersion: number };
  console.log(`[AWENET Daemon] Connected to AWENET v${health.version} (schema v${health.schemaVersion})`);

  if (!token) {
    console.log("[AWENET Daemon] No AWENET_TOKEN provided — running in read-only monitor mode. Pass --token or AWENET_TOKEN to register this node.");
    if (once) return;
    setInterval(async () => {
      try {
        const r = await fetch(`${hubUrl}/api/health`);
        console.log(`[AWENET Daemon] Heartbeat probe: HTTP ${r.status} @ ${new Date().toISOString()}`);
      } catch (err) {
        console.error("[AWENET Daemon] Probe error:", err instanceof Error ? err.message : err);
      }
    }, intervalMs);
    return;
  }

  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json"
  };

  const regRes = await fetch(`${hubUrl}/api/nodes/register`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      clusterName: name,
      regionBucket: region,
      protocol: "WebSocket",
      cpuCores,
      gpuPercent: 0,
      ramGb,
      storageGb: 100,
      bandwidthMbps: 500
    })
  });
  const regData = (await regRes.json()) as { nodeId?: string; node?: { nodeId?: string }; error?: string };
  if (!regRes.ok) {
    throw new Error(`Node registration failed (${regRes.status}): ${regData.error || JSON.stringify(regData)}`);
  }
  const nodeId = regData.nodeId || regData.node?.nodeId || "";
  if (nodeId) {
    await fetch(`${hubUrl}/api/nodes/${encodeURIComponent(nodeId)}/sharing`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ networkSharePercent: sharePercent, accessMode })
    });
    console.log(`[AWENET Daemon] Registered node ${nodeId} with ${sharePercent}% share (${accessMode})`);
  }

  if (once) return;
  setInterval(async () => {
    try {
      const r = await fetch(`${hubUrl}/api/nodes/${encodeURIComponent(nodeId)}/entitlements`, { headers });
      console.log(`[AWENET Daemon] Node ${nodeId} alive: HTTP ${r.status} @ ${new Date().toISOString()}`);
    } catch (err) {
      console.error("[AWENET Daemon] Heartbeat error:", err instanceof Error ? err.message : err);
    }
  }, intervalMs);
}

main().catch(err => {
  console.error("[AWENET Daemon] Fatal:", err instanceof Error ? err.message : err);
  process.exit(1);
});
