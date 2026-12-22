import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createAwenetServer } from "../server.ts";
import { AwenetClient, generateEd25519Identity } from "../sdk/js/awenet-client.ts";

const execFileAsync = promisify(execFile);

async function startTempServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "awenet-proto-test-"));
  const dbPath = path.join(dir, "awenet.sqlite3");
  const uploadsDir = path.join(dir, "uploads");
  const srv = createAwenetServer({ dbPath, uploadsDir });
  await new Promise<void>(resolve => srv.httpServer.listen(0, "127.0.0.1", () => resolve()));
  const addr = srv.httpServer.address();
  assert(addr && typeof addr === "object");
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return { srv, baseUrl, dir };
}

test("Open Protocol v1.0 Gateway, Replay Protection, Adversarial Packet Rejection & Cross-Language SDKs (JS + Python 3)", async () => {
  const { srv, baseUrl, dir } = await startTempServer();
  const client = new AwenetClient(baseUrl);

  try {
    // 1. Public manifest & machine-readable Feature Registry
    const manifest = await client.getManifest();
    assert.equal(manifest.status, 200);
    assert.equal((manifest.data as Record<string, unknown>).version, "1.0.0");

    const registry = await client.getFeatureRegistry();
    assert.equal(registry.status, 200);
    assert.ok(Number((registry.data as Record<string, unknown>).total) >= 15);

    // 2. Version & algorithm negotiation (accept 1.0.0, reject 99.0 and RSA-1024)
    const okNeg = await client.negotiate({ clientName: "js-conformance", clientLanguage: "typescript" });
    assert.equal(okNeg.status, 200);
    assert.equal((okNeg.data as Record<string, unknown>).compatible, true);

    const badVer = await client.negotiate({ clientName: "future", clientLanguage: "ts", versions: ["99.0"] });
    assert.equal(badVer.status, 426);
    assert.equal((badVer.data as Record<string, unknown>).error, "unsupported_protocol_version");

    const badAlg = await client.negotiate({ clientName: "legacy", clientLanguage: "ts", algorithms: ["RSA-1024"] });
    assert.equal(badAlg.status, 400);
    assert.equal((badAlg.data as Record<string, unknown>).error, "unsupported_algorithm");

    // 3. Register real identity via JS/TS Universal SDK
    const alice = generateEd25519Identity();
    const reg = await client.registerIdentity(alice, "AliceSDK", "Universal SDK tester");
    assert.equal(reg.status, 201);

    // 4. Signed packet verification + adversarial security tests
    const nonce = "nonce_replay_test_001";
    const pktOk = await client.verifySignedPacket(alice, "ping", { msg: "hello" }, { nonce });
    assert.equal(pktOk.status, 200);
    assert.equal((pktOk.data as Record<string, unknown>).verified, true);

    // Replay attack MUST be rejected (409)
    const pktReplay = await client.verifySignedPacket(alice, "ping", { msg: "hello" }, { nonce });
    assert.equal(pktReplay.status, 409);
    assert.equal((pktReplay.data as Record<string, unknown>).error, "replay_detected");

    // Expired timestamp skew MUST be rejected (400)
    const pktOld = await client.verifySignedPacket(alice, "ping", { msg: "old" }, { timestampMs: Date.now() - 10 * 60 * 1000 });
    assert.equal(pktOld.status, 400);
    assert.equal((pktOld.data as Record<string, unknown>).error, "timestamp_out_of_window");

    // Forged signature MUST be rejected (401)
    const pktBadSig = await client.verifySignedPacket(alice, "ping", { msg: "forged" }, { signature: Buffer.alloc(64, 7).toString("base64") });
    assert.equal(pktBadSig.status, 401);
    assert.equal((pktBadSig.data as Record<string, unknown>).error, "invalid_signature");

    // Suspended identity MUST be rejected (403)
    const bob = generateEd25519Identity();
    const bobClient = new AwenetClient(baseUrl);
    const bobReg = await bobClient.registerIdentity(bob, "BobSuspended");
    assert.equal(bobReg.status, 201);
    srv.store.db.prepare("UPDATE identities SET status = 'suspended' WHERE awe_id = ?").run(bob.aweId);
    const bobPkt = await bobClient.verifySignedPacket(bob, "ping", { msg: "suspended" });
    assert.equal(bobPkt.status, 403);
    assert.equal((bobPkt.data as Record<string, unknown>).error, "identity_revoked_or_suspended");

    // 5. Real Python 3 cross-language SDK conformance test against LIVE server
    const { stdout: pyOut } = await execFileAsync(
      "python3",
      [
        "-c",
        `import json, sys; sys.path.insert(0, "sdk/python"); from awenet_client import AwenetClient; c = AwenetClient(sys.argv[1]); print(json.dumps(c.verify_conformance()))`,
        baseUrl
      ],
      { encoding: "utf8" }
    );
    const pyRes = JSON.parse(pyOut) as Record<string, unknown>;
    assert.equal(pyRes.manifestStatus, 200);
    assert.equal(pyRes.compatible, true);
    assert.equal(pyRes.aweIdMatchesVector, true);
    assert.equal(pyRes.fingerprintMatchesVector, true);

    // 6. Search starts EMPTY (zero fake results!)
    const emptySearch = await client.search("quantum");
    assert.equal(emptySearch.status, 200);
    assert.equal((emptySearch.data as Record<string, unknown>).total, 0);

    // 7. Publish real Knowledge entry -> verify CID -> publish v2 revision -> test immutable SQLite triggers
    const knw = await client.publishKnowledge({
      title: "Quantum Mesh Routing Basics",
      summary: "Open protocol routing overview",
      body: "Decentralized routing verifies every peer identity cryptographically using canonical Ed25519 keys.",
      category: "Science",
      license: "CC-BY-4.0",
      tags: ["routing", "quantum", "mesh"]
    });
    assert.equal(knw.status, 201);
    const knwId = String((knw.data as Record<string, unknown>).id);

    const ver = await client.verifyKnowledge(knwId);
    assert.equal(ver.status, 200);
    assert.equal((ver.data as Record<string, unknown>).valid, true);

    // SQLite immutability triggers on knowledge_entries & append-only knowledge_revisions
    assert.throws(() => {
      srv.store.db.prepare("UPDATE knowledge_entries SET id = 'knw_hacked' WHERE id = ?").run(knwId);
    });
    assert.throws(() => {
      srv.store.db.prepare("UPDATE knowledge_entries SET author_id = 'awe_other' WHERE id = ?").run(knwId);
    });
    assert.throws(() => {
      srv.store.db.prepare("DELETE FROM knowledge_revisions WHERE entry_id = ?").run(knwId);
    });
    assert.throws(() => {
      srv.store.db.prepare("UPDATE knowledge_revisions SET body = 'tampered' WHERE entry_id = ?").run(knwId);
    });

    // Now real search MUST find the published entry (and Python SDK too!)
    const found = await client.search("Quantum");
    assert.equal(found.status, 200);
    assert.equal((found.data as Record<string, unknown>).total, 1);

    const token = String((reg.data as { token: string }).token);
    const { stdout: pySearchOut } = await execFileAsync(
      "python3",
      [
        "-c",
        `import json, sys; sys.path.insert(0, "sdk/python"); from awenet_client import AwenetClient; c = AwenetClient(sys.argv[1], token=sys.argv[2]); s, d = c.search("Quantum"); print(json.dumps({"status": s, "total": d.get("total")}))`,
        baseUrl,
        token
      ],
      { encoding: "utf8" }
    );
    const pySearch = JSON.parse(pySearchOut) as Record<string, unknown>;
    assert.equal(pySearch.status, 200);
    assert.equal(pySearch.total, 1);

    // Site publish + visit analytics + ownership verification
    const pubSiteRes = await fetch(`${baseUrl}/api/sites`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        domain: "quantumdocs.awe",
        title: "Quantum Docs",
        description: "Test site for analytics and ownership verification",
        category: "Docs",
        html: "<h1>Quantum Docs</h1><p>Verified site content</p>"
      })
    });
    assert.equal(pubSiteRes.status, 201);

    const visit1 = await client.recordSiteVisit("quantumdocs.awe");
    assert.equal(visit1.status, 200);
    const visit2 = await client.recordSiteVisit("quantumdocs.awe");
    assert.equal(visit2.status, 200);

    const analytics = await client.getSiteAnalytics("quantumdocs.awe");
    assert.equal(analytics.status, 200);
    assert.equal((analytics.data as Record<string, unknown>).totalViews, 2);

    const ownership = await client.verifySiteOwnership("quantumdocs.awe");
    assert.equal(ownership.status, 200);
    assert.equal((ownership.data as Record<string, unknown>).verified, true);
    assert.equal((ownership.data as Record<string, unknown>).ownerId, alice.aweId);

    // Self-report reputation attack MUST be rejected (400); legitimate peer report succeeds (201)
    const selfRep = await client.reportReputation("identity", alice.aweId, "positive", "boosting myself");
    assert.equal(selfRep.status, 400);
    assert.equal((selfRep.data as Record<string, unknown>).error, "self_report_blocked");

    const peerRep = await client.reportReputation("identity", bob.aweId, "spam", "test abuse report");
    assert.equal(peerRep.status, 201);

    // 8. Integrity Audit endpoint confirms DB OK, triggers active, single-admin guaranteed
    const integRes = await fetch(`${baseUrl}/api/security/audit/integrity`, {
      headers: { Authorization: `Bearer ${(reg.data as { token: string }).token}` }
    });
    assert.equal(integRes.status, 200);
    const integ = (await integRes.json()) as Record<string, unknown>;
    assert.equal(integ.sqliteIntegrityOk, true);
    assert.equal(integ.singleAdminGuaranteed, true);
    assert.ok(Number(integ.activeTriggersCount) >= 20);
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
