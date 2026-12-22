import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createAwenetServer } from "../server.ts";
import { AwenetClient, generateEd25519Identity } from "../sdk/js/awenet-client.ts";

function makeTempEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "awenet-v11-"));
  return {
    dir,
    dbPath: path.join(dir, "awenet.sqlite3"),
    uploadsDir: path.join(dir, "uploads"),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true })
  };
}

async function registerUser(baseUrl: string, alias: string) {
  const id = generateEd25519Identity();
  const client = new AwenetClient(baseUrl);
  const res = await client.registerIdentity(id, alias);
  assert.equal(res.status, 201);
  const data = res.data as { token: string; identity: { aweId: string } };
  return { aweId: id.aweId, token: data.token };
}

test("Messenger v11: discover, settings, invites, roles, blocks, pins, bookmarks, polls, replicas, calls, bots & file share links", async () => {
  const env = makeTempEnv();
  const srv = createAwenetServer({ dbPath: env.dbPath, uploadsDir: env.uploadsDir });
  await new Promise<void>(r => srv.httpServer.listen(0, "127.0.0.1", () => r()));
  const port = (srv.httpServer.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const alice = await registerUser(baseUrl, "AliceMsg");
    const bob = await registerUser(baseUrl, "BobMsg");

    const auth = (token: string) => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json" });

    // 1. Alice creates a public group
    const chRes = await fetch(`${baseUrl}/api/channels`, {
      method: "POST",
      headers: auth(alice.token),
      body: JSON.stringify({ name: "Builders Hub", kind: "group", description: "AWENET engineering" })
    });
    assert.equal(chRes.status, 201);
    const chId = ((await chRes.json()) as { channel: { id: string } }).channel.id;

    // Update settings to public channel
    const setRes = await fetch(`${baseUrl}/api/messenger/channels/${chId}/settings`, {
      method: "PATCH",
      headers: auth(alice.token),
      body: JSON.stringify({ visibility: "public", channelType: "community", topic: "Core discussion", slowModeSec: 5 })
    });
    assert.equal(setRes.status, 200);

    // Bob discovers public channel & generates invite
    const discRes = await fetch(`${baseUrl}/api/messenger/discover?q=Builders`, { headers: auth(bob.token) });
    assert.equal(discRes.status, 200);
    const discData = (await discRes.json()) as { channels: Array<{ id: string; channelType: string }> };
    assert.ok(discData.channels.some(c => c.id === chId && c.channelType === "community"));

    const invRes = await fetch(`${baseUrl}/api/messenger/channels/${chId}/invite`, {
      method: "POST",
      headers: auth(alice.token),
      body: "{}"
    });
    assert.equal(invRes.status, 200);
    const { inviteCode } = (await invRes.json()) as { inviteCode: string };

    const joinRes = await fetch(`${baseUrl}/api/messenger/join/${inviteCode}`, {
      method: "POST",
      headers: auth(bob.token),
      body: "{}"
    });
    assert.equal(joinRes.status, 200);

    // Alice promotes Bob to moderator and checks members list
    const modRes = await fetch(`${baseUrl}/api/messenger/channels/${chId}/members/${bob.aweId}`, {
      method: "PATCH",
      headers: auth(alice.token),
      body: JSON.stringify({ role: "moderator", muted: false })
    });
    assert.equal(modRes.status, 200);

    const memRes = await fetch(`${baseUrl}/api/messenger/channels/${chId}/members`, { headers: auth(alice.token) });
    const memData = (await memRes.json()) as { members: Array<{ aweId: string; role: string }> };
    assert.equal(memData.members.find(m => m.aweId === bob.aweId)?.role, "moderator");

    // Blocklist add/list/delete
    const blkAdd = await fetch(`${baseUrl}/api/messenger/blocks`, {
      method: "POST",
      headers: auth(alice.token),
      body: JSON.stringify({ aweId: bob.aweId, reason: "test" })
    });
    assert.equal(blkAdd.status, 201);
    const blkDel = await fetch(`${baseUrl}/api/messenger/blocks/${bob.aweId}`, {
      method: "DELETE",
      headers: auth(alice.token)
    });
    assert.equal(blkDel.status, 200);

    // Polls create & vote
    const pollRes = await fetch(`${baseUrl}/api/messenger/channels/${chId}/polls`, {
      method: "POST",
      headers: auth(alice.token),
      body: JSON.stringify({ question: "Next milestone?", options: ["Android", "Desktop", "WebRTC"], multiSelect: false })
    });
    assert.equal(pollRes.status, 201);
    const { poll } = (await pollRes.json()) as { poll: { id: string } };
    const voteRes = await fetch(`${baseUrl}/api/messenger/polls/${poll.id}/vote`, {
      method: "POST",
      headers: auth(bob.token),
      body: JSON.stringify({ optionIndex: 2 })
    });
    assert.equal(voteRes.status, 200);
    const voted = (await voteRes.json()) as { poll: { counts: number[]; totalVotes: number } };
    assert.equal(voted.poll.counts[2], 1);
    assert.equal(voted.poll.totalVotes, 1);

    // Register a node and verify channel replication SHA-256 digest
    const nodeRes = await fetch(`${baseUrl}/api/nodes/register`, {
      method: "POST",
      headers: auth(alice.token),
      body: JSON.stringify({
        clusterName: "ReplicaAlpha",
        regionBucket: "eu-west",
        protocol: "WebSocket",
        multiaddr: "wss://node-a.awe",
        cpuCores: 4,
        gpuPercent: 0,
        ramGb: 8,
        storageGb: 100,
        bandwidthMbps: 500
      })
    });
    assert.ok(nodeRes.status === 200 || nodeRes.status === 201);

    const repPost = await fetch(`${baseUrl}/api/messenger/channels/${chId}/replicate`, {
      method: "POST",
      headers: auth(alice.token),
      body: "{}"
    });
    assert.equal(repPost.status, 200);
    const repGet = await fetch(`${baseUrl}/api/messenger/channels/${chId}/replication`, { headers: auth(alice.token) });
    const repData = (await repGet.json()) as { replicationMode: string; replicas: Array<{ inSync: boolean }> };
    assert.equal(repData.replicationMode, "node_replicated");
    assert.equal(repData.replicas[0].inSync, true);

    // Call sessions create -> join -> end
    const callRes = await fetch(`${baseUrl}/api/messenger/channels/${chId}/calls`, {
      method: "POST",
      headers: auth(alice.token),
      body: JSON.stringify({ callType: "video" })
    });
    assert.equal(callRes.status, 201);
    const { id: callId, joinCode } = (await callRes.json()) as { id: string; joinCode: string };
    const callJoin = await fetch(`${baseUrl}/api/messenger/calls/${joinCode}/join`, {
      method: "POST",
      headers: auth(bob.token),
      body: "{}"
    });
    assert.equal(callJoin.status, 200);
    const callEnd = await fetch(`${baseUrl}/api/messenger/calls/${callId}/end`, {
      method: "POST",
      headers: auth(alice.token),
      body: "{}"
    });
    assert.equal(callEnd.status, 200);

    // Bots: block SSRF private webhook, then create valid bot + send message via X-AWENET-BOT-TOKEN
    const badBot = await fetch(`${baseUrl}/api/messenger/bots`, {
      method: "POST",
      headers: auth(alice.token),
      body: JSON.stringify({ name: "BadBot", handle: "bad_ssrf_bot", webhookUrl: "http://127.0.0.1:9999/hook" })
    });
    assert.equal(badBot.status, 400);

    const botRes = await fetch(`${baseUrl}/api/messenger/bots`, {
      method: "POST",
      headers: auth(alice.token),
      body: JSON.stringify({ name: "Deploy Bot", handle: "deploy_bot_11", webhookUrl: "https://example.com/hook" })
    });
    assert.equal(botRes.status, 201);
    const { id: botId, oneTimeBotToken } = (await botRes.json()) as { id: string; oneTimeBotToken: string };

    await fetch(`${baseUrl}/api/messenger/bots/${botId}/channels`, {
      method: "POST",
      headers: auth(alice.token),
      body: JSON.stringify({ channelId: chId })
    });

    const botMsgRes = await fetch(`${baseUrl}/api/bots/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-AWENET-BOT-TOKEN": oneTimeBotToken },
      body: JSON.stringify({ channelId: chId, text: "Release v1.0.0 ready!" })
    });
    assert.equal(botMsgRes.status, 201);
    const { messageId } = (await botMsgRes.json()) as { messageId: string };

    // Pin & bookmark the bot message
    const pinRes = await fetch(`${baseUrl}/api/messenger/channels/${chId}/pin-message`, {
      method: "POST",
      headers: auth(alice.token),
      body: JSON.stringify({ messageId })
    });
    assert.equal(pinRes.status, 200);
    const bmRes = await fetch(`${baseUrl}/api/messenger/bookmarks`, {
      method: "POST",
      headers: auth(alice.token),
      body: JSON.stringify({ messageId, note: "Track release" })
    });
    assert.equal(bmRes.status, 201);

    // Upload file & test expiring share link (maxDownloads = 1)
    const uploadRes = await fetch(`${baseUrl}/api/files`, {
      method: "POST",
      headers: auth(alice.token),
      body: JSON.stringify({
        name: "release-notes.txt",
        mimeType: "text/plain",
        contentBase64: Buffer.from("AWENET v11 notes").toString("base64")
      })
    });
    assert.equal(uploadRes.status, 201);
    const fileId = ((await uploadRes.json()) as { file: { id: string } }).file.id;

    const shareRes = await fetch(`${baseUrl}/api/files/${fileId}/share-link`, {
      method: "POST",
      headers: auth(alice.token),
      body: JSON.stringify({ ttlHours: 1, maxDownloads: 1 })
    });
    assert.equal(shareRes.status, 201);
    const { sharePath } = (await shareRes.json()) as { sharePath: string };
    const dl1 = await fetch(`${baseUrl}${sharePath}`);
    assert.equal(dl1.status, 200);
    assert.equal(await dl1.text(), "AWENET v11 notes");
    const dl2 = await fetch(`${baseUrl}${sharePath}`);
    assert.equal(dl2.status, 410);
  } finally {
    srv.hub.close();
    srv.store.db.close();
    env.cleanup();
  }
});

test("Developer Ecosystem v11: overview, projects CRUD, hashed API keys, OpenAPI 3.1 & workflows inventory", async () => {
  const env = makeTempEnv();
  const srv = createAwenetServer({ dbPath: env.dbPath, uploadsDir: env.uploadsDir });
  await new Promise<void>(r => srv.httpServer.listen(0, "127.0.0.1", () => r()));
  const port = (srv.httpServer.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const dev = await registerUser(baseUrl, "DevBuilder");
    const auth = { Authorization: `Bearer ${dev.token}`, "Content-Type": "application/json" };

    // Create project
    const pCreate = await fetch(`${baseUrl}/api/developer/projects`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        name: "AWENET CLI",
        repoUrl: "https://github.com/ARARAT33/AWENET",
        branch: "main",
        runtime: "rust",
        deployDomain: "cli.awe",
        description: "Command line tool"
      })
    });
    assert.equal(pCreate.status, 201);
    const { id: projectId } = (await pCreate.json()) as { id: string };

    const pPatch = await fetch(`${baseUrl}/api/developer/projects/${projectId}`, {
      method: "PATCH",
      headers: auth,
      body: JSON.stringify({ status: "deployed", lastCommit: "abc1234" })
    });
    assert.equal(pPatch.status, 200);

    // Create & revoke API key
    const kCreate = await fetch(`${baseUrl}/api/developer/api-keys`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ label: "CI Key", scopes: ["read", "sites"], rateLimitPerMin: 120 })
    });
    assert.equal(kCreate.status, 201);
    const { id: keyId, oneTimeApiKey } = (await kCreate.json()) as { id: string; oneTimeApiKey: string };
    assert.ok(oneTimeApiKey.startsWith("awe_dev_"));

    const ov = (await (await fetch(`${baseUrl}/api/developer/overview`, { headers: auth })).json()) as {
      projects: number;
      apiKeys: number;
    };
    assert.equal(ov.projects, 1);
    assert.equal(ov.apiKeys, 1);

    const kRevoke = await fetch(`${baseUrl}/api/developer/api-keys/${keyId}`, { method: "DELETE", headers: auth });
    assert.equal(kRevoke.status, 200);

    const pDel = await fetch(`${baseUrl}/api/developer/projects/${projectId}`, { method: "DELETE", headers: auth });
    assert.equal(pDel.status, 200);

    // OpenAPI 3.1
    const oapi = (await (await fetch(`${baseUrl}/api/developer/openapi.json`)).json()) as { openapi: string; paths: Record<string, unknown> };
    assert.equal(oapi.openapi, "3.1.0");
    assert.ok("/api/messenger/discover" in oapi.paths);

    // Real workflows inventory
    const wf = (await (await fetch(`${baseUrl}/api/developer/workflows`, { headers: auth })).json()) as {
      workflows: Array<{ file: string; platforms: string[] }>;
    };
    assert.ok(wf.workflows.some(w => w.file === "android.yml"));
    assert.ok(wf.workflows.some(w => w.file === "desktop.yml"));
    assert.ok(wf.workflows.some(w => w.file === "release.yml"));
  } finally {
    srv.hub.close();
    srv.store.db.close();
    env.cleanup();
  }
});
