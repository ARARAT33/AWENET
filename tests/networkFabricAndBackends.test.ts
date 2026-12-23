import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createAwenetServer } from "../server.ts";
import { computeAweIdFromJwk } from "../server/crypto.ts";
import { computeNodeEntitlements } from "../server/networkEngine.ts";

async function startTempServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "awenet-fabric-"));
  const dbPath = path.join(dir, "awenet.sqlite3");
  const instance = createAwenetServer({ dbPath });
  await new Promise<void>(resolve => instance.httpServer.listen(0, "127.0.0.1", () => resolve()));
  const addr = instance.httpServer.address();
  if (!addr || typeof addr === "string") throw new Error("Failed to bind port");
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    dir,
    baseUrl,
    instance,
    cleanup: async () => {
      await instance.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
}

async function registerUser(baseUrl: string, alias: string) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const publicKeyJwk = publicKey.export({ format: "jwk" }) as JsonWebKey;
  const { aweId } = computeAweIdFromJwk(publicKeyJwk);
  const chalRes = await fetch(`${baseUrl}/api/auth/challenge`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ aweId, purpose: "register" })
  });
  assert.equal(chalRes.status, 200);
  const chal = (await chalRes.json()) as { nonce: string; transcript: string };
  const signature = crypto.sign(null, Buffer.from(chal.transcript, "utf8"), privateKey).toString("base64");
  const regRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      algorithm: "Ed25519",
      publicKeyJwk,
      alias,
      deviceLabel: "Fabric Test",
      devicePlatform: "Node",
      nonce: chal.nonce,
      signature
    })
  });
  assert.equal(regRes.status, 201);
  const data = (await regRes.json()) as { token: string; identity: { aweId: string; role: string } };
  return {
    aweId,
    role: data.identity.role,
    token: data.token,
    headers: { Authorization: `Bearer ${data.token}`, "Content-Type": "application/json" }
  };
}

function insertNode(
  instance: ReturnType<typeof createAwenetServer>,
  ownerId: string,
  nodeId: string,
  clusterName: string,
  cpuCores: number,
  sharePercent = 100,
  accessMode = "public"
) {
  const now = Date.now();
  instance.store.db
    .prepare(
      `INSERT INTO nodes(node_id, owner_id, cluster_name, protocol, cpu_cores, gpu_percent, ram_gb, storage_gb, bandwidth_mbps, region_bucket, status, reputation_score, tier, network_share_percent, access_mode, last_heartbeat_at, created_at)
       VALUES(?, ?, ?, 'WebSocket', ?, 50, 16, 250, 500, 'eu-west', 'online', 95, 'standard', ?, ?, ?, ?)`
    )
    .run(nodeId, ownerId, clusterName, cpuCores, sharePercent, accessMode, now, now);
}

test("computeNodeEntitlements enforces 100/50/0% rules and ALWAYS keeps signWithAweId true", () => {
  const pub = computeNodeEntitlements(100, "public");
  assert.equal(pub.accessMode, "public");
  assert.equal(pub.networkAccessAllowed, true);
  assert.equal(pub.selfHostedOnly, false);
  assert.equal(pub.autoDns, true);
  assert.equal(pub.autoDnsTier, "full");
  assert.equal(pub.edgeCachePercent, 100);
  assert.equal(pub.securityShieldPercent, 100);
  assert.equal(pub.replicationPercent, 100);
  assert.equal(pub.signWithAweId, true);

  const hyb = computeNodeEntitlements(50, "hybrid");
  assert.equal(hyb.accessMode, "hybrid");
  assert.equal(hyb.networkSharePercent, 50);
  assert.equal(hyb.privateReservePercent, 50);
  assert.equal(hyb.networkAccessAllowed, true);
  assert.equal(hyb.autoDns, true);
  assert.equal(hyb.autoDnsTier, "proportional");
  assert.equal(hyb.edgeCachePercent, 50);
  assert.equal(hyb.securityShieldPercent, 50);
  assert.equal(hyb.replicationPercent, 50);
  assert.equal(hyb.signWithAweId, true);

  const priv = computeNodeEntitlements(0, "private");
  assert.equal(priv.accessMode, "private");
  assert.equal(priv.networkSharePercent, 0);
  assert.equal(priv.privateReservePercent, 100);
  assert.equal(priv.networkAccessAllowed, false);
  assert.equal(priv.selfHostedOnly, true);
  assert.equal(priv.autoDns, false);
  assert.equal(priv.autoDnsTier, "disabled");
  assert.equal(priv.edgeCachePercent, 0);
  assert.equal(priv.securityShieldPercent, 0);
  assert.equal(priv.replicationPercent, 0);
  assert.equal(priv.signWithAweId, true);

  const forcedPriv = computeNodeEntitlements(80, "private");
  assert.equal(forcedPriv.networkSharePercent, 0);
  assert.equal(forcedPriv.accessMode, "private");
  assert.equal(forcedPriv.signWithAweId, true);
});

