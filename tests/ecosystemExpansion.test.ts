import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createAwenetServer } from "../server.ts";
import {
  executeComputeWorkload,
  validateComputeInput,
  verifyComputeProof
} from "../server/computeEngine.ts";
import { ensureUserAccount, MINOR_PER_ONECOIN, postJournalEntry } from "../server/ledger.ts";
import { AwenetClient, generateEd25519Identity } from "../sdk/js/awenet-client.ts";

async function startTempServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "awenet-exp-test-"));
  const dbPath = path.join(dir, "awenet.sqlite3");
  const uploadsDir = path.join(dir, "uploads");
  const srv = createAwenetServer({ dbPath, uploadsDir });
  await new Promise<void>(resolve => srv.httpServer.listen(0, "127.0.0.1", () => resolve()));
  const addr = srv.httpServer.address();
  assert(addr && typeof addr === "object");
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return { srv, baseUrl, dir };
}

test("Pure computeEngine runs all 4 deterministic workloads, enforces bounds, and detects tampered proofs", () => {
  // 1. Merkle tree build
  const merkle = executeComputeWorkload("merkle_tree_build", { items: ["a", "b", "c", "d"] });
  assert.equal(merkle.result.leafCount, 4);
  assert.equal(merkle.result.depth, 3);
  assert.equal(verifyComputeProof("merkle_tree_build", { items: ["a", "b", "c", "d"] }, merkle.resultHash).valid, true);
  assert.equal(verifyComputeProof("merkle_tree_build", { items: ["a", "b", "c", "d"] }, "0".repeat(64)).valid, false);

  // 2. SHA-256 PoW batch
  const pow = executeComputeWorkload("sha256_pow_batch", { prefix: "test-epoch", startNonce: 0, count: 500, difficulty: 1 });
  assert.equal(pow.result.scanned, 500);
  assert.ok(Number(pow.result.hitsFound) > 0);
  assert.equal(verifyComputeProof("sha256_pow_batch", { prefix: "test-epoch", startNonce: 0, count: 500, difficulty: 1 }, pow.resultHash).valid, true);

  // 3. Text index stats
  const txt = executeComputeWorkload("text_index_stats", { text: "alpha beta alpha gamma alpha" });
  assert.equal(txt.result.wordCount, 5);
  assert.equal(txt.result.uniqueTerms, 3);
  assert.ok(Number(txt.result.shannonEntropy) > 0);

  // 4. Matrix multiply
  const mat = executeComputeWorkload("matrix_multiply", {
    a: [[1, 2], [3, 4]],
    b: [[5, 6], [7, 8]]
  });
  assert.deepEqual(mat.result.product, [[19, 22], [43, 50]]);

  // Incompatible dimensions MUST be rejected
  const badMat = validateComputeInput("matrix_multiply", { a: [[1, 2, 3]], b: [[1, 2]] });
  assert.equal(badMat.ok, false);

  // Over-sized PoW batch MUST be rejected
  const badPow = validateComputeInput("sha256_pow_batch", { prefix: "x", count: 999_999, difficulty: 5 });
  assert.equal(badPow.ok, false);
});

