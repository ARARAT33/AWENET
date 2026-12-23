import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { createAwenetServer } from "../server.ts";
import { computeAweIdFromJwk } from "../server/crypto.ts";

const execFileAsync = promisify(execFile);

async function startTempServer(name: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `awenet-${name}-`));
  const dbPath = path.join(dir, "awenet.sqlite3");
  const instance = createAwenetServer({ dbPath });
  await new Promise<void>(resolve => instance.httpServer.listen(0, "127.0.0.1", () => resolve()));
  const addr = instance.httpServer.address();
  if (!addr || typeof addr === "string") throw new Error("Failed to bind ephemeral port");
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
      deviceLabel: "Federation Test",
      devicePlatform: "Node",
      nonce: chal.nonce,
      signature
    })
  });
  assert.equal(regRes.status, 201);
  return (await regRes.json()) as { token: string; identity: { aweId: string; uid: string } };
}

test("Live two-server HTTP federation sync, SSRF guard & dynamic WebRTC ICE config", async () => {
  const prevAllowLocal = process.env.AWENET_ALLOW_LOCAL_PEERS;
  const prevTurnUrl = process.env.TURN_URL;
  const prevTurnUser = process.env.TURN_USERNAME;
  const prevTurnCred = process.env.TURN_CREDENTIAL;

  const nodeA = await startTempServer("fed-a");
  const nodeB = await startTempServer("fed-b");

  try {
    // 1. Dynamic ICE config without external STUN or TURN (strictly self-hosted default)
    delete process.env.AWENET_STUN_URL;
    delete process.env.TURN_URL;
    delete process.env.TURN_USERNAME;
    delete process.env.TURN_CREDENTIAL;
    const iceDefaultRes = await fetch(`${nodeA.baseUrl}/api/webrtc/ice-servers`);
    assert.equal(iceDefaultRes.status, 200);
    const iceDefault = (await iceDefaultRes.json()) as {
      iceServers: Array<{ urls: unknown }>;
      stunConfigured: boolean;
      turnConfigured: boolean;
      mode: string;
    };
    assert.equal(iceDefault.stunConfigured, false);
    assert.equal(iceDefault.turnConfigured, false);
    assert.equal(iceDefault.mode, "local_lan_only");
    assert.equal(iceDefault.iceServers.length, 0);

    // 2. Dynamic ICE config with self-hosted AWENET_STUN_URL + TURN env vars
    process.env.AWENET_STUN_URL = "stun:stun.node.awenet.local:3478";
    process.env.TURN_URL = "turn:relay.example.org:3478";
    process.env.TURN_USERNAME = "awenet_user";
    process.env.TURN_CREDENTIAL = "ephemeral_secret";
    const iceTurnRes = await fetch(`${nodeA.baseUrl}/api/webrtc/ice-servers`);
    const iceTurn = (await iceTurnRes.json()) as {
      iceServers: Array<{ urls: unknown; username?: string }>;
      stunConfigured: boolean;
      turnConfigured: boolean;
      mode: string;
    };
    assert.equal(iceTurn.stunConfigured, true);
    assert.equal(iceTurn.turnConfigured, true);
    assert.equal(iceTurn.mode, "turn_relay");
    assert.equal(iceTurn.iceServers.length, 2);
    assert.equal(iceTurn.iceServers[1].username, "awenet_user");
    delete process.env.AWENET_STUN_URL;

    // 3. Register identity on Node A
    const auth = await registerUser(nodeA.baseUrl, "FedTester");
    const authHeaders = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${auth.token}`
    };

    // 4. SSRF guard MUST block loopback peers when AWENET_ALLOW_LOCAL_PEERS is unset
    delete process.env.AWENET_ALLOW_LOCAL_PEERS;
    const blockedRes = await fetch(`${nodeA.baseUrl}/api/federation/peers`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ label: "BlockedLocal", peerUrl: nodeB.baseUrl, region: "lab" })
    });
    assert.equal(blockedRes.status, 400);
    const blockedJson = (await blockedRes.json()) as { error: string };
    assert.equal(blockedJson.error, "ssrf_blocked");

    // 5. Enable AWENET_ALLOW_LOCAL_PEERS=1 for real multi-node HTTP sync lab test
    process.env.AWENET_ALLOW_LOCAL_PEERS = "1";
    const addRes = await fetch(`${nodeA.baseUrl}/api/federation/peers`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ label: "NodeB-Lab", peerUrl: nodeB.baseUrl, region: "eu-lab" })
    });
    assert.equal(addRes.status, 201);
    const { peer } = (await addRes.json()) as { peer: { id: string } };

    // 6. Real HTTP sync Node A -> Node B
    const syncRes = await fetch(`${nodeA.baseUrl}/api/federation/peers/${peer.id}/sync`, {
      method: "POST",
      headers: authHeaders
    });
    assert.equal(syncRes.status, 200);
    const syncData = (await syncRes.json()) as {
      peer: { status: string; latencyMs: number; peerDigest: string; schemaVersion: number };
      schemaMatch: boolean;
    };
    assert.equal(syncData.peer.status, "online");
    assert.ok(syncData.peer.latencyMs >= 0);
    assert.equal(syncData.peer.schemaVersion, 16);
    assert.equal(syncData.schemaMatch, true);
    assert.equal(syncData.peer.peerDigest.length, 64);

    // 7. Execute real AWENET CLI commands against live Node A (async so server event loop stays free)
    const tsxBin = path.resolve("node_modules/.bin/tsx");
    const runCli = async (...args: string[]) => {
      const { stdout } = await execFileAsync(
        tsxBin,
        ["cli/awenet.ts", ...args, "--url", nodeA.baseUrl, "--token", auth.token, "--json"],
        { encoding: "utf8", env: { ...process.env, HOME: nodeA.dir } }
      );
      return stdout;
    };

    const healthJson = JSON.parse(await runCli("health")) as { status?: string; schemaVersion?: number; founderLocked?: boolean };
    assert.equal(healthJson.status, "ok");
    assert.equal(typeof healthJson.founderLocked, "boolean");

    const fedInfo = JSON.parse(await runCli("federation", "info")) as { protocol: string; schemaVersion: number };
    assert.equal(fedInfo.protocol, "awenet-fed/1.0");
    assert.equal(fedInfo.schemaVersion, 16);

    const workflows = JSON.parse(await runCli("dev", "workflows")) as { workflows: Array<{ file: string; name: string }> };
    assert.ok(
      workflows.workflows.some(w => w.file === "netmultydepoly.yml" && w.name === "netmultydepoly"),
      "Expected netmultydepoly.yml to appear in live developer workflows inventory"
    );

    const pqcRes = JSON.parse(await runCli("pqc", "self-test")) as { allPassed?: boolean };
    assert.equal(pqcRes.allPassed, true);

    const peersRes = JSON.parse(await runCli("federation", "peers")) as { peers: Array<{ id: string; status: string }> };
    assert.equal(peersRes.peers.length, 1);
    assert.equal(peersRes.peers[0].status, "online");

    // 8. Delete peer via CLI
    const delRes = JSON.parse(await runCli("federation", "remove", peer.id)) as { deleted: boolean };
    assert.equal(delRes.deleted, true);

    // 9. Register a brand-new Ed25519 identity directly via CLI with valid 8-10 char alphanumeric UID
    const { stdout: cliRegOut } = await execFileAsync(
      tsxBin,
      ["cli/awenet.ts", "identity", "register", "CliUser", "cliusernet", "--url", nodeA.baseUrl, "--json"],
      { encoding: "utf8", env: { ...process.env, HOME: nodeA.dir } }
    );
    const cliReg = JSON.parse(cliRegOut) as { token?: string; identity?: { aweId: string; uid: string } };
    assert.ok(cliReg.token && cliReg.identity?.aweId?.startsWith("awe_"));
    assert.equal(cliReg.identity?.uid, "cliusernet");

    // 10. Claim Founder on Node A and confirm /api/health exposes founderLocked + founderExists, plus SQLite trigger blocks deleting founder_passcode_hash
    const claimRes = await fetch(`${nodeA.baseUrl}/api/admin/claim-founder`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ passcode: "FounderSealPass99!" })
    });
    assert.equal(claimRes.status, 200);
    const sealedHealth = (await (await fetch(`${nodeA.baseUrl}/api/health`)).json()) as {
      founderLocked: boolean;
      founderExists: boolean;
    };
    assert.equal(sealedHealth.founderLocked, true);
    assert.equal(sealedHealth.founderExists, true);
    const sealedAdminStatus = (await (await fetch(`${nodeA.baseUrl}/api/admin/status`, { headers: authHeaders })).json()) as {
      isFounder: boolean;
      founderLocked: boolean;
      founderExists: boolean;
    };
    assert.equal(sealedAdminStatus.isFounder, true);
    assert.equal(sealedAdminStatus.founderLocked, true);
    assert.equal(sealedAdminStatus.founderExists, true);
    assert.throws(
      () => nodeA.instance.store.db.prepare("DELETE FROM system_config WHERE key = 'founder_passcode_hash'").run(),
      /founder_passcode_hash cannot be deleted/i
    );
  } finally {
    if (prevAllowLocal === undefined) delete process.env.AWENET_ALLOW_LOCAL_PEERS;
    else process.env.AWENET_ALLOW_LOCAL_PEERS = prevAllowLocal;
    if (prevTurnUrl === undefined) delete process.env.TURN_URL;
    else process.env.TURN_URL = prevTurnUrl;
    if (prevTurnUser === undefined) delete process.env.TURN_USERNAME;
    else process.env.TURN_USERNAME = prevTurnUser;
    if (prevTurnCred === undefined) delete process.env.TURN_CREDENTIAL;
    else process.env.TURN_CREDENTIAL = prevTurnCred;

    await nodeA.cleanup();
    await nodeB.cleanup();
  }
});