test("Hierarchical node groups, sharing split, site bindings, backend services, KV, admin fabric & CLI parity", async () => {
  const srv = await startTempServer();
  try {
    const owner = await registerUser(srv.baseUrl, "FabricOwner");
    const other = await registerUser(srv.baseUrl, "FabricOther");
    // Promote owner to founder in temp DB to verify admin network fabric endpoints
    srv.instance.store.db.prepare("UPDATE identities SET role = 'founder' WHERE awe_id = ?").run(owner.aweId);

    // Seed 3 nodes
    insertNode(srv.instance, owner.aweId, "node_pub_1", "Public Core", 8, 100, "public");
    insertNode(srv.instance, owner.aweId, "node_hyb_1", "Hybrid Split", 12, 50, "hybrid");
    insertNode(srv.instance, owner.aweId, "node_priv_1", "Private Vault", 16, 0, "private");

    // Non-owner cannot change node sharing
    const forbidShare = await fetch(`${srv.baseUrl}/api/nodes/node_pub_1/sharing`, {
      method: "PATCH",
      headers: other.headers,
      body: JSON.stringify({ networkSharePercent: 25 })
    });
    assert.equal(forbidShare.status, 403);

    // Owner updates hybrid node to 40% share
    const updShare = await fetch(`${srv.baseUrl}/api/nodes/node_hyb_1/sharing`, {
      method: "PATCH",
      headers: owner.headers,
      body: JSON.stringify({ networkSharePercent: 40, accessMode: "hybrid" })
    });
    assert.equal(updShare.status, 200);
    const updShareJson = (await updShare.json()) as {
      entitlements: { networkSharePercent: number; edgeCachePercent: number; signWithAweId: boolean };
    };
    assert.equal(updShareJson.entitlements.networkSharePercent, 40);
    assert.equal(updShareJson.entitlements.edgeCachePercent, 40);
    assert.equal(updShareJson.entitlements.signWithAweId, true);

    // Build nested groups: super -> child -> leaf
    const gSuperRes = await fetch(`${srv.baseUrl}/api/nodes/groups`, {
      method: "POST",
      headers: owner.headers,
      body: JSON.stringify({ name: "Global Super Cluster", nodeIds: ["node_pub_1"] })
    });
    assert.equal(gSuperRes.status, 201);
    const gSuper = (await gSuperRes.json()) as { id: string };

    const gChildRes = await fetch(`${srv.baseUrl}/api/nodes/groups`, {
      method: "POST",
      headers: owner.headers,
      body: JSON.stringify({ name: "EU Region", parentGroupId: gSuper.id, nodeIds: ["node_hyb_1"] })
    });
    assert.equal(gChildRes.status, 201);
    const gChild = (await gChildRes.json()) as { id: string };

    const gLeafRes = await fetch(`${srv.baseUrl}/api/nodes/groups`, {
      method: "POST",
      headers: owner.headers,
      body: JSON.stringify({ name: "Private Rack", parentGroupId: gChild.id, nodeIds: ["node_priv_1"] })
    });
    assert.equal(gLeafRes.status, 201);
    const gLeaf = (await gLeafRes.json()) as { id: string };

    // Verify recursive aggregation on super group (8 + 12 + 16 = 36 CPU, 3 nodes, 3 groups)
    const groupsListRes = await fetch(`${srv.baseUrl}/api/nodes/groups`, { headers: owner.headers });
    assert.equal(groupsListRes.status, 200);
    const groupsList = (await groupsListRes.json()) as {
      groups: Array<{ id: string; depth: number; totalNodes: number; totalCpu: number; recursiveGroupCount: number }>;
    };
    const superRow = groupsList.groups.find(g => g.id === gSuper.id)!;
    const leafRow = groupsList.groups.find(g => g.id === gLeaf.id)!;
    assert.equal(superRow.totalNodes, 3);
    assert.equal(superRow.totalCpu, 36);
    assert.equal(superRow.recursiveGroupCount, 3);
    assert.equal(leafRow.depth, 2);

    // Cycle protection: super cannot be nested inside leaf
    const cycleRes = await fetch(`${srv.baseUrl}/api/nodes/groups/${gSuper.id}`, {
      method: "PATCH",
      headers: owner.headers,
      body: JSON.stringify({ parentGroupId: gLeaf.id })
    });
    assert.equal(cycleRes.status, 409);
    const cycleJson = (await cycleRes.json()) as { error: string };
    assert.equal(cycleJson.error, "group_cycle_detected");

    // Seed a site owned by owner
    const now = Date.now();
    srv.instance.store.db
      .prepare(
        `INSERT INTO sites(domain, owner_id, title, description, category, html, cid, created_at, updated_at)
         VALUES(?, ?, ?, ?, 'General', '<h1>hi</h1>', 'cid_test_mypriv', ?, ?)`
      )
      .run("mypriv.awe", owner.aweId, "My Private Site", "test", now, now);

    // Bind site to private (0%) node -> network blocked, autoDns false, signWithAweId true
    const bindPrivRes = await fetch(`${srv.baseUrl}/api/sites/mypriv.awe/binding`, {
      method: "PUT",
      headers: owner.headers,
      body: JSON.stringify({ targetType: "node", targetId: "node_priv_1" })
    });
    assert.equal(bindPrivRes.status, 200);
    const bindPriv = (await bindPrivRes.json()) as {
      binding: { entitlements: { accessMode: string; autoDns: boolean; networkAccessAllowed: boolean; signWithAweId: boolean } };
    };
    assert.equal(bindPriv.binding.entitlements.accessMode, "private");
    assert.equal(bindPriv.binding.entitlements.autoDns, false);
    assert.equal(bindPriv.binding.entitlements.networkAccessAllowed, false);
    assert.equal(bindPriv.binding.entitlements.signWithAweId, true);

    // Re-bind site to hybrid (40%) node
    const bindHybRes = await fetch(`${srv.baseUrl}/api/sites/mypriv.awe/binding`, {
      method: "PUT",
      headers: owner.headers,
      body: JSON.stringify({ targetType: "node", targetId: "node_hyb_1" })
    });
    assert.equal(bindHybRes.status, 200);
    const bindHyb = (await bindHybRes.json()) as {
      binding: { entitlements: { accessMode: string; edgeCachePercent: number; signWithAweId: boolean } };
    };
    assert.equal(bindHyb.binding.entitlements.accessMode, "hybrid");
    assert.equal(bindHyb.binding.entitlements.edgeCachePercent, 40);
    assert.equal(bindHyb.binding.entitlements.signWithAweId, true);

    // Re-bind site to super group
    const bindGrpRes = await fetch(`${srv.baseUrl}/api/sites/mypriv.awe/binding`, {
      method: "PUT",
      headers: owner.headers,
      body: JSON.stringify({ targetType: "group", targetId: gSuper.id })
    });
    assert.equal(bindGrpRes.status, 200);
    const bindGrp = (await bindGrpRes.json()) as {
      binding: { onlineNodes: number; entitlements: { signWithAweId: boolean } };
    };
    assert.equal(bindGrp.binding.onlineNodes, 3);
    assert.equal(bindGrp.binding.entitlements.signWithAweId, true);

    // Dev Tools catalog
    const toolsRes = await fetch(`${srv.baseUrl}/api/dev/tools`, { headers: owner.headers });
    assert.equal(toolsRes.status, 200);
    const toolsJson = (await toolsRes.json()) as { tools: Array<{ id: string }> };
    assert.ok(toolsJson.tools.length >= 6);

    // Deploy backend service pinned to hybrid node
    const svcRes = await fetch(`${srv.baseUrl}/api/dev/services`, {
      method: "POST",
      headers: owner.headers,
      body: JSON.stringify({
        name: "Shop API",
        slug: "shop-api",
        serviceType: "api",
        targetType: "node",
        targetId: "node_hyb_1",
        routes: [
          { method: "GET", path: "/health", handler: "health" },
          { method: "POST", path: "/kv", handler: "kv_set" },
          { method: "GET", path: "/kv", handler: "kv_get" },
          { method: "GET", path: "/all", handler: "kv_list" }
        ]
      })
    });
    assert.equal(svcRes.status, 201);
    const svcJson = (await svcRes.json()) as { service: { id: string; slug: string; endpointBase: string } };
    const svcId = svcJson.service.id;

    // Persistent KV put + live HTTP GET/POST on /api/backend/shop-api/*
    const kvPut = await fetch(`${srv.baseUrl}/api/dev/services/${svcId}/kv`, {
      method: "PUT",
      headers: owner.headers,
      body: JSON.stringify({ key: "greeting", value: "barev-awenet" })
    });
    assert.equal(kvPut.status, 200);

    const liveGet = await fetch(`${srv.baseUrl}/api/backend/shop-api/kv?key=greeting`);
    assert.equal(liveGet.status, 200);
    const liveGetJson = (await liveGet.json()) as { ok: boolean; value: string };
    assert.equal(liveGetJson.ok, true);
    assert.equal(liveGetJson.value, "barev-awenet");

    const livePost = await fetch(`${srv.baseUrl}/api/backend/shop-api/kv`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: "mode", value: "hybrid" })
    });
    assert.equal(livePost.status, 200);

    // Invoke via authenticated Dev Dash endpoint
    const invokeRes = await fetch(`${srv.baseUrl}/api/dev/services/${svcId}/invoke`, {
      method: "POST",
      headers: owner.headers,
      body: JSON.stringify({ method: "GET", path: "/health" })
    });
    assert.equal(invokeRes.status, 200);

    // Check execution logs
    const logsRes = await fetch(`${srv.baseUrl}/api/dev/services/${svcId}/logs`, { headers: owner.headers });
    assert.equal(logsRes.status, 200);
    const logsJson = (await logsRes.json()) as { logs: Array<{ path: string; statusCode: number }> };
    assert.ok(logsJson.logs.length >= 3);

    // Admin Network Fabric: non-founder forbidden
    const nonFounderFabric = await fetch(`${srv.baseUrl}/api/admin/network-fabric`, { headers: other.headers });
    assert.equal(nonFounderFabric.status, 403);

    // Founder reads Network Fabric
    const fabricRes = await fetch(`${srv.baseUrl}/api/admin/network-fabric`, { headers: owner.headers });
    assert.equal(fabricRes.status, 200);
    const fabric = (await fabricRes.json()) as {
      summary: {
        totalNodes: number;
        publicNodes: number;
        hybridNodes: number;
        privateNodes: number;
        totalGroups: number;
        maxGroupDepth: number;
        totalBindings: number;
        totalBackendServices: number;
        signWithAweIdInvariant: string;
      };
    };
    assert.equal(fabric.summary.totalNodes, 3);
    assert.equal(fabric.summary.publicNodes, 1);
    assert.equal(fabric.summary.hybridNodes, 1);
    assert.equal(fabric.summary.privateNodes, 1);
    assert.equal(fabric.summary.totalGroups, 3);
    assert.equal(fabric.summary.maxGroupDepth, 2);
    assert.equal(fabric.summary.totalBindings, 1);
    assert.equal(fabric.summary.totalBackendServices, 1);
    assert.match(fabric.summary.signWithAweIdInvariant, /always/i);

    // Founder pauses service -> live dispatch returns paused/503
    const modRes = await fetch(`${srv.baseUrl}/api/admin/services/${svcId}/moderate`, {
      method: "POST",
      headers: owner.headers,
      body: JSON.stringify({ status: "paused" })
    });
    assert.equal(modRes.status, 200);
    const pausedCall = await fetch(`${srv.baseUrl}/api/backend/shop-api/health`);
    assert.equal(pausedCall.status, 503);

    // CLI parity smoke checks against temp server
    const cliEnv = {
      ...process.env,
      AWENET_URL: srv.baseUrl,
      AWENET_TOKEN: owner.token
    };
    const { stdout: cliToolsOut } = await execFileAsync("npx", ["--yes", "tsx", "cli/awenet.ts", "dev", "tools", "--json"], {
      env: cliEnv,
      encoding: "utf8"
    });
    const cliTools = JSON.parse(cliToolsOut) as { tools: Array<{ id: string }> };
    assert.ok(cliTools.tools.length >= 6);

    const { stdout: cliGroupsOut } = await execFileAsync("npx", ["--yes", "tsx", "cli/awenet.ts", "nodes", "groups", "--json"], {
      env: cliEnv,
      encoding: "utf8"
    });
    const cliGroups = JSON.parse(cliGroupsOut) as { groups: Array<{ id: string }> };
    assert.equal(cliGroups.groups.length, 3);

    const { stdout: cliSvcOut } = await execFileAsync("npx", ["--yes", "tsx", "cli/awenet.ts", "dev", "services", "--json"], {
      env: cliEnv,
      encoding: "utf8"
    });
    const cliSvc = JSON.parse(cliSvcOut) as { services: Array<{ slug: string }> };
    assert.equal(cliSvc.services[0]?.slug, "shop-api");

    // --- Powerful API Hub: Webhooks, SSRF Guard, Bridges, Batch, Graph & Telemetry ---
    // SSRF guard blocks loopback / metadata URLs
    const ssrfRes = await fetch(`${srv.baseUrl}/api/dev/webhooks`, {
      method: "POST",
      headers: owner.headers,
      body: JSON.stringify({ name: "Bad SSRF", targetUrl: "http://127.0.0.1:9999/hook", events: ["*"] })
    });
    assert.equal(ssrfRes.status, 400);

    // Internal signed webhook pointing straight to shop-api backend KV
    const whRes = await fetch(`${srv.baseUrl}/api/dev/webhooks`, {
      method: "POST",
      headers: owner.headers,
      body: JSON.stringify({ name: "Internal Shop Hook", targetUrl: "/api/backend/shop-api", events: ["*"] })
    });
    assert.equal(whRes.status, 201);
    const whJson = (await whRes.json()) as { webhook: { id: string }; signingSecret: string };
    assert.ok(whJson.signingSecret.startsWith("whsec_"));

    // First re-enable shop-api so internal webhook delivery hits running service
    await fetch(`${srv.baseUrl}/api/admin/services/${svcId}/moderate`, {
      method: "POST",
      headers: owner.headers,
      body: JSON.stringify({ status: "running" })
    });

    const whTest = await fetch(`${srv.baseUrl}/api/dev/webhooks/${whJson.webhook.id}/test`, {
      method: "POST",
      headers: owner.headers,
      body: JSON.stringify({ event: "site.published", payload: { domain: "mypriv.awe" } })
    });
    assert.equal(whTest.status, 200);
    const whTestJson = (await whTest.json()) as { ok: boolean; delivery: { statusCode: number } };
    assert.equal(whTestJson.ok, true);
    assert.equal(whTestJson.delivery.statusCode, 200);

    // Bridge: node.changed -> backend_kv on shop-api
    const brRes = await fetch(`${srv.baseUrl}/api/dev/bridges`, {
      method: "POST",
      headers: owner.headers,
      body: JSON.stringify({
        name: "Node Sync Bridge",
        triggerEvent: "node.changed",
        actionType: "backend_kv",
        targetRef: "shop-api"
      })
    });
    assert.equal(brRes.status, 201);
    const brJson = (await brRes.json()) as { bridge: { id: string } };

    const brTrig = await fetch(`${srv.baseUrl}/api/dev/bridges/${brJson.bridge.id}/trigger`, {
      method: "POST",
      headers: owner.headers,
      body: JSON.stringify({ payload: { nodeId: "node_pub_1" } })
    });
    assert.equal(brTrig.status, 200);
    const brTrigJson = (await brTrig.json()) as { ok: boolean; detail: { kvKey: string } };
    assert.equal(brTrigJson.ok, true);
    assert.ok(brTrigJson.detail.kvKey.startsWith("bridge:"));

    // Unified Batch Query API
    const batchRes = await fetch(`${srv.baseUrl}/api/v1/batch`, {
      method: "POST",
      headers: owner.headers,
      body: JSON.stringify({ queries: ["health", "nodes", "groups", "services", "webhooks", "bridges", "telemetry", "graph_stats"] })
    });
    assert.equal(batchRes.status, 200);
    const batchJson = (await batchRes.json()) as { ok: boolean; count: number; results: { graph_stats: { data: { webhooks: number; bridges: number } } } };
    assert.equal(batchJson.ok, true);
    assert.equal(batchJson.count, 8);
    assert.equal(batchJson.results.graph_stats.data.webhooks, 1);
    assert.equal(batchJson.results.graph_stats.data.bridges, 1);

    // Relational Topology Graph API
    const graphRes = await fetch(`${srv.baseUrl}/api/v1/graph`, { headers: owner.headers });
    assert.equal(graphRes.status, 200);
    const graphJson = (await graphRes.json()) as { counts: { nodes: number; edges: number } };
    assert.ok(graphJson.counts.nodes >= 9);
    assert.ok(graphJson.counts.edges >= 5);

    // Admin API Pulse RBAC & Founder access
    const forbidPulse = await fetch(`${srv.baseUrl}/api/admin/api-pulse`, { headers: other.headers });
    assert.equal(forbidPulse.status, 403);
    const pulseRes = await fetch(`${srv.baseUrl}/api/admin/api-pulse`, { headers: owner.headers });
    assert.equal(pulseRes.status, 200);
    const pulseJson = (await pulseRes.json()) as { telemetry: { totalRequests: number }; summary: { totalWebhooks: number; totalBridges: number } };
    assert.ok(pulseJson.telemetry.totalRequests > 10);
    assert.equal(pulseJson.summary.totalWebhooks, 1);
    assert.equal(pulseJson.summary.totalBridges, 1);

    // CLI parity for graph & telemetry
    const { stdout: cliGraphOut } = await execFileAsync("npx", ["--yes", "tsx", "cli/awenet.ts", "dev", "graph", "--json"], {
      env: cliEnv,
      encoding: "utf8"
    });
    const cliGraph = JSON.parse(cliGraphOut) as { counts: { nodes: number } };
    assert.ok(cliGraph.counts.nodes >= 9);
  } finally {
    await srv.cleanup();
  }
});