test("Social graph, public forums, verifiable compute escrow payouts, site versioning, DNS & search integration", async () => {
  const { srv, baseUrl, dir } = await startTempServer();
  const alice = generateEd25519Identity();
  const bob = generateEd25519Identity();
  const aliceClient = new AwenetClient(baseUrl);
  const bobClient = new AwenetClient(baseUrl);

  try {
    const aReg = await aliceClient.registerIdentity(alice, "AliceExp");
    const bReg = await bobClient.registerIdentity(bob, "BobWorker");
    assert.equal(aReg.status, 201);
    assert.equal(bReg.status, 201);
    const aliceToken = String((aReg.data as { token: string }).token);
    const bobToken = String((bReg.data as { token: string }).token);

    // Seed Alice with 25 ONECOIN from treasury for compute escrow test
    const aliceAcct = ensureUserAccount(srv.store, alice.aweId);
    postJournalEntry(srv.store, {
      idempotencyKey: "seed-alice-exp-25",
      entryType: "reward",
      memo: "Test compute budget",
      createdBy: alice.aweId,
      lines: [
        { accountId: "acct_treasury", direction: "debit", amountMinor: 25 * MINOR_PER_ONECOIN },
        { accountId: aliceAcct, direction: "credit", amountMinor: 25 * MINOR_PER_ONECOIN }
      ]
    });

    // === 1. Social Graph & Public Forums ===
    const selfFollow = await aliceClient.followIdentity(alice.aweId);
    assert.equal(selfFollow.status, 400);

    const followRes = await bobClient.followIdentity(alice.aweId);
    assert.equal(followRes.status, 200);

    const threadRes = await aliceClient.createSocialPost({
      postType: "forum_thread",
      title: "Mesh Routing RFC v2",
      body: "Proposal for deterministic peer reputation weighting in mesh routing.",
      category: "Engineering",
      tags: ["mesh", "rfc"]
    });
    assert.equal(threadRes.status, 201);
    const postId = String((threadRes.data as Record<string, unknown>).id);

    const cmtRes = await bobClient.commentOnPost(postId, "Strong proposal — verified locally.");
    assert.equal(cmtRes.status, 201);

    // SQLite immutability triggers on community_posts & append-only community_comments
    assert.throws(() => {
      srv.store.db.prepare("UPDATE community_posts SET author_id = ? WHERE id = ?").run(bob.aweId, postId);
    });
    assert.throws(() => {
      srv.store.db.prepare("DELETE FROM community_comments WHERE post_id = ?").run(postId);
    });
    assert.throws(() => {
      srv.store.db.prepare("UPDATE community_comments SET body = 'tampered' WHERE post_id = ?").run(postId);
    });

    // Voting works & deduplicates per voter
    const v1 = await fetch(`${baseUrl}/api/social/posts/${postId}/vote`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${bobToken}` },
      body: JSON.stringify({ value: 1 })
    });
    assert.equal(v1.status, 200);
    assert.equal((await v1.json() as { score: number }).score, 1);

    // Following feed includes Alice's post for Bob
    const bobFollowing = await bobClient.listSocialPosts("following");
    assert.equal(bobFollowing.status, 200);
    assert.equal(((bobFollowing.data as { posts: unknown[] }).posts).length, 1);

    // === 2. Verifiable Compute Job Scheduler + Atomic ONECOIN Escrow ===
    const jobRes = await aliceClient.submitComputeJob({
      title: "Matrix Verification Batch",
      workload: "matrix_multiply",
      input: { a: [[2, 1], [0, 3]], b: [[4, 5], [1, 2]] },
      rewardOnecoin: 10
    });
    assert.equal(jobRes.status, 201);
    const jobId = String((jobRes.data as Record<string, unknown>).id);

    // Alice's balance decreased by 10 ONE (now 15 ONE)
    const aliceWalletAfterEscrow = await aliceClient.getWallet();
    assert.equal((aliceWalletAfterEscrow.data as { balance: number }).balance, 15);

    // Spec immutability trigger prevents mutating reward or input
    assert.throws(() => {
      srv.store.db.prepare("UPDATE compute_jobs SET reward_minor = 999999 WHERE id = ?").run(jobId);
    });

    // Forged digest MUST be rejected (400)
    const badExec = await bobClient.executeComputeJob(jobId, undefined, "deadbeef".repeat(8));
    assert.equal(badExec.status, 400);
    assert.equal((badExec.data as Record<string, unknown>).error, "invalid_compute_proof");

    // Legitimate execution succeeds & pays Bob exactly 10 ONE
    const goodExec = await bobClient.executeComputeJob(jobId);
    assert.equal(goodExec.status, 200);
    assert.equal((goodExec.data as Record<string, unknown>).status, "completed");

    // Double execution MUST be rejected (409)
    const doubleExec = await bobClient.executeComputeJob(jobId);
    assert.equal(doubleExec.status, 409);

    // Bob's wallet now has exactly 10 ONE
    const bobWallet = await bobClient.getWallet();
    assert.equal((bobWallet.data as { balance: number }).balance, 10);

    // Independent server proof re-verification passes
    const proofCheck = await aliceClient.verifyComputeJob(jobId);
    assert.equal(proofCheck.status, 200);
    assert.equal((proofCheck.data as Record<string, unknown>).valid, true);

    // Cancellation & escrow refund flow
    const refundJob = await aliceClient.submitComputeJob({
      title: "Cancelled Refund Job",
      workload: "text_index_stats",
      input: { text: "cancel me please" },
      rewardOnecoin: 5
    });
    assert.equal(refundJob.status, 201);
    const refundId = String((refundJob.data as Record<string, unknown>).id);
    const cancelRes = await fetch(`${baseUrl}/api/compute/jobs/${refundId}/cancel`, {
      method: "POST",
      headers: { Authorization: `Bearer ${aliceToken}` }
    });
    assert.equal(cancelRes.status, 200);
    const aliceWalletRefunded = await aliceClient.getWallet();
    assert.equal((aliceWalletRefunded.data as { balance: number }).balance, 15);

    // === 3. Decentralized DNS, Immutable Site Versions, Rollback, Export/Import & Subscriptions ===
    const pubSite = await fetch(`${baseUrl}/api/sites`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${aliceToken}` },
      body: JSON.stringify({
        domain: "versioned.awe",
        title: "Versioned Site v1",
        description: "Initial version",
        category: "Docs",
        html: "<h1>V1</h1>"
      })
    });
    assert.equal(pubSite.status, 201);

    const snap1 = await aliceClient.snapshotSite("versioned.awe", "Initial v1");
    assert.equal(snap1.status, 201);
    assert.equal((snap1.data as { version: number }).version, 1);

    // Immutable site_versions triggers
    assert.throws(() => {
      srv.store.db.prepare("DELETE FROM site_versions WHERE domain = 'versioned.awe'").run();
    });
    assert.throws(() => {
      srv.store.db.prepare("UPDATE site_versions SET html = 'hacked' WHERE domain = 'versioned.awe'").run();
    });

    // Update site to v2 then rollback to v1
    await fetch(`${baseUrl}/api/sites`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${aliceToken}` },
      body: JSON.stringify({
        domain: "versioned.awe",
        title: "Versioned Site v2",
        description: "Second version",
        category: "Docs",
        html: "<h1>V2</h1>"
      })
    });
    const rb = await aliceClient.rollbackSite("versioned.awe", 1);
    assert.equal(rb.status, 200);
    assert.equal((rb.data as { rolledBackTo: number }).rolledBackTo, 1);

    // Bob subscribes to versioned.awe
    const sub = await fetch(`${baseUrl}/api/sites/versioned.awe/subscribe`, {
      method: "POST",
      headers: { Authorization: `Bearer ${bobToken}` }
    });
    assert.equal(sub.status, 200);

    // Public DNS resolution returns active CID, version count, and subscriber count
    const dns = await aliceClient.resolveDomain("versioned.awe");
    assert.equal(dns.status, 200);
    const dnsData = dns.data as Record<string, unknown>;
    assert.equal(dnsData.resolved, true);
    assert.equal(dnsData.latestVersion, 1);
    assert.equal(dnsData.subscribersCount, 1);

    // Export portable site backup & migrate to migrated.awe
    const exp = await fetch(`${baseUrl}/api/sites/versioned.awe/export`, {
      headers: { Authorization: `Bearer ${aliceToken}` }
    });
    assert.equal(exp.status, 200);
    const expJson = (await exp.json()) as { site: { title: string; html: string } };
    const imp = await fetch(`${baseUrl}/api/sites/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${aliceToken}` },
      body: JSON.stringify({
        domain: "migrated.awe",
        title: expJson.site.title,
        html: expJson.site.html
      })
    });
    assert.equal(imp.status, 201);

    // === 4. Universal Search indexes both 'social' and 'compute' ===
    const sSocial = await aliceClient.search("Routing", "social");
    assert.equal(sSocial.status, 200);
    assert.equal((sSocial.data as { total: number }).total, 1);

    const sCompute = await aliceClient.search("Matrix", "compute");
    assert.equal(sCompute.status, 200);
    assert.equal((sCompute.data as { total: number }).total, 1);
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
