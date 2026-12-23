import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createAwenetServer } from "../server.ts";
import { computeAweIdFromJwk } from "../server/crypto.ts";
import {
  ensureUserAccount,
  getAccountBalanceMinor,
  LedgerError,
  MINOR_PER_ONECOIN,
  postJournalEntry
} from "../server/ledger.ts";
import {
  buildWorksApproveTranscript,
  buildWorksCancelTranscript,
  buildWorksCreateTranscript
} from "../server/treasuryAuthority.ts";

function makeEd25519Identity(alias: string) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const publicKeyJwk = publicKey.export({ format: "jwk" }) as JsonWebKey;
  const derived = computeAweIdFromJwk(publicKeyJwk);
  return {
    alias,
    publicKeyJwk,
    privateKey,
    aweId: derived.aweId,
    fingerprint: derived.fingerprint,
    sign(message: string): string {
      return crypto.sign(null, Buffer.from(message, "utf8"), privateKey).toString("base64");
    }
  };
}

async function registerUser(baseUrl: string, id: ReturnType<typeof makeEd25519Identity>) {
  const chRes = await fetch(`${baseUrl}/api/auth/challenge`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ aweId: id.aweId, purpose: "register" })
  });
  assert.equal(chRes.status, 200);
  const ch = (await chRes.json()) as { nonce: string; transcript: string };
  const sig = id.sign(ch.transcript);
  const regRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      nonce: ch.nonce,
      signature: sig,
      algorithm: "Ed25519",
      publicKeyJwk: id.publicKeyJwk,
      alias: id.alias
    })
  });
  assert.equal(regRes.status, 201);
  const reg = (await regRes.json()) as { token: string; identity: { role: string } };
  return reg;
}

function makeNonce(): string {
  return crypto.randomBytes(16).toString("hex");
}

