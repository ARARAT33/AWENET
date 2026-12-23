import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createAwenetServer } from "../server.ts";
import { parseBotFile } from "../server/botRuntime.ts";
import { computeAweIdFromJwk } from "../server/crypto.ts";
import { isOfflineActionAllowed } from "../src/core/localFirst.ts";

async function startTempServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "awenet-messenger-bots-"));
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
      deviceLabel: "Bot Test",
      devicePlatform: "Node",
      nonce: chal.nonce,
      signature
    })
  });
  assert.equal(regRes.status, 201);
  const data = (await regRes.json()) as { token: string; identity: { aweId: string } };
  const signMessage = (channelId: string, body: string, ts: number) => {
    const transcript = `${channelId}|${aweId}|${body}|${ts}`;
    return crypto.sign(null, Buffer.from(transcript, "utf8"), privateKey).toString("base64");
  };
  return { aweId, token: data.token, headers: { Authorization: `Bearer ${data.token}`, "Content-Type": "application/json" }, signMessage };
}

test("parseBotFile handles .bot.json and .awescript safely and blocks ReDoS regex", () => {
  const scriptSpec = parseBotFile(
    "helper.awescript",
    `// @name Helper Bot\n// @handle helper_bot\ncommand("/ping", "Pong from {{node}}")\npoll("/vote", "Ship?", ["Yes", "No"])\nblock("badword", "Removed")`
  );
  assert.equal(scriptSpec.runtimeType, "awescript");
  assert.equal(scriptSpec.handle, "helper_bot");
  assert.equal(scriptSpec.rules.length, 3);
  assert.equal(scriptSpec.scriptSha256.length, 64);
  assert.ok(scriptSpec.commands.includes("/ping"));

  const jsonSpec = parseBotFile(
    "guard.bot.json",
    JSON.stringify({
      name: "Guard",
      handle: "guard_bot",
      rules: [{ triggerType: "command", pattern: "/check", action: "reply", response: "OK" }]
    })
  );
  assert.equal(jsonSpec.runtimeType, "manifest");
  assert.equal(jsonSpec.rules.length, 1);

  assert.throws(() => {
    parseBotFile(
      "evil.bot.json",
      JSON.stringify({
        rules: [{ triggerType: "regex", pattern: "(a+)+$", action: "reply", response: "boom" }]
      })
    );
  }, /Unsafe or invalid regex/);
});

test("Offline allowlist allows safe Messenger actions and strictly blocks Admin/Finance/Security", () => {
  assert.equal(isOfflineActionAllowed("PUT", "/api/messenger/preferences"), true);
  assert.equal(isOfflineActionAllowed("PATCH", "/api/messenger/channels/ch_123/settings"), true);
  assert.equal(isOfflineActionAllowed("POST", "/api/messenger/bookmarks"), true);
  assert.equal(isOfflineActionAllowed("PATCH", "/api/messenger/bots/bot_123"), true);

  assert.equal(isOfflineActionAllowed("POST", "/api/admin/config"), false);
  assert.equal(isOfflineActionAllowed("PUT", "/api/governance/proposals"), false);
  assert.equal(isOfflineActionAllowed("POST", "/api/wallet/transfer"), false);
  assert.equal(isOfflineActionAllowed("POST", "/api/payments/charge"), false);
  assert.equal(isOfflineActionAllowed("POST", "/api/security/rotate"), false);
  assert.equal(isOfflineActionAllowed("POST", "/api/auth/login"), false);
});

