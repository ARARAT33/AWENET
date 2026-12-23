import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import WebSocket from "ws";
import { createAwenetServer, type AwenetServerInstance } from "../server";
import { computeAweIdFromJwk, sha256Hex } from "../server/crypto";

function createTestKeypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const publicKeyJwk = publicKey.export({ format: "jwk" }) as JsonWebKey;
  const { aweId } = computeAweIdFromJwk(publicKeyJwk);
  const sign = (message: string) =>
    crypto.sign(null, Buffer.from(message, "utf8"), privateKey).toString("base64");
  return { aweId, publicKeyJwk, sign, algorithm: "Ed25519" as const };
}

async function startTempServer(dbPath?: string, uploadsDir?: string): Promise<{
  srv: AwenetServerInstance;
  baseUrl: string;
  wsUrl: string;
  dir: string;
}> {
  const dir = dbPath ? path.dirname(dbPath) : fs.mkdtempSync(path.join(os.tmpdir(), "awenet-test-"));
  const dbFile = dbPath || path.join(dir, "test.sqlite3");
  const uploads = uploadsDir || path.join(dir, "uploads");
  const srv = createAwenetServer({ dbPath: dbFile, uploadsDir: uploads });
  await new Promise<void>(resolve => srv.httpServer.listen(0, "127.0.0.1", resolve));
  const addr = srv.httpServer.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return {
    srv,
    baseUrl: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}/ws`,
    dir
  };
}

async function api(baseUrl: string, method: string, route: string, body?: unknown, token?: string) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json: json as Record<string, unknown> };
}

async function registerUser(baseUrl: string, alias: string) {
  const kp = createTestKeypair();
  const ch = await api(baseUrl, "POST", "/api/auth/challenge", { aweId: kp.aweId, purpose: "register" });
  assert.equal(ch.status, 200);
  const sig = kp.sign(String(ch.json.transcript));
  const reg = await api(baseUrl, "POST", "/api/auth/register", {
    algorithm: kp.algorithm,
    publicKeyJwk: kp.publicKeyJwk,
    alias,
    deviceLabel: `${alias} Laptop`,
    devicePlatform: "Linux",
    nonce: ch.json.nonce,
    signature: sig
  });
  assert.equal(reg.status, 201);
  return { kp, token: String(reg.json.token), identity: reg.json.identity as Record<string, unknown> };
}

test("AWENET full-stack end-to-end verification (DB, Auth, Double-Entry Ledger, Nodes, WS, Apps, RBAC)", async () => {
  const { srv, baseUrl, wsUrl, dir } = await startTempServer();
  const dbPath = srv.store.dbPath;
  const uploadsDir = srv.store.uploadsDir;

  try {
    // 1. Clean database starts with ZERO fake users, nodes, transactions, messages, apps, or sites
    const health = await api(baseUrl, "GET", "/api/health");
    assert.equal(health.status, 200);
    const counts = health.json.counts as Record<string, number>;
    assert.equal(counts.identities, 0);
    assert.equal(counts.nodes, 0);
    assert.equal(counts.messages, 0);
    assert.equal(counts.ledgerEntries, 0);
    assert.equal(counts.apps, 0);
    assert.equal(counts.sites, 0);

    // 2. Protected route rejects unauthenticated calls
    const unauth = await api(baseUrl, "GET", "/api/wallet");
    assert.equal(unauth.status, 401);

    // 3. Register two real Ed25519 users (no email required)
    const alice = await registerUser(baseUrl, "Alice");
    const bob = await registerUser(baseUrl, "Bob");
    assert.notEqual(alice.kp.aweId, bob.kp.aweId);

    // Reject forged signature on login
    const badCh = await api(baseUrl, "POST", "/api/auth/challenge", { aweId: alice.kp.aweId, purpose: "login" });
    const badLogin = await api(baseUrl, "POST", "/api/auth/login", {
      aweId: alice.kp.aweId,
      nonce: badCh.json.nonce,
      signature: bob.kp.sign(String(badCh.json.transcript))
    });
    assert.equal(badLogin.status, 401);

    // Valid challenge-response login works
    const goodCh = await api(baseUrl, "POST", "/api/auth/challenge", { aweId: alice.kp.aweId, purpose: "login" });
    const goodLogin = await api(baseUrl, "POST", "/api/auth/login", {
      aweId: alice.kp.aweId,
      nonce: goodCh.json.nonce,
      signature: alice.kp.sign(String(goodCh.json.transcript))
    });
    assert.equal(goodLogin.status, 200);

    // 4. Register real 2NODE nodes & connect them
    const aliceNode = await api(
      baseUrl,
      "POST",
      "/api/nodes/register",
      {
        clusterName: "Alice Workstation",
        protocol: "WebSocket",
        cpuCores: 8,
        gpuPercent: 50,
        ramGb: 16,
        storageGb: 100,
        bandwidthMbps: 100,
        priceCpuMinor: 500
      },
      alice.token
    );
    assert.equal(aliceNode.status, 201);
    const aliceNodeId = String(aliceNode.json.nodeId);

    const bobNode = await api(
      baseUrl,
      "POST",
      "/api/nodes/register",
      {
        clusterName: "Bob Node",
        protocol: "WebRTC",
        cpuCores: 4,
        gpuPercent: 20,
        ramGb: 8,
        storageGb: 50,
        bandwidthMbps: 80
      },
      bob.token
    );
    assert.equal(bobNode.status, 201);
    const bobNodeId = String(bobNode.json.nodeId);

    const conn = await api(
      baseUrl,
      "POST",
      "/api/nodes/connect",
      { fromNodeId: aliceNodeId, toNodeId: bobNodeId, transport: "webrtc", latencyMs: 22 },
      alice.token
    );
    assert.equal(conn.status, 201);

    // NODESMAP exposes NO personal alias/bio
    const nodesRes = await api(baseUrl, "GET", "/api/nodes", undefined, bob.token);
    assert.equal((nodesRes.json.nodes as unknown[]).length, 2);
    assert.equal("ownerAlias" in ((nodesRes.json.nodes as Array<Record<string, unknown>>)[0]), false);

    // 5. Server-verified compute proof -> double-entry reward credit
    const proofCh = await api(baseUrl, "POST", "/api/resources/challenge", { nodeId: aliceNodeId }, alice.token);
    assert.equal(proofCh.status, 200);

    // Reject forged proof hash
    const forged = await api(
      baseUrl,
      "POST",
      "/api/resources/submit-proof",
      { nonce: proofCh.json.nonce, proofHash: "a".repeat(64) },
      alice.token
    );
    assert.equal(forged.status, 400);

    // Compute exact deterministic SHA-256 proof
    let digest = String(proofCh.json.seedInput);
    const rounds = Number(proofCh.json.rounds);
    for (let i = 0; i < rounds; i++) digest = sha256Hex(`${digest}:${i}`);
    const proofOk = await api(
      baseUrl,
      "POST",
      "/api/resources/submit-proof",
      { nonce: proofCh.json.nonce, proofHash: digest },
      alice.token
    );
    assert.equal(proofOk.status, 201);
    assert.equal(proofOk.json.verified, true);
    const rewardAmount = Number(proofOk.json.reward);
    assert.ok(rewardAmount > 0);

    // Replay same proof nonce -> rejected!
    const replay = await api(
      baseUrl,
      "POST",
      "/api/resources/submit-proof",
      { nonce: proofCh.json.nonce, proofHash: digest },
      alice.token
    );
    assert.equal(replay.status, 401);

    // 6. Atomic double-entry transfer + overdraft block + idempotency
    const overdraft = await api(
      baseUrl,
      "POST",
      "/api/wallet/transfer",
      { toAweId: bob.kp.aweId, amount: 999999, idempotencyKey: "tx-overdraft-1" },
      alice.token
    );
    assert.equal(overdraft.status, 409);

    const tx1 = await api(
      baseUrl,
      "POST",
      "/api/wallet/transfer",
      { toAweId: bob.kp.aweId, amount: 0.5, memo: "Payment 1", idempotencyKey: "tx-alice-bob-001" },
      alice.token
    );
    assert.equal(tx1.status, 201);

    // Duplicate idempotency key does NOT double spend
    const tx1Dup = await api(
      baseUrl,
      "POST",
      "/api/wallet/transfer",
      { toAweId: bob.kp.aweId, amount: 0.5, memo: "Payment 1", idempotencyKey: "tx-alice-bob-001" },
      alice.token
    );
    assert.equal(tx1Dup.status, 200);
    assert.equal((tx1Dup.json.entry as Record<string, unknown>).duplicate, true);

    const bobWallet = await api(baseUrl, "GET", "/api/wallet", undefined, bob.token);
    // 0.500 ONE transfer minus 1.5% ONEBANK fee (7 minor) = 0.493 ONE
    assert.equal(bobWallet.json.balance, 0.493);

    const ledgerCheck = await api(baseUrl, "GET", "/api/ledger/verify", undefined, alice.token);
    assert.equal(ledgerCheck.json.valid, true);
    assert.equal(ledgerCheck.json.checkedEntries, 2);

    // 7. Real WebSocket Messenger delivery + persistence
    const chRes = await api(
      baseUrl,
      "POST",
      "/api/channels",
      { name: "engineering", kind: "group", description: "Core network engineering" },
      alice.token
    );
    assert.equal(chRes.status, 201);
    const channelId = String((chRes.json.channel as Record<string, unknown>).id);

    const wsReceived = new Promise<Record<string, unknown>>((resolve, reject) => {
      const ws = new WebSocket(`${wsUrl}?token=${encodeURIComponent(bob.token)}`);
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error("WebSocket message timeout"));
      }, 4000);
      ws.on("message", raw => {
        const msg = JSON.parse(String(raw)) as { event: string; data: Record<string, unknown> };
        if (msg.event === "message:created") {
          clearTimeout(timer);
          ws.close();
          resolve(msg.data);
        }
      });
    });

    await new Promise(r => setTimeout(r, 150));
    const ts = Date.now();
    const body = "Hello Bob via real SQLite + WebSocket!";
    const sig = alice.kp.sign(`${channelId}|${alice.kp.aweId}|${body}|${ts}`);
    const sendRes = await api(
      baseUrl,
      "POST",
      `/api/channels/${channelId}/messages`,
      { body, timestamp: ts, signature: sig },
      alice.token
    );
    assert.equal(sendRes.status, 201);
    const liveEvent = await wsReceived;
    assert.equal(liveEvent.body, body);
    assert.equal(liveEvent.verified, true);

    // 8. Real File Upload + SHA-256 CID verification
    const fileContent = Buffer.from("AWENET verified file content", "utf8");
    const upload = await api(
      baseUrl,
      "POST",
      "/api/files",
      { name: "notes.txt", mimeType: "text/plain", contentBase64: fileContent.toString("base64") },
      alice.token
    );
    assert.equal(upload.status, 201);
    const fileId = String((upload.json.file as Record<string, unknown>).id);
    const verifyFile = await api(baseUrl, "GET", `/api/files/${fileId}/verify`, undefined, alice.token);
    assert.equal(verifyFile.json.valid, true);

    // 9. App Store publish -> install -> rate -> report
    const appRes = await api(
      baseUrl,
      "POST",
      "/api/apps",
      {
        name: "Mesh Monitor",
        category: "Development",
        description: "Inspects real node metrics across AWENET.",
        version: "1.0.0",
        price: 0,
        launchType: "awe",
        launchTarget: "monitor.awe",
        permissions: ["nodes.read"]
      },
      alice.token
    );
    assert.equal(appRes.status, 201);
    const appId = String(appRes.json.id);

    const install = await api(baseUrl, "POST", `/api/apps/${appId}/install`, {}, bob.token);
    assert.equal(install.status, 200);
    const rate = await api(baseUrl, "POST", `/api/apps/${appId}/rate`, { rating: 5, comment: "Solid" }, bob.token);
    assert.equal(rate.status, 200);
    const report = await api(baseUrl, "POST", `/api/apps/${appId}/report`, { reason: "Test moderation check" }, bob.token);
    assert.equal(report.status, 201);

    // 10. Founder RBAC: non-founder strictly blocked (403)
    const blocked = await api(baseUrl, "GET", "/api/admin/overview", undefined, alice.token);
    assert.equal(blocked.status, 403);

    const claim = await api(baseUrl, "POST", "/api/admin/claim-founder", { passcode: "FounderSecret99!" }, alice.token);
    assert.equal(claim.status, 200);
    assert.equal(claim.json.firstClaim, true);
    assert.equal(claim.json.founderLocked, true);

    const adminStatus = await api(baseUrl, "GET", "/api/admin/status", undefined, bob.token);
    assert.equal(adminStatus.status, 200);
    assert.equal(adminStatus.json.founderLocked, true);
    assert.equal(adminStatus.json.lockedFounderAweId, alice.kp.aweId);

    // Bob cannot steal Founder role even with the original passcode once permanently locked
    const stealAttempt = await api(baseUrl, "POST", "/api/admin/claim-founder", { passcode: "WrongPass123" }, bob.token);
    assert.equal(stealAttempt.status, 403);
    assert.equal(stealAttempt.json.error, "founder_locked");

    const stealSamePass = await api(baseUrl, "POST", "/api/admin/claim-founder", { passcode: "FounderSecret99!" }, bob.token);
    assert.equal(stealSamePass.status, 403);
    assert.equal(stealSamePass.json.error, "founder_locked");

    // Locked Founder cannot be suspended
    const suspendFounder = await api(
      baseUrl,
      "PATCH",
      `/api/admin/users/${encodeURIComponent(alice.kp.aweId)}`,
      { status: "suspended" },
      alice.token
    );
    assert.equal(suspendFounder.status, 403);
    assert.equal(suspendFounder.json.error, "founder_immutable");

    // Alice (verified Founder) updates protocol config
    const cfgUpdate = await api(baseUrl, "PUT", "/api/admin/config", { baseRewardMinor: 1500 }, alice.token);
    assert.equal(cfgUpdate.status, 200);
    assert.equal((cfgUpdate.json.config as Record<string, unknown>).baseRewardMinor, 1500);

    // 10b. Turn 6 Features E2E Verification
    // .netskl + optional passcode
    const issued = await api(baseUrl, "POST", "/api/auth/netskl-issued", {}, alice.token);
    assert.equal(issued.status, 200);
    const setPc = await api(baseUrl, "PUT", "/api/auth/passcode", { passcode: "4321" }, alice.token);
    assert.equal(setPc.status, 200);
    const okPc = await api(baseUrl, "POST", "/api/auth/passcode/verify", { passcode: "4321" }, alice.token);
    assert.equal(okPc.status, 200);
    const badPc = await api(baseUrl, "POST", "/api/auth/passcode/verify", { passcode: "9999" }, alice.token);
    assert.equal(badPc.status, 403);

    // Public admin status leaks no AWE-IDs
    const pubStatus = await api(baseUrl, "GET", "/api/auth/public-status");
    assert.equal(pubStatus.status, 200);
    assert.equal(pubStatus.json.founderLocked, true);
    assert.equal("lockedFounderAweId" in pubStatus.json, false);

    // Passcode login by alias works & returns valid session token
    const pcLoginOk = await api(baseUrl, "POST", "/api/auth/passcode/login", { identifier: "alice", passcode: "4321" });
    assert.equal(pcLoginOk.status, 200);
    assert.ok(String(pcLoginOk.json.token).length > 10);

    // Brute-force lockout on repeated wrong passcode attempts
    for (let i = 0; i < 5; i++) {
      const fail = await api(baseUrl, "POST", "/api/auth/passcode/login", { identifier: "bob", passcode: "wrong" });
      assert.equal(fail.status, 401);
    }
    const lockedOut = await api(baseUrl, "POST", "/api/auth/passcode/login", { identifier: "bob", passcode: "wrong" });
    assert.equal(lockedOut.status, 429);

    // Zero-loss persistence & Founder-only SQLite snapshots
    const persistRes = await api(baseUrl, "GET", "/api/system/persistence", undefined, alice.token);
    assert.equal(persistRes.status, 200);
    assert.equal(persistRes.json.integrityOk, true);
    assert.equal(persistRes.json.zeroLossMigrations, true);

    const bobBackupBlocked = await api(baseUrl, "POST", "/api/admin/backups", { label: "steal" }, bob.token);
    assert.equal(bobBackupBlocked.status, 403);

    const snapCreate = await api(baseUrl, "POST", "/api/admin/backups", { label: "e2e" }, alice.token);
    assert.equal(snapCreate.status, 201);
    const snapName = String((snapCreate.json.backup as Record<string, unknown>).name);

    const snapList = await api(baseUrl, "GET", "/api/admin/backups", undefined, alice.token);
    assert.equal(snapList.status, 200);
    assert.ok((snapList.json.backups as unknown[]).length >= 1);

    const snapBadPath = await api(baseUrl, "GET", "/api/admin/backups/..%2F..%2Fetc%2Fpasswd/download", undefined, alice.token);
    assert.equal(snapBadPath.status, 404);

    const snapDl = await fetch(`${baseUrl}/api/admin/backups/${encodeURIComponent(snapName)}/download`, {
      headers: { authorization: `Bearer ${alice.token}` }
    });
    assert.equal(snapDl.status, 200);
    const snapBuf = Buffer.from(await snapDl.arrayBuffer());
    assert.equal(snapBuf.subarray(0, 15).toString("utf8"), "SQLite format 3");

    // SSRF protection on browser probe
    const ssrf1 = await api(baseUrl, "GET", `/api/browser/probe?url=${encodeURIComponent("http://127.0.0.1:3000")}`, undefined, alice.token);
    assert.equal(ssrf1.status, 403);
    const ssrf2 = await api(baseUrl, "GET", `/api/browser/probe?url=${encodeURIComponent("http://169.254.169.254/latest/meta-data/")}`, undefined, alice.token);
    assert.equal(ssrf2.status, 403);

    // Node Dash aggregate stats
    const nodeStats = await api(baseUrl, "GET", "/api/nodes/stats", undefined, bob.token);
    assert.equal(nodeStats.status, 200);
    assert.equal(nodeStats.json.totalNodes, 2);
    assert.equal(nodeStats.json.totalCpu, 12);

    // Teams create + invite member
    const teamRes = await api(baseUrl, "POST", "/api/teams", { name: "Core Builders", description: "Main dev team" }, alice.token);
    assert.equal(teamRes.status, 201);
    const teamId = String(teamRes.json.id);
    const inviteRes = await api(baseUrl, "POST", `/api/teams/${teamId}/members`, { aweId: bob.kp.aweId, role: "maintainer" }, alice.token);
    assert.equal(inviteRes.status, 200);

    // App edit
    const editApp = await api(baseUrl, "PATCH", `/api/apps/${appId}`, { version: "1.1.0" }, alice.token);
    assert.equal(editApp.status, 200);

    // Store / Marketplace publish + buy (routes fee to ONEBANK acct_fees!)
    const lstRes = await api(
      baseUrl,
      "POST",
      "/api/market/listings",
      { title: "Theme Pack", description: "Obsidian UI kit", category: "Digital", itemType: "digital", price: 0.2, stock: 2 },
      bob.token
    );
    assert.equal(lstRes.status, 201);
    const lstId = String(lstRes.json.id);
    const buyRes = await api(baseUrl, "POST", `/api/market/listings/${lstId}/buy`, { quantity: 1 }, alice.token);
    assert.equal(buyRes.status, 201);
    assert.ok(Number(buyRes.json.fee) > 0);

    // Bounty publish -> Bob submits -> Alice (Founder) approves -> Treasury pays Bob
    const bntRes = await api(
      baseUrl,
      "POST",
      "/api/admin/bounties",
      { title: "Translate UI", description: "Translate browser strings", reward: 2, maxWinners: 1 },
      alice.token
    );
    assert.equal(bntRes.status, 201);
    const bntId = String(bntRes.json.id);
    const subRes = await api(baseUrl, "POST", `/api/bounties/${bntId}/submit`, { proofText: "PR #12 merged" }, bob.token);
    assert.equal(subRes.status, 201);
    const subId = String(subRes.json.id);
    const revRes = await api(baseUrl, "POST", `/api/admin/bounties/submissions/${subId}/review`, { decision: "approved" }, alice.token);
    assert.equal(revRes.status, 200);

    // ONEBANK exchange rates & economy overview
    const rateRes = await api(
      baseUrl,
      "PUT",
      "/api/admin/rates",
      { rates: [{ symbol: "USD", ratePerOnecoin: 1.25 }, { symbol: "XAU", ratePerOnecoin: 0.0005 }] },
      alice.token
    );
    assert.equal(rateRes.status, 200);
    const econ = await api(baseUrl, "GET", "/api/economy/overview", undefined, bob.token);
    assert.equal(econ.status, 200);
    assert.ok(Number(econ.json.onebankFeeRevenue) > 0);
    assert.equal(econ.json.marketplaceOrders, 1);

    // Network rules & appearance
    const ruleRes = await api(baseUrl, "POST", "/api/admin/rules", { title: "No Spam", body: "Keep network channels clean.", category: "Community" }, alice.token);
    assert.equal(ruleRes.status, 201);
    const rulesList = await api(baseUrl, "GET", "/api/rules", undefined, bob.token);
    assert.equal((rulesList.json.rules as unknown[]).length, 1);
    const appCfg = await api(baseUrl, "PUT", "/api/admin/appearance", { defaultTheme: "light", announcement: "Welcome!" }, alice.token);
    assert.equal(appCfg.status, 200);

    // Exclusive Single-Admin RBAC: only Founder may use admin/staff endpoints; secondary admins/staff rejected
    const aiBlocked = await api(baseUrl, "POST", "/api/admin/ai", { prompt: "Status?" }, bob.token);
    assert.equal(aiBlocked.status, 403);
    const staffAdd = await api(baseUrl, "POST", "/api/admin/staff", { aweId: bob.kp.aweId, title: "Steward", permissions: ["manage_rules"] }, alice.token);
    assert.equal(staffAdd.status, 403);
    assert.equal(staffAdd.json.error, "single_admin_only");
    const nonFounderRule = await api(baseUrl, "POST", "/api/admin/rules", { title: "Node Ethics", body: "Honest uptime reporting.", category: "Nodes" }, bob.token);
    assert.equal(nonFounderRule.status, 403);
    const nonFounderBounty = await api(baseUrl, "POST", "/api/admin/bounties", { title: "Unauthorized", description: "Should be blocked", reward: 1 }, bob.token);
    assert.equal(nonFounderBounty.status, 403);
    const nonFounderRates = await api(baseUrl, "PUT", "/api/admin/rates", { rates: [{ symbol: "USD", ratePerOnecoin: 999 }] }, bob.token);
    assert.equal(nonFounderRates.status, 403);

    // 11. Restart server & confirm FULL SQLite persistence!
    await srv.close();
    const restarted = await startTempServer(dbPath, uploadsDir);
    try {
      const msgs = await api(restarted.baseUrl, "GET", `/api/channels/${channelId}/messages`, undefined, bob.token);
      assert.equal((msgs.json.messages as unknown[]).length, 1);
      const bobWalletAfter = await api(restarted.baseUrl, "GET", "/api/wallet", undefined, bob.token);
      // 0.493 (transfer) + 0.197 (store sale net of 1.5% fee: 200 - 3 = 197) + 2.000 (bounty) = 2.690
      assert.equal(bobWalletAfter.json.balance, 2.69);
      const founderOverview = await api(restarted.baseUrl, "GET", "/api/admin/overview", undefined, alice.token);
      assert.equal(founderOverview.status, 200);
      assert.equal((founderOverview.json.ledgerIntegrity as Record<string, unknown>).valid, true);

      // 12. Turn 7 E2E Verification
      // 12a. Permanent Founder UID (ararat33) + editable 8–10 char unique UID + lookup
      const badUid = await api(restarted.baseUrl, "PATCH", "/api/identities/uid", { uid: "abc" }, bob.token);
      assert.equal(badUid.status, 400);
      const founderLockedUid = await api(restarted.baseUrl, "PATCH", "/api/identities/uid", { uid: "ararat99" }, alice.token);
      assert.equal(founderLockedUid.status, 403);
      const lookupFounderUid = await api(restarted.baseUrl, "GET", "/api/identities/by-uid/ararat33", undefined, bob.token);
      assert.equal(lookupFounderUid.status, 200);
      assert.equal((lookupFounderUid.json.identity as Record<string, unknown>).aweId, alice.kp.aweId);

      const editUid = await api(restarted.baseUrl, "PATCH", "/api/identities/uid", { uid: "ararat99" }, bob.token);
      assert.equal(editUid.status, 200);
      assert.equal(editUid.json.uid, "ararat99");
      const stealArarat33 = await api(restarted.baseUrl, "PATCH", "/api/identities/uid", { uid: "ararat33" }, bob.token);
      assert.equal(stealArarat33.status, 403);
      const lookupUid = await api(restarted.baseUrl, "GET", "/api/identities/by-uid/ararat99", undefined, alice.token);
      assert.equal(lookupUid.status, 200);
      assert.equal((lookupUid.json.identity as Record<string, unknown>).aweId, bob.kp.aweId);

      // 12b. AWENET-only TLDs & external ICANN TLD blocking
      const tldList = await api(restarted.baseUrl, "GET", "/api/tlds", undefined, alice.token);
      assert.equal(tldList.status, 200);
      assert.ok((tldList.json.allowed as unknown[]).length >= 10);
      const blockedCom = await api(
        restarted.baseUrl,
        "POST",
        "/api/sites",
        { domain: "forbidden.com", title: "Bad", html: "<h1>No</h1>" },
        alice.token
      );
      assert.equal(blockedCom.status, 400);
      assert.equal(blockedCom.json.error, "external_tld_blocked");

      // 12c. File-upload bundle publish + AWE-ID sign-in bridge + multi-node replication + node-drop survival + heal
      const siteHtml = Buffer.from("<!doctype html><html><head><title>Portal</title></head><body><h1>Hello Mesh</h1></body></html>", "utf8");
      const pubRes = await api(
        restarted.baseUrl,
        "POST",
        "/api/publish/bundle",
        {
          targetType: "site",
          name: "portal",
          tld: "netx",
          title: "Portal NetX",
          aweidAuthEnabled: true,
          files: [{ name: "index.html", mimeType: "text/html", contentBase64: siteHtml.toString("base64") }]
        },
        alice.token
      );
      assert.equal(pubRes.status, 201);
      assert.equal(pubRes.json.domain, "portal.netx");
      assert.equal(pubRes.json.aweidAuthEnabled, true);
      const publishedCid = String(pubRes.json.entryCid);

      // Confirm window.AWENET_AUTH bridge injected
      const sitesAfter = await api(restarted.baseUrl, "GET", "/api/sites?q=portal.netx", undefined, bob.token);
      const portalSite = (sitesAfter.json.sites as Array<Record<string, unknown>>).find(s => s.domain === "portal.netx");
      assert.ok(portalSite);
      assert.ok(String(portalSite.html).includes("window.AWENET_AUTH"));

      // Take Alice's node offline -> object must STILL be available via surviving replicas + mirror!
      const nodesNow = await api(restarted.baseUrl, "GET", "/api/nodes", undefined, alice.token);
      const nodeList = nodesNow.json.nodes as Array<{ nodeId: string; isMine: boolean }>;
      const aliceNode = nodeList.find(n => n.isMine)!;
      const bobNode = nodeList.find(n => !n.isMine)!;
      await api(restarted.baseUrl, "POST", `/api/nodes/${aliceNode.nodeId}/status`, { status: "offline" }, alice.token);
      const avail = await api(
        restarted.baseUrl,
        "GET",
        `/api/network/objects/${encodeURIComponent(publishedCid)}/availability`,
        undefined,
        bob.token
      );
      assert.equal(avail.status, 200);
      assert.equal(avail.json.available, true);
      const healRes = await api(
        restarted.baseUrl,
        "POST",
        `/api/network/objects/${encodeURIComponent(publishedCid)}/heal`,
        {},
        bob.token
      );
      assert.equal(healRes.status, 200);
      assert.equal(healRes.json.healed, true);
      // Bring Alice's node back online for hierarchy tests
      await api(restarted.baseUrl, "POST", `/api/nodes/${aliceNode.nodeId}/status`, { status: "online" }, alice.token);

      // 12d. Infrastructure Hierarchy: 2+ nodes -> DC, 2+ DCs -> DGroup, 2+ DGroups -> Center
      const badDc = await api(
        restarted.baseUrl,
        "POST",
        "/api/infra/clusters",
        { name: "SoloDC", kind: "datacenter", memberIds: [aliceNode.nodeId] },
        alice.token
      );
      assert.equal(badDc.status, 400);
      assert.equal(badDc.json.error, "min_two_nodes");

      const dc1 = await api(
        restarted.baseUrl,
        "POST",
        "/api/infra/clusters",
        { name: "DC-Alpha", kind: "datacenter", memberIds: [aliceNode.nodeId, bobNode.nodeId] },
        alice.token
      );
      assert.equal(dc1.status, 201);
      const dc2 = await api(
        restarted.baseUrl,
        "POST",
        "/api/infra/clusters",
        { name: "DC-Beta", kind: "datacenter", memberIds: [aliceNode.nodeId, bobNode.nodeId] },
        bob.token
      );
      assert.equal(dc2.status, 201);

      const badDg = await api(
        restarted.baseUrl,
        "POST",
        "/api/infra/clusters",
        { name: "SoloDG", kind: "dgroup", memberIds: [String((dc1.json.cluster as Record<string, unknown>).id)] },
        alice.token
      );
      assert.equal(badDg.status, 400);
      assert.equal(badDg.json.error, "min_two_datacenters");

      const dg1 = await api(
        restarted.baseUrl,
        "POST",
        "/api/infra/clusters",
        {
          name: "DG-East",
          kind: "dgroup",
          memberIds: [
            String((dc1.json.cluster as Record<string, unknown>).id),
            String((dc2.json.cluster as Record<string, unknown>).id)
          ]
        },
        alice.token
      );
      assert.equal(dg1.status, 201);
      const dg2 = await api(
        restarted.baseUrl,
        "POST",
        "/api/infra/clusters",
        {
          name: "DG-West",
          kind: "dgroup",
          memberIds: [
            String((dc1.json.cluster as Record<string, unknown>).id),
            String((dc2.json.cluster as Record<string, unknown>).id)
          ]
        },
        bob.token
      );
      assert.equal(dg2.status, 201);

      const badCtr = await api(
        restarted.baseUrl,
        "POST",
        "/api/infra/clusters",
        { name: "SoloCtr", kind: "center", memberIds: [String((dg1.json.cluster as Record<string, unknown>).id)] },
        alice.token
      );
      assert.equal(badCtr.status, 400);
      assert.equal(badCtr.json.error, "min_two_dgroups");

      const ctr = await api(
        restarted.baseUrl,
        "POST",
        "/api/infra/clusters",
        {
          name: "Center-One",
          kind: "center",
          memberIds: [
            String((dg1.json.cluster as Record<string, unknown>).id),
            String((dg2.json.cluster as Record<string, unknown>).id)
          ]
        },
        alice.token
      );
      assert.equal(ctr.status, 201);
      assert.ok(Number((ctr.json.cluster as Record<string, unknown>).cpuCores) > 0);

      // 12e. Decontrol Cloud Net deploy + metered usage billing + overview/resize/migrate/config/env/events/buckets/CSV
      const bobBeforeCloud = Number((await api(restarted.baseUrl, "GET", "/api/wallet", undefined, bob.token)).json.balanceMinor);
      const instRes = await api(
        restarted.baseUrl,
        "POST",
        "/api/cloud/instances",
        { name: "compute-a", kind: "compute", plan: "micro", hostNodeId: bobNode.nodeId },
        alice.token
      );
      assert.equal(instRes.status, 201);
      const instId = String((instRes.json.instance as Record<string, unknown>).id);
      const meterRes = await api(restarted.baseUrl, "POST", `/api/cloud/instances/${instId}/meter`, { units: 2 }, alice.token);
      assert.equal(meterRes.status, 201);
      const bobAfterCloud = Number((await api(restarted.baseUrl, "GET", "/api/wallet", undefined, bob.token)).json.balanceMinor);
      assert.ok(bobAfterCloud > bobBeforeCloud);
      assert.ok(Number(meterRes.json.feeMinor) > 0);

      const overviewRes = await api(restarted.baseUrl, "GET", "/api/cloud/overview", undefined, alice.token);
      assert.equal(overviewRes.status, 200);
      assert.ok(Number(overviewRes.json.totalCpuCores) > 0);

      const resizeRes = await api(restarted.baseUrl, "POST", `/api/cloud/instances/${instId}/resize`, { plan: "standard" }, alice.token);
      assert.equal(resizeRes.status, 200);
      assert.equal(resizeRes.json.plan, "standard");

      const migrateRes = await api(restarted.baseUrl, "POST", `/api/cloud/instances/${instId}/migrate`, { targetNodeId: aliceNode.nodeId }, alice.token);
      assert.equal(migrateRes.status, 200);
      assert.equal(migrateRes.json.hostNodeId, aliceNode.nodeId);

      // External ICANN domain blocked on Cloud customDomain
      const badCloudDom = await api(restarted.baseUrl, "PATCH", `/api/cloud/instances/${instId}/config`, { customDomain: "bad.com" }, alice.token);
      assert.equal(badCloudDom.status, 400);

      // Valid AWENET domain + autoscale + AES-256-GCM encrypted env vars
      const cfgCloud = await api(
        restarted.baseUrl,
        "PATCH",
        `/api/cloud/instances/${instId}/config`,
        { customDomain: "api.netx", autoscaleEnabled: true, envVars: { APP_SECRET: "mesh-top-secret-42" } },
        alice.token
      );
      assert.equal(cfgCloud.status, 200);
      assert.equal(cfgCloud.json.customDomain, "api.netx");
      assert.equal(cfgCloud.json.hasEnvVars, true);

      // Non-owner cannot read encrypted env vars
      const bobEnvBlocked = await api(restarted.baseUrl, "GET", `/api/cloud/instances/${instId}/env`, undefined, bob.token);
      assert.equal(bobEnvBlocked.status, 403);
      const aliceEnvOk = await api(restarted.baseUrl, "GET", `/api/cloud/instances/${instId}/env`, undefined, alice.token);
      assert.equal(aliceEnvOk.status, 200);
      assert.equal((aliceEnvOk.json.envVars as Record<string, string>).APP_SECRET, "mesh-top-secret-42");

      const eventsRes = await api(restarted.baseUrl, "GET", `/api/cloud/instances/${instId}/events`, undefined, alice.token);
      assert.equal(eventsRes.status, 200);
      assert.ok((eventsRes.json.events as unknown[]).length >= 3);

      // Replicated object bucket upload -> list -> download -> delete
      const objBody = Buffer.from("decontrol-cloud-bucket-payload", "utf8");
      const upObj = await api(
        restarted.baseUrl,
        "POST",
        `/api/cloud/instances/${instId}/objects`,
        { name: "backups/db.txt", mimeType: "text/plain", contentBase64: objBody.toString("base64") },
        alice.token
      );
      assert.equal(upObj.status, 201);
      const objId = String((upObj.json.object as Record<string, unknown>).id);
      const listObj = await api(restarted.baseUrl, "GET", `/api/cloud/instances/${instId}/objects`, undefined, alice.token);
      assert.equal(listObj.status, 200);
      assert.equal((listObj.json.objects as unknown[]).length, 1);

      const dlObjRes = await fetch(`${restarted.baseUrl}/api/cloud/instances/${instId}/objects/${objId}/download`, {
        headers: { authorization: `Bearer ${alice.token}` }
      });
      assert.equal(dlObjRes.status, 200);
      assert.equal(await dlObjRes.text(), "decontrol-cloud-bucket-payload");

      const delObj = await api(restarted.baseUrl, "DELETE", `/api/cloud/instances/${instId}/objects/${objId}`, undefined, alice.token);
      assert.equal(delObj.status, 200);

      const csvRes = await fetch(`${restarted.baseUrl}/api/cloud/billing/export`, {
        headers: { authorization: `Bearer ${alice.token}` }
      });
      assert.equal(csvRes.status, 200);
      assert.ok(String(csvRes.headers.get("content-type")).includes("text/csv"));
      assert.ok((await csvRes.text()).includes("meter_id,instance,role"));

      // 12f. WORKS program: regular user blocked from network treasury (403); user escrow payout + refund work
      const blockedNetTask = await api(
        restarted.baseUrl,
        "POST",
        "/api/works",
        { title: "Steal Treasury", description: "Should be blocked", reward: 10, fundingSource: "network" },
        bob.token
      );
      assert.equal(blockedNetTask.status, 403);

      const userTask = await api(
        restarted.baseUrl,
        "POST",
        "/api/works",
        { title: "Build Landing", description: "Design simple card", reward: 0.5, fundingSource: "user" },
        bob.token
      );
      assert.equal(userTask.status, 201);
      const wtId = String(userTask.json.id);
      const aliceBeforeWork = Number((await api(restarted.baseUrl, "GET", "/api/wallet", undefined, alice.token)).json.balanceMinor);
      const submitWork = await api(restarted.baseUrl, "POST", `/api/works/${wtId}/submit`, { submissionText: "Delivered landing.netx" }, alice.token);
      assert.equal(submitWork.status, 200);
      const approveWork = await api(restarted.baseUrl, "POST", `/api/works/${wtId}/approve`, {}, bob.token);
      assert.equal(approveWork.status, 200);
      const aliceAfterWork = Number((await api(restarted.baseUrl, "GET", "/api/wallet", undefined, alice.token)).json.balanceMinor);
      assert.equal(aliceAfterWork - aliceBeforeWork, 500);

      // Cancel & refund user-funded task
      const bobBeforeRefund = Number((await api(restarted.baseUrl, "GET", "/api/wallet", undefined, bob.token)).json.balanceMinor);
      const cancelTask = await api(
        restarted.baseUrl,
        "POST",
        "/api/works",
        { title: "Cancelled Task", description: "Refund check", reward: 0.25, fundingSource: "user" },
        bob.token
      );
      assert.equal(cancelTask.status, 201);
      const cancelRes = await api(restarted.baseUrl, "POST", `/api/works/${String(cancelTask.json.id)}/cancel`, {}, bob.token);
      assert.equal(cancelRes.status, 200);
      const bobAfterRefund = Number((await api(restarted.baseUrl, "GET", "/api/wallet", undefined, bob.token)).json.balanceMinor);
      assert.equal(bobAfterRefund, bobBeforeRefund);

      // Final double-entry ledger integrity check across ALL Turn 1–7 entries!
      const finalIntegrity = await api(restarted.baseUrl, "GET", "/api/ledger/verify", undefined, alice.token);
      assert.equal(finalIntegrity.json.valid, true);
    } finally {
      await restarted.srv.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Unique user identity enforcement, permanent Founder SQLite lock, and Admin Command Center APIs", async () => {
  const { srv, baseUrl, dir } = await startTempServer();
  try {
    // 1. Register unique Founder & regular User
    const founder = await registerUser(baseUrl, "AraratFounder");
    const member = await registerUser(baseUrl, "NarekMember");

    // Check case-insensitive duplicate alias rejected at registration (409 alias_taken)
    const dupKp = createTestKeypair();
    const dupCh = await api(baseUrl, "POST", "/api/auth/challenge", { aweId: dupKp.aweId, purpose: "register" });
    assert.equal(dupCh.status, 200);
    const dupReg = await api(baseUrl, "POST", "/api/auth/register", {
      algorithm: dupKp.algorithm,
      publicKeyJwk: dupKp.publicKeyJwk,
      alias: "  narekMEMBER  ",
      nonce: dupCh.json.nonce,
      signature: dupKp.sign(String(dupCh.json.transcript))
    });
    assert.equal(dupReg.status, 409);
    assert.equal(dupReg.json.error, "alias_taken");

    // Live check-availability accuracy
    const availTaken = await api(baseUrl, "GET", "/api/auth/check-availability?alias=araratfounder");
    assert.equal(availTaken.status, 200);
    assert.equal(availTaken.json.aliasAvailable, false);
    const availFree = await api(baseUrl, "GET", "/api/auth/check-availability?alias=UniqueNewName&uid=unique9999");
    assert.equal(availFree.status, 200);
    assert.equal(availFree.json.aliasAvailable, true);
    assert.equal(availFree.json.uidAvailable, true);
    assert.equal(availFree.json.uidValid, true);

    // Profile PATCH rejects taken alias (case-insensitive)
    const conflictPatch = await api(
      baseUrl,
      "PATCH",
      "/api/identities/me",
      { alias: "araratfounder", bio: "Trying duplicate" },
      member.token
    );
    assert.equal(conflictPatch.status, 409);
    assert.equal(conflictPatch.json.error, "alias_taken");

    // 2. Claim & permanently lock Founder
    const claimRes = await api(
      baseUrl,
      "POST",
      "/api/admin/claim-founder",
      { passcode: "FounderSecretPass123" },
      founder.token
    );
    assert.equal(claimRes.status, 200);
    assert.equal(claimRes.json.founderLocked, true);

    const pubStatus = await api(baseUrl, "GET", "/api/auth/public-status");
    assert.equal(pubStatus.json.founderLocked, true);
    assert.equal(pubStatus.json.founderExists, true);
    assert.equal(pubStatus.json.needsFounderClaim, false);

    // Second user permanently blocked from claiming Founder even with valid-looking passcode
    const hijackClaim = await api(
      baseUrl,
      "POST",
      "/api/admin/claim-founder",
      { passcode: "FounderSecretPass123" },
      member.token
    );
    assert.equal(hijackClaim.status, 403);
    assert.equal(hijackClaim.json.error, "founder_locked");

    // SQLite trigger check: direct SQL promotion of second founder, founder demotion, or founder_lock mutation must throw
    assert.throws(() => {
      srv.store.db.prepare("UPDATE identities SET role = 'founder' WHERE awe_id = ?").run(member.kp.aweId);
    });
    assert.throws(() => {
      srv.store.db.prepare("UPDATE identities SET role = 'user' WHERE awe_id = ?").run(founder.kp.aweId);
    });
    assert.throws(() => {
      srv.store.db.prepare("DELETE FROM system_config WHERE key = 'founder_lock'").run();
    });
    assert.throws(() => {
      srv.store.db.prepare("UPDATE system_config SET value_json = '{}' WHERE key = 'founder_lock'").run();
    });
    assert.throws(() => {
      srv.store.db
        .prepare("INSERT OR REPLACE INTO system_config(key, value_json, updated_by, updated_at) VALUES('founder_lock', '{}', 'x', 1)")
        .run();
    });
    assert.throws(() => {
      srv.store.db
        .prepare("INSERT INTO staff_roles(awe_id, title, permissions_json, appointed_by, appointed_at) VALUES(?, 'Admin2', '[\"manage_rules\"]', ?, 1)")
        .run(member.kp.aweId, founder.kp.aweId);
    });

    // 3. Expanded Admin Command Center & RBAC
    const blockedCC = await api(baseUrl, "GET", "/api/admin/command-center", undefined, member.token);
    assert.equal(blockedCC.status, 403);

    const cc = await api(baseUrl, "GET", "/api/admin/command-center", undefined, founder.token);
    assert.equal(cc.status, 200);
    assert.equal((cc.json.metrics as Record<string, unknown>).totalUsers, 2);
    assert.equal((cc.json.users as unknown[]).length, 2);

    // User inspection + session revocation
    const inspect = await api(
      baseUrl,
      "GET",
      `/api/admin/users/${encodeURIComponent(member.kp.aweId)}/inspect`,
      undefined,
      founder.token
    );
    assert.equal(inspect.status, 200);
    assert.equal((inspect.json.identity as Record<string, unknown>).alias, "NarekMember");

    const revokeSess = await api(
      baseUrl,
      "POST",
      `/api/admin/users/${encodeURIComponent(member.kp.aweId)}/revoke-sessions`,
      {},
      founder.token
    );
    assert.equal(revokeSess.status, 200);
    assert.ok(Number(revokeSess.json.revokedCount) >= 1);

    // Re-authenticate member after forced revocation
    const reCh = await api(baseUrl, "POST", "/api/auth/challenge", { aweId: member.kp.aweId, purpose: "login" });
    const reLogin = await api(baseUrl, "POST", "/api/auth/login", {
      aweId: member.kp.aweId,
      nonce: reCh.json.nonce,
      signature: member.kp.sign(String(reCh.json.transcript))
    });
    assert.equal(reLogin.status, 200);
    const freshMemberToken = String(reLogin.json.token);

    // Treasury Grant Dispatch adds ONECOIN cleanly
    const memberWalletBefore = Number(
      (await api(baseUrl, "GET", "/api/wallet", undefined, freshMemberToken)).json.balanceMinor
    );
    const grantRes = await api(
      baseUrl,
      "POST",
      "/api/admin/treasury/grant",
      { toAweId: "NarekMember", amount: 12.5, memo: "Community launch reward" },
      founder.token
    );
    assert.equal(grantRes.status, 201);
    const memberWalletAfter = Number(
      (await api(baseUrl, "GET", "/api/wallet", undefined, freshMemberToken)).json.balanceMinor
    );
    assert.equal(memberWalletAfter - memberWalletBefore, 12500);

    // Global Broadcasts create -> active -> toggle -> delete
    const brdRes = await api(
      baseUrl,
      "POST",
      "/api/admin/broadcasts",
      { title: "System Notice", message: "Mesh upgrade active.", severity: "info", pinBanner: true },
      founder.token
    );
    assert.equal(brdRes.status, 201);
    const brdId = String(brdRes.json.id);

    const activeBrds = await api(baseUrl, "GET", "/api/broadcasts/active", undefined, freshMemberToken);
    assert.equal(activeBrds.status, 200);
    assert.equal((activeBrds.json.broadcasts as unknown[]).length, 1);

    const hideBrd = await api(baseUrl, "PATCH", `/api/admin/broadcasts/${brdId}`, { active: false }, founder.token);
    assert.equal(hideBrd.status, 200);
    const delBrd = await api(baseUrl, "DELETE", `/api/admin/broadcasts/${brdId}`, undefined, founder.token);
    assert.equal(delBrd.status, 200);

    // Audit export & Founder AI history endpoints
    const exportRes = await fetch(`${baseUrl}/api/admin/audit/export`, {
      headers: { authorization: `Bearer ${founder.token}` }
    });
    assert.equal(exportRes.status, 200);
    const exportJson = (await exportRes.json()) as { count: number; logs: unknown[] };
    assert.ok(exportJson.count >= 1);

    const aiHist = await api(baseUrl, "GET", "/api/admin/ai/history", undefined, founder.token);
    assert.equal(aiHist.status, 200);
    assert.ok(Array.isArray(aiHist.json.messages));

    const blockedAi = await api(baseUrl, "GET", "/api/admin/ai/history", undefined, freshMemberToken);
    assert.equal(blockedAi.status, 403);
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Permanent ID Immutability: only UID is user-editable; all other system IDs and keys stay fixed forever", async () => {
  const { srv, baseUrl, dir } = await startTempServer();

  try {
    const user = await registerUser(baseUrl, "AraratImmut");
    const originalAweId = user.kp.aweId;
    const originalFp = String(user.identity.fingerprint);

    // 1. User CAN change uid while aweId & fingerprint remain identical
    const uidRes = await api(baseUrl, "PATCH", "/api/identities/uid", { uid: "immut991" }, user.token);
    assert.equal(uidRes.status, 200);
    assert.equal(uidRes.json.uid, "immut991");

    const meAfterUid = await api(baseUrl, "GET", "/api/auth/me", undefined, user.token);
    assert.equal(meAfterUid.status, 200);
    const idAfter = meAfterUid.json.identity as Record<string, unknown>;
    assert.equal(idAfter.aweId, originalAweId);
    assert.equal(idAfter.fingerprint, originalFp);
    assert.equal(idAfter.uid, "immut991");

    // 2. PATCH /api/identities/me rejects attempts to overwrite immutable fields or uid directly
    const badPatchAwe = await api(
      baseUrl,
      "PATCH",
      "/api/identities/me",
      { alias: "AraratImmut", bio: "test", aweId: "awe_hacked_999" },
      user.token
    );
    assert.equal(badPatchAwe.status, 400);
    assert.equal(badPatchAwe.json.error, "immutable_id");

    const badPatchRole = await api(
      baseUrl,
      "PATCH",
      "/api/identities/me",
      { alias: "AraratImmut", bio: "test", role: "founder" },
      user.token
    );
    assert.equal(badPatchRole.status, 400);
    assert.equal(badPatchRole.json.error, "immutable_id");

    const badPatchUidViaMe = await api(
      baseUrl,
      "PATCH",
      "/api/identities/me",
      { alias: "AraratImmut", bio: "test", uid: "another99" },
      user.token
    );
    assert.equal(badPatchUidViaMe.status, 400);
    assert.equal(badPatchUidViaMe.json.error, "use_uid_endpoint");

    // 3. Registration rejects forged role or custom aweId/uid
    const kp2 = createTestKeypair();
    const ch = await api(baseUrl, "POST", "/api/auth/challenge", { aweId: kp2.aweId, purpose: "register" });
    const sig = kp2.sign(String(ch.json.transcript));
    const badReg = await api(baseUrl, "POST", "/api/auth/register", {
      algorithm: kp2.algorithm,
      publicKeyJwk: kp2.publicKeyJwk,
      alias: "ForgedFounder",
      role: "founder",
      nonce: ch.json.nonce,
      signature: sig
    });
    assert.equal(badReg.status, 400);
    assert.equal(badReg.json.error, "immutable_or_forbidden_field");

    // Create sample node, file, and work doc to exercise DB triggers
    const nodeRes = await api(
      baseUrl,
      "POST",
      "/api/nodes/register",
      { clusterName: "FixedNode", protocol: "WebSocket", cpuCores: 2, gpuPercent: 10, ramGb: 4, storageGb: 50, bandwidthMbps: 100 },
      user.token
    );
    assert.equal(nodeRes.status, 201);
    const nodeId = String(nodeRes.json.nodeId);

    const fileRes = await api(
      baseUrl,
      "POST",
      "/api/files",
      { name: "doc.txt", mimeType: "text/plain", contentBase64: Buffer.from("immutable id test").toString("base64") },
      user.token
    );
    assert.equal(fileRes.status, 201);
    const fileId = String((fileRes.json.file as Record<string, unknown>).id);

    const docId = "doc_spec_01";
    const docRes = await api(
      baseUrl,
      "PUT",
      `/api/work/docs/${docId}`,
      { title: "Spec", content: "Content", docType: "document" },
      user.token
    );
    assert.equal(docRes.status, 200);
    const docUpdate = await api(
      baseUrl,
      "PUT",
      `/api/work/docs/${docId}`,
      { title: "Spec v2", content: "Updated Content", docType: "document" },
      user.token
    );
    assert.equal(docUpdate.status, 200);

    // 4. Direct SQL mutations of system IDs / keys / ledger rows must ALL throw via triggers
    assert.throws(() => {
      srv.store.db.prepare("UPDATE identities SET awe_id = 'awe_mutated_01' WHERE awe_id = ?").run(originalAweId);
    });
    assert.throws(() => {
      srv.store.db.prepare("UPDATE identities SET fingerprint = 'fp_mutated' WHERE awe_id = ?").run(originalAweId);
    });
    assert.throws(() => {
      srv.store.db.prepare("UPDATE identities SET public_key_jwk = '{}' WHERE awe_id = ?").run(originalAweId);
    });
    assert.throws(() => {
      srv.store.db.prepare("UPDATE nodes SET node_id = 'node_mutated' WHERE node_id = ?").run(nodeId);
    });
    assert.throws(() => {
      srv.store.db.prepare("UPDATE files SET id = 'file_mutated' WHERE id = ?").run(fileId);
    });
    assert.throws(() => {
      srv.store.db.prepare("UPDATE files SET cid = 'cid_mutated' WHERE id = ?").run(fileId);
    });
    assert.throws(() => {
      srv.store.db.prepare("UPDATE work_docs SET id = 'doc_mutated' WHERE id = ?").run(docId);
    });
    assert.throws(() => {
      srv.store.db.prepare("UPDATE accounts SET id = 'acct_mutated' WHERE id = 'acct_treasury'").run();
    });
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