test("WORKS network treasury authority blocks forged, unsigned, replayed, and fork-minted payouts", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "awenet-works-auth-"));
  const dbPath = path.join(tmpDir, "test.sqlite3");
  const uploadsDir = path.join(tmpDir, "uploads");
  const prevPinnedId = process.env.AWENET_PINNED_FOUNDER_AWE_ID;
  const prevPinnedX = process.env.AWENET_PINNED_FOUNDER_PUBKEY_X;
  delete process.env.AWENET_PINNED_FOUNDER_AWE_ID;
  delete process.env.AWENET_PINNED_FOUNDER_PUBKEY_X;

  const srv = createAwenetServer({ dbPath, uploadsDir });
  await new Promise<void>(resolve => srv.httpServer.listen(0, "127.0.0.1", resolve));
  const addr = srv.httpServer.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const founder = makeEd25519Identity("RealFounder");
    const worker = makeEd25519Identity("Worker");
    const attacker = makeEd25519Identity("Attacker");

    const fReg = await registerUser(baseUrl, founder);
    const wReg = await registerUser(baseUrl, worker);
    const aReg = await registerUser(baseUrl, attacker);

    // Promote founder and lock founder_lock in DB (matching real app seal)
    srv.store.db.prepare("UPDATE identities SET role = 'founder' WHERE awe_id = ?").run(founder.aweId);
    srv.store.setConfig("founder_lock", { founderAweId: founder.aweId, lockedAt: Date.now(), immutable: true }, founder.aweId);

    // 1. Non-founder attempting network-funded create -> 403
    const nonFounderCreate = await fetch(`${baseUrl}/api/works`, {
      method: "POST",
      headers: { Authorization: `Bearer ${aReg.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Unauthorized task",
        description: "Trying to steal treasury coins",
        reward: 100,
        fundingSource: "network"
      })
    });
    assert.equal(nonFounderCreate.status, 403);

    // 2. Founder attempting UNSIGNED network-funded create -> 403 founder_signature_required
    const unsignedCreate = await fetch(`${baseUrl}/api/works`, {
      method: "POST",
      headers: { Authorization: `Bearer ${fReg.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Unsigned official task",
        description: "Missing live Ed25519 signature",
        reward: 25,
        fundingSource: "network"
      })
    });
    assert.equal(unsignedCreate.status, 403);
    const unsignedBody = (await unsignedCreate.json()) as { error: string };
    assert.equal(unsignedBody.error, "founder_signature_required");

    // 3. Forged signature (attacker signs with their key, sent under Founder session) -> 403 invalid_founder_signature
    const forgedTs = Date.now();
    const forgedNonce = makeNonce();
    const forgedTranscript = buildWorksCreateTranscript(founder.aweId, 25_000, "Forged Task", forgedTs, forgedNonce);
    const forgedCreate = await fetch(`${baseUrl}/api/works`, {
      method: "POST",
      headers: { Authorization: `Bearer ${fReg.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Forged Task",
        description: "Signed with wrong private key",
        reward: 25,
        fundingSource: "network",
        founderSignature: attacker.sign(forgedTranscript),
        founderTimestamp: forgedTs,
        founderNonce: forgedNonce
      })
    });
    assert.equal(forgedCreate.status, 403);
    const forgedBody = (await forgedCreate.json()) as { error: string };
    assert.equal(forgedBody.error, "invalid_founder_signature");

    // Confirm forged attempt was logged in audit_logs
    const authStatusRes = await fetch(`${baseUrl}/api/works/authority-status`);
    assert.equal(authStatusRes.status, 200);
    const authStatus = (await authStatusRes.json()) as { blockedAttemptsCount: number };
    assert.equal(authStatus.blockedAttemptsCount, 1);

    // 4. Direct ledger minting gate blocks unsigned works_payout:* and non-founder treasury debit
    const workerAcct = ensureUserAccount(srv.store, worker.aweId);
    assert.throws(
      () =>
        postJournalEntry(srv.store, {
          idempotencyKey: "works_payout:direct_unsigned_test",
          entryType: "reward",
          memo: "Forged direct payout",
          createdBy: founder.aweId,
          lines: [
            { accountId: "acct_treasury", direction: "debit", amountMinor: 50 * MINOR_PER_ONECOIN },
            { accountId: workerAcct, direction: "credit", amountMinor: 50 * MINOR_PER_ONECOIN }
          ]
        }),
      (err: unknown) => err instanceof LedgerError && err.code === "founder_signature_required"
    );
    assert.throws(
      () =>
        postJournalEntry(srv.store, {
          idempotencyKey: "direct_attacker_mint",
          entryType: "reward",
          memo: "Attacker mint",
          createdBy: attacker.aweId,
          lines: [
            { accountId: "acct_treasury", direction: "debit", amountMinor: 50 * MINOR_PER_ONECOIN },
            { accountId: workerAcct, direction: "credit", amountMinor: 50 * MINOR_PER_ONECOIN }
          ]
        }),
      (err: unknown) => err instanceof LedgerError && err.code === "treasury_authority_violation"
    );

    // 5. Valid signed Founder create -> 201, replay of exact same nonce -> 403 signature_replayed
    const createTs = Date.now();
    const createNonce = makeNonce();
    const createTitle = "Verify AWENET Node Mesh";
    const createTranscript = buildWorksCreateTranscript(founder.aweId, 15_000, createTitle, createTs, createNonce);
    const createSig = founder.sign(createTranscript);
    const validCreate = await fetch(`${baseUrl}/api/works`, {
      method: "POST",
      headers: { Authorization: `Bearer ${fReg.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        title: createTitle,
        description: "Run health check across 3 mesh nodes",
        reward: 15,
        fundingSource: "network",
        founderSignature: createSig,
        founderTimestamp: createTs,
        founderNonce: createNonce
      })
    });
    assert.equal(validCreate.status, 201);
    const created = (await validCreate.json()) as { id: string; cryptographicallySigned: boolean };
    assert.equal(created.cryptographicallySigned, true);

    const replayCreate = await fetch(`${baseUrl}/api/works`, {
      method: "POST",
      headers: { Authorization: `Bearer ${fReg.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        title: createTitle,
        description: "Replaying captured Founder signature",
        reward: 15,
        fundingSource: "network",
        founderSignature: createSig,
        founderTimestamp: createTs,
        founderNonce: createNonce
      })
    });
    assert.equal(replayCreate.status, 403);
    assert.equal(((await replayCreate.json()) as { error: string }).error, "signature_replayed");

    // 6. Worker submits -> Founder signs approval -> Worker gets ONECOIN -> Proof authentic!
    const submitRes = await fetch(`${baseUrl}/api/works/${created.id}/submit`, {
      method: "POST",
      headers: { Authorization: `Bearer ${wReg.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ submissionText: "All 3 mesh nodes verified online." })
    });
    assert.equal(submitRes.status, 200);

    const appTs = Date.now();
    const appNonce = makeNonce();
    const appTranscript = buildWorksApproveTranscript(founder.aweId, created.id, worker.aweId, 15_000, appTs, appNonce);
    const appRes = await fetch(`${baseUrl}/api/works/${created.id}/approve`, {
      method: "POST",
      headers: { Authorization: `Bearer ${fReg.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        founderSignature: founder.sign(appTranscript),
        founderTimestamp: appTs,
        founderNonce: appNonce
      })
    });
    assert.equal(appRes.status, 200);
    const appBody = (await appRes.json()) as { ledgerEntryId: string; cryptographicallySigned: boolean };
    assert.equal(appBody.cryptographicallySigned, true);
    assert.equal(getAccountBalanceMinor(srv.store, workerAcct), 15_000);

    const verifyOkRes = await fetch(`${baseUrl}/api/works/${created.id}/verify-proof`, { method: "POST" });
    assert.equal(verifyOkRes.status, 200);
    const verifyOk = (await verifyOkRes.json()) as { authentic: boolean; verdict: string };
    assert.equal(verifyOk.authentic, true);
    assert.equal(verifyOk.verdict, "AUTHENTIC_AWENET_PAYOUT");

    // 7a. SQLite append-only trigger prevents direct tampering of journal_entries
    assert.throws(
      () => srv.store.db.prepare("UPDATE journal_entries SET signature = 'TAMPERED' WHERE id = ?").run(appBody.ledgerEntryId),
      /immutable/i
    );
    // 7b. Tampering works_payout_proofs.signature causes verifier to reject as forged/fork!
    srv.store.db.prepare("UPDATE works_payout_proofs SET signature = 'TAMPERED' WHERE task_id = ?").run(created.id);
    const verifyTamperedRes = await fetch(`${baseUrl}/api/works/${created.id}/verify-proof`, { method: "POST" });
    assert.equal(verifyTamperedRes.status, 400);
    const verifyTampered = (await verifyTamperedRes.json()) as { authentic: boolean; verdict: string };
    assert.equal(verifyTampered.authentic, false);
    assert.equal(verifyTampered.verdict, "REJECTED_FORGED_OR_FORK");

    // 8a. SQLite trigger blocks promoting anyone else to Founder on the real DB
    assert.throws(
      () => srv.store.db.prepare("UPDATE identities SET role = 'founder' WHERE awe_id = ?").run(attacker.aweId),
      /permanently locked/i
    );

    // 8b. Even on a brand-new forked open-source DB where attacker promotes themselves to Founder,
    // AWENET_PINNED_FOUNDER_PUBKEY_X strictly blocks minting/creating network-funded WORKS tasks!
    const forkDir = fs.mkdtempSync(path.join(os.tmpdir(), "awenet-fork-"));
    const forkSrv = createAwenetServer({
      dbPath: path.join(forkDir, "fork.sqlite3"),
      uploadsDir: path.join(forkDir, "uploads")
    });
    await new Promise<void>(resolve => forkSrv.httpServer.listen(0, "127.0.0.1", resolve));
    try {
      const forkPort = (forkSrv.httpServer.address() as { port: number }).port;
      const forkUrl = `http://127.0.0.1:${forkPort}`;
      const forkAttackerReg = await registerUser(forkUrl, attacker);
      forkSrv.store.db.prepare("UPDATE identities SET role = 'founder' WHERE awe_id = ?").run(attacker.aweId);
      forkSrv.store.setConfig("founder_lock", { founderAweId: attacker.aweId, lockedAt: Date.now(), immutable: true }, attacker.aweId);

      process.env.AWENET_PINNED_FOUNDER_PUBKEY_X = String((founder.publicKeyJwk as Record<string, unknown>).x);
      const forkCreateTs = Date.now();
      const forkCreateNonce = makeNonce();
      const forkCreateTranscript = buildWorksCreateTranscript(attacker.aweId, 50_000, "Fork Coins", forkCreateTs, forkCreateNonce);
      const forkAttempt = await fetch(`${forkUrl}/api/works`, {
        method: "POST",
        headers: { Authorization: `Bearer ${forkAttackerReg.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Fork Coins",
          description: "Forked SQLite trying to mint fake ONECOIN",
          reward: 50,
          fundingSource: "network",
          founderSignature: attacker.sign(forkCreateTranscript),
          founderTimestamp: forkCreateTs,
          founderNonce: forkCreateNonce
        })
      });
      assert.equal(forkAttempt.status, 403);
      assert.equal(((await forkAttempt.json()) as { error: string }).error, "pinned_pubkey_mismatch");
      const forkCancelTranscript = buildWorksCancelTranscript(attacker.aweId, created.id, forkCreateTs, makeNonce());
      assert.ok(forkCancelTranscript.includes("WORKS_NET_CANCEL"));
    } finally {
      await forkSrv.close();
      fs.rmSync(forkDir, { recursive: true, force: true });
    }
  } finally {
    if (prevPinnedId === undefined) delete process.env.AWENET_PINNED_FOUNDER_AWE_ID;
    else process.env.AWENET_PINNED_FOUNDER_AWE_ID = prevPinnedId;
    if (prevPinnedX === undefined) delete process.env.AWENET_PINNED_FOUNDER_PUBKEY_X;
    else process.env.AWENET_PINNED_FOUNDER_PUBKEY_X = prevPinnedX;
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