test("Bot file deploy on server nodes, automatic failover, dispatch, moderation guards, manager & export", async () => {
  const srv = await startTempServer();
  try {
    const owner = await registerUser(srv.baseUrl, "BotOwner");
    const member = await registerUser(srv.baseUrl, "ChannelUser");

    // Seed two healthy network nodes
    const now = Date.now();
    srv.instance.store.db
      .prepare(
        `INSERT INTO nodes(
           node_id, owner_id, cluster_name, region_bucket, protocol, status,
           cpu_cores, gpu_percent, ram_gb, storage_gb, bandwidth_mbps, reputation_score, last_heartbeat_at, created_at
         )
         VALUES(?, ?, ?, ?, 'WebSocket', 'online', 8, 50, 16, 100, 1000, 95, ?, ?),
               (?, ?, ?, ?, 'WebSocket', 'online', 4, 20, 8, 100, 500, 90, ?, ?)`
      )
      .run(
        "node_alpha_001", owner.aweId, "Alpha-EU", "eu-west", now, now,
        "node_beta_002", owner.aweId, "Beta-US", "us-east", now, now
      );

    // Create channel
    const chRes = await fetch(`${srv.baseUrl}/api/channels`, {
      method: "POST",
      headers: owner.headers,
      body: JSON.stringify({ name: "bot-lab", kind: "group", description: "Testing server bots" })
    });
    assert.equal(chRes.status, 201);
    const { channel } = (await chRes.json()) as { channel: { id: string } };

    // Join member
    await fetch(`${srv.baseUrl}/api/messenger/join/${channel.id}`, {
      method: "POST",
      headers: member.headers
    });

    // Deploy bot from .awescript file onto both nodes
    const deployRes = await fetch(`${srv.baseUrl}/api/messenger/bots/deploy-file`, {
      method: "POST",
      headers: owner.headers,
      body: JSON.stringify({
        filename: "mesh_helper.awescript",
        content: `// @name Mesh Helper\n// @handle mesh_helper\ncommand("/ping", "Pong from {{node}} for {{user}}")\npoll("/vote", "Approve deploy?", ["Yes", "No"])\nblock("spambot", "Spam removed.")`,
        targetNodeIds: ["node_alpha_001", "node_beta_002"],
        channelIds: [channel.id]
      })
    });
    assert.equal(deployRes.status, 201);
    const deployed = (await deployRes.json()) as { id: string; bot: { activeNodeId: string; scriptSha256: string } };
    assert.equal(deployed.bot.activeNodeId, "node_alpha_001");
    assert.equal(deployed.bot.scriptSha256.length, 64);

    // Member sends /ping -> triggers bot reply on node_alpha_001
    const ts1 = Date.now();
    const msgRes1 = await fetch(`${srv.baseUrl}/api/channels/${channel.id}/messages`, {
      method: "POST",
      headers: member.headers,
      body: JSON.stringify({ body: "/ping", timestamp: ts1, signature: member.signMessage(channel.id, "/ping", ts1) })
    });
    assert.equal(msgRes1.status, 201);
    const msgData1 = (await msgRes1.json()) as { botReplies: Array<{ botHandle: string; nodeId: string; reply: string }> };
    assert.equal(msgData1.botReplies.length, 1);
    assert.equal(msgData1.botReplies[0].nodeId, "node_alpha_001");
    assert.match(msgData1.botReplies[0].reply, /Pong from Alpha-EU/);

    // Simulate primary node failure -> automatic failover to node_beta_002
    srv.instance.store.db.prepare("UPDATE nodes SET status = 'offline' WHERE node_id = 'node_alpha_001'").run();
    const ts2 = Date.now();
    const msgRes2 = await fetch(`${srv.baseUrl}/api/channels/${channel.id}/messages`, {
      method: "POST",
      headers: member.headers,
      body: JSON.stringify({ body: "/ping", timestamp: ts2, signature: member.signMessage(channel.id, "/ping", ts2) })
    });
    assert.equal(msgRes2.status, 201);
    const msgData2 = (await msgRes2.json()) as { botReplies: Array<{ nodeId: string; reply: string }> };
    assert.equal(msgData2.botReplies[0].nodeId, "node_beta_002");

    // Bot poll action
    const ts3 = Date.now();
    const pollTrigger = await fetch(`${srv.baseUrl}/api/channels/${channel.id}/messages`, {
      method: "POST",
      headers: member.headers,
      body: JSON.stringify({ body: "/vote", timestamp: ts3, signature: member.signMessage(channel.id, "/vote", ts3) })
    });
    assert.equal(pollTrigger.status, 201);
    const pollsRes = await fetch(`${srv.baseUrl}/api/messenger/channels/${channel.id}/polls`, { headers: member.headers });
    const pollsJson = (await pollsRes.json()) as { polls: Array<{ question: string }> };
    assert.ok(pollsJson.polls.some(p => p.question.includes("Approve deploy?")));

    // Dry-run test action & execution logs
    const testActionRes = await fetch(`${srv.baseUrl}/api/messenger/bots/${deployed.id}/action`, {
      method: "POST",
      headers: owner.headers,
      body: JSON.stringify({ action: "test", command: "/ping" })
    });
    assert.equal(testActionRes.status, 200);
    const logsRes = await fetch(`${srv.baseUrl}/api/messenger/bots/${deployed.id}/logs`, { headers: owner.headers });
    const logsJson = (await logsRes.json()) as { logs: Array<{ status: string }> };
    assert.ok(logsJson.logs.length >= 3);
    assert.ok(logsJson.logs.some(l => l.status === "failover"));

    // Channel moderation: banned words + read-only + bans
    await fetch(`${srv.baseUrl}/api/messenger/channels/${channel.id}/settings`, {
      method: "PATCH",
      headers: owner.headers,
      body: JSON.stringify({
        rulesText: "Be respectful",
        bannedWords: ["forbiddenword"],
        readOnly: false
      })
    });
    const tsBad = Date.now();
    const badRes = await fetch(`${srv.baseUrl}/api/channels/${channel.id}/messages`, {
      method: "POST",
      headers: member.headers,
      body: JSON.stringify({ body: "contains forbiddenword here", timestamp: tsBad, signature: member.signMessage(channel.id, "contains forbiddenword here", tsBad) })
    });
    assert.equal(badRes.status, 400);

    await fetch(`${srv.baseUrl}/api/messenger/channels/${channel.id}/settings`, {
      method: "PATCH",
      headers: owner.headers,
      body: JSON.stringify({ readOnly: true })
    });
    const tsRo = Date.now();
    const roRes = await fetch(`${srv.baseUrl}/api/channels/${channel.id}/messages`, {
      method: "POST",
      headers: member.headers,
      body: JSON.stringify({ body: "hi", timestamp: tsRo, signature: member.signMessage(channel.id, "hi", tsRo) })
    });
    assert.equal(roRes.status, 403);

    // Ban & unban
    const banRes = await fetch(`${srv.baseUrl}/api/messenger/channels/${channel.id}/ban`, {
      method: "POST",
      headers: owner.headers,
      body: JSON.stringify({ aweId: member.aweId, reason: "Test ban" })
    });
    assert.equal(banRes.status, 201);
    const unbanRes = await fetch(`${srv.baseUrl}/api/messenger/channels/${channel.id}/ban/${member.aweId}`, {
      method: "DELETE",
      headers: owner.headers
    });
    assert.equal(unbanRes.status, 200);

    // Messenger Manager overview, preferences, export & /api/sync/snapshot
    const prefRes = await fetch(`${srv.baseUrl}/api/messenger/preferences`, {
      method: "PUT",
      headers: owner.headers,
      body: JSON.stringify({ compactMode: true, botHints: false })
    });
    assert.equal(prefRes.status, 200);

    const overviewRes = await fetch(`${srv.baseUrl}/api/messenger/manager/overview`, { headers: owner.headers });
    assert.equal(overviewRes.status, 200);
    const overview = (await overviewRes.json()) as {
      bots: unknown[];
      channels: unknown[];
      nodes: unknown[];
      preferences: { compactMode: boolean; botHints: boolean };
    };
    assert.equal(overview.bots.length, 1);
    assert.ok(overview.channels.length >= 1);
    assert.equal(overview.nodes.length, 2);
    assert.equal(overview.preferences.compactMode, true);
    assert.equal(overview.preferences.botHints, false);

    const exportRes = await fetch(`${srv.baseUrl}/api/messenger/export`, { headers: owner.headers });
    assert.equal(exportRes.status, 200);
    const exported = (await exportRes.json()) as { format: string; bots: unknown[] };
    assert.equal(exported.format, "awenet-messenger-backup/v1");
    assert.equal(exported.bots.length, 1);

    const syncRes = await fetch(`${srv.baseUrl}/api/sync/snapshot`, { headers: owner.headers });
    assert.equal(syncRes.status, 200);
    const syncData = (await syncRes.json()) as { timestamp: number; bots: unknown[]; nodes: unknown[] };
    assert.ok(syncData.timestamp > 0);
    assert.equal(syncData.bots.length, 1);
    assert.equal(syncData.nodes.length, 2);
  } finally {
    await srv.cleanup();
  }
});
