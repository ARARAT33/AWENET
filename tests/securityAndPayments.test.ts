import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createAwenetServer } from "../server.ts";
import {
  generateHybridKeyPair,
  hybridSign,
  hybridVerify,
  mlDsa65Keygen,
  mlDsa65Sign,
  mlDsa65Verify,
  mlKem768Decapsulate,
  mlKem768Encapsulate,
  mlKem768Keygen,
  runPqcSelfTest,
  slhDsaKeygen,
  slhDsaSign,
  slhDsaVerify
} from "../server/pqc.ts";
import { computeAweIdFromJwk } from "../server/crypto.ts";
import { ensureUserAccount, getAccountBalanceMinor, MINOR_PER_ONECOIN, postJournalEntry } from "../server/ledger.ts";
import { computeWebhookSignature } from "../server/payments.ts";
import { verifyOnecoinWebhookSignature } from "../sdk/js/awenet-pay.ts";
import { AwenetClient, generateEd25519Identity } from "../sdk/js/awenet-client.ts";

function makeTempEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "awenet-v10-"));
  return {
    dir,
    dbPath: path.join(dir, "awenet.sqlite3"),
    uploadsDir: path.join(dir, "uploads"),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true })
  };
}

async function registerEd25519User(baseUrl: string, alias: string) {
  const id = generateEd25519Identity();
  const client = new AwenetClient(baseUrl);
  const res = await client.registerIdentity(id, alias);
  assert.equal(res.status, 201, `register ${alias} failed: ${JSON.stringify(res.data)}`);
  const data = res.data as { token: string; identity: { aweId: string; role: string } };
  return { aweId: id.aweId, token: data.token, role: data.identity.role };
}

test("Standardized PQC primitives (ML-KEM-768, ML-DSA-65, SLH-DSA, Hybrid) round-trip & tamper reject", () => {
  // ML-KEM-768
  const kem = mlKem768Keygen();
  const enc = mlKem768Encapsulate(kem.publicKeyB64);
  const dec = mlKem768Decapsulate(enc.cipherTextB64, kem.secretKeyB64);
  assert.equal(enc.sharedSecretHash, dec.sharedSecretHash);

  // ML-DSA-65
  const dsa = mlDsa65Keygen();
  const msg = "AWENET/GENESIS/MESSAGE/1";
  const dsaSig = mlDsa65Sign(msg, dsa.secretKeyB64);
  assert.equal(mlDsa65Verify(msg, dsaSig, dsa.publicKeyB64), true);
  assert.equal(mlDsa65Verify(msg + "!", dsaSig, dsa.publicKeyB64), false);

  // SLH-DSA-SHA2-128s
  const slh = slhDsaKeygen();
  const slhSig = slhDsaSign(msg, slh.secretKeyB64);
  assert.equal(slhDsaVerify(msg, slhSig, slh.publicKeyB64), true);
  assert.equal(slhDsaVerify(msg + "!", slhSig, slh.publicKeyB64), false);

  // Hybrid Ed25519 + ML-DSA-65
  const hyb = generateHybridKeyPair();
  const env = hybridSign(msg, hyb.ed25519PrivateJwk, hyb.mlDsa65SecretKeyB64);
  assert.equal(hybridVerify(msg, env, hyb.ed25519PublicJwk, hyb.mlDsa65PublicKeyB64).valid, true);
  assert.equal(hybridVerify("tampered", env, hyb.ed25519PublicJwk, hyb.mlDsa65PublicKeyB64).valid, false);

  const report = runPqcSelfTest();
  assert.equal(report.allPassed, true);
});

test("Security Center, Genesis Authority, Recovery Codes, QR Pairing & Session Revocation", async () => {
  const env = makeTempEnv();
  const srv = createAwenetServer({ dbPath: env.dbPath, uploadsDir: env.uploadsDir });
  await new Promise<void>(r => srv.httpServer.listen(0, "127.0.0.1", () => r()));
  const port = (srv.httpServer.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const founder = await registerEd25519User(baseUrl, "FounderRoot");
    const alice = await registerEd25519User(baseUrl, "AliceUser");

    // Claim founder exclusively
    const claimRes = await fetch(`${baseUrl}/api/admin/claim-founder`, {
      method: "POST",
      headers: { Authorization: `Bearer ${founder.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ passcode: "FounderSecret99!" })
    });
    assert.equal(claimRes.status, 200);

    // Non-founder CANNOT anchor Genesis Authority
    const badGen = await fetch(`${baseUrl}/api/genesis/anchor`, {
      method: "POST",
      headers: { Authorization: `Bearer ${alice.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ networkName: "FakeNet" })
    });
    assert.equal(badGen.status, 403);

    // Founder anchors Genesis Authority (Hybrid Ed25519 + ML-DSA-65)
    const genRes = await fetch(`${baseUrl}/api/genesis/anchor`, {
      method: "POST",
      headers: { Authorization: `Bearer ${founder.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ networkName: "AWENET Mainnet" })
    });
    assert.equal(genRes.status, 201);

    // Cannot overwrite Genesis Authority once anchored
    const genDup = await fetch(`${baseUrl}/api/genesis/anchor`, {
      method: "POST",
      headers: { Authorization: `Bearer ${founder.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ networkName: "HijackNet" })
    });
    assert.equal(genDup.status, 409);

    // DB trigger strictly blocks direct UPDATE/DELETE on genesis_authority
    assert.throws(() => srv.store.db.prepare("DELETE FROM genesis_authority").run());
    assert.throws(() => srv.store.db.prepare("UPDATE genesis_authority SET root_awe_id = 'x'").run());

    // Independent verification passes
    const verRes = await fetch(`${baseUrl}/api/genesis/verify`, { method: "POST" });
    const verJson = (await verRes.json()) as { verified: boolean; ed25519Valid: boolean; mlDsa65Valid: boolean };
    assert.equal(verJson.verified, true);
    assert.equal(verJson.ed25519Valid, true);
    assert.equal(verJson.mlDsa65Valid, true);

    // Signed network rules snapshot
    const signRuleRes = await fetch(`${baseUrl}/api/admin/rules/sign`, {
      method: "POST",
      headers: { Authorization: `Bearer ${founder.token}` }
    });
    assert.equal(signRuleRes.status, 201);

    // Recovery codes: generate 8, use 1 once, replay MUST fail
    const rcGen = await fetch(`${baseUrl}/api/security/recovery-codes/generate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${alice.token}` }
    });
    assert.equal(rcGen.status, 201);
    const { codes } = (await rcGen.json()) as { codes: string[] };
    assert.equal(codes.length, 8);

    const rcLogin = await fetch(`${baseUrl}/api/auth/recovery-login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identifier: alice.aweId, recoveryCode: codes[0], deviceLabel: "Phone" })
    });
    assert.equal(rcLogin.status, 200);
    const { token: recoveredToken } = (await rcLogin.json()) as { token: string };
    assert.ok(recoveredToken);

    const rcReplay = await fetch(`${baseUrl}/api/auth/recovery-login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identifier: alice.aweId, recoveryCode: codes[0] })
    });
    assert.equal(rcReplay.status, 401);

    // Key rotation & revocation (revoked_keys immutable trigger)
    const rotRes = await fetch(`${baseUrl}/api/security/keys/rotate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${alice.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ purpose: "signing", algorithm: "ML-DSA-65" })
    });
    assert.equal(rotRes.status, 201);
    const { id: keyId } = (await rotRes.json()) as { id: string };
    const revRes = await fetch(`${baseUrl}/api/security/keys/${keyId}/revoke`, {
      method: "POST",
      headers: { Authorization: `Bearer ${alice.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "Test rotation" })
    });
    assert.equal(revRes.status, 200);
    assert.throws(() => srv.store.db.prepare("DELETE FROM revoked_keys").run());

    // QR device pairing flow (single-use consumption)
    const qrCh = await fetch(`${baseUrl}/api/auth/qr/challenge`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceLabel: "Tablet", platform: "iPadOS" })
    });
    assert.equal(qrCh.status, 201);
    const { code } = (await qrCh.json()) as { code: string };

    const qrApp = await fetch(`${baseUrl}/api/auth/qr/approve`, {
      method: "POST",
      headers: { Authorization: `Bearer ${alice.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ code })
    });
    assert.equal(qrApp.status, 200);

    const qrPoll1 = await fetch(`${baseUrl}/api/auth/qr/poll/${code}`);
    assert.equal(qrPoll1.status, 200);
    const pollData = (await qrPoll1.json()) as { status: string; token: string };
    assert.equal(pollData.status, "approved");
    assert.ok(pollData.token);

    // Second poll MUST fail (single-use!)
    const qrPoll2 = await fetch(`${baseUrl}/api/auth/qr/poll/${code}`);
    assert.equal(qrPoll2.status, 409);

    // Remote session revocation immediately kills recoveredToken
    const ovRes = await fetch(`${baseUrl}/api/security/overview`, {
      headers: { Authorization: `Bearer ${alice.token}` }
    });
    const ov = (await ovRes.json()) as { sessions: Array<{ tokenPrefix: string; current: boolean }> };
    const other = ov.sessions.find(s => !s.current);
    assert.ok(other);
    const killRes = await fetch(`${baseUrl}/api/security/sessions/${other.tokenPrefix}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${alice.token}` }
    });
    assert.equal(killRes.status, 200);

    const afterKill = await fetch(`${baseUrl}/api/security/overview`, {
      headers: { Authorization: `Bearer ${recoveredToken}` }
    });
    // Either recoveredToken was killed or the QR session was killed — verify revoke-others kills remaining
    assert.ok([200, 401].includes(afterKill.status));
    await fetch(`${baseUrl}/api/security/sessions/revoke-others`, {
      method: "POST",
      headers: { Authorization: `Bearer ${alice.token}` }
    });
    const deadRes = await fetch(`${baseUrl}/api/security/overview`, {
      headers: { Authorization: `Bearer ${recoveredToken}` }
    });
    assert.equal(deadRes.status, 401);
  } finally {
    await srv.close();
    env.cleanup();
  }
});

test("ONECOIN Payment Module: 1-5% fees, separate acct_fees line, double-pay & SSRF guards, disputes, refunds & HMAC webhooks", async () => {
  const env = makeTempEnv();
  const srv = createAwenetServer({ dbPath: env.dbPath, uploadsDir: env.uploadsDir });
  await new Promise<void>(r => srv.httpServer.listen(0, "127.0.0.1", () => r()));
  const port = (srv.httpServer.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const founder = await registerEd25519User(baseUrl, "FounderBank");
    const merchantOwner = await registerEd25519User(baseUrl, "ShopOwner");
    const buyer = await registerEd25519User(baseUrl, "BuyerOne");

    await fetch(`${baseUrl}/api/admin/claim-founder`, {
      method: "POST",
      headers: { Authorization: `Bearer ${founder.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ passcode: "FounderSecret99!" })
    });

    // Fund buyer with 200 ONECOIN from treasury for production payment test
    const buyerAcct = ensureUserAccount(srv.store, buyer.aweId);
    postJournalEntry(srv.store, {
      idempotencyKey: "seed_buyer_test_200",
      entryType: "reward",
      memo: "Test funding",
      createdBy: founder.aweId,
      lines: [
        { accountId: "acct_treasury", direction: "debit", amountMinor: 200 * MINOR_PER_ONECOIN },
        { accountId: buyerAcct, direction: "credit", amountMinor: 200 * MINOR_PER_ONECOIN }
      ]
    });

    // Non-founder CANNOT change fee schedule
    const badFee = await fetch(`${baseUrl}/api/admin/payments/fee-schedule`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${buyer.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ checkoutBps: 300, subscriptionBps: 200, invoiceBps: 200, qrBps: 100 })
    });
    assert.equal(badFee.status, 403);

    // Founder CANNOT set fee outside 1%..5% (100..500 bps)
    const outRangeFee = await fetch(`${baseUrl}/api/admin/payments/fee-schedule`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${founder.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ checkoutBps: 900, subscriptionBps: 200, invoiceBps: 200, qrBps: 100 })
    });
    assert.equal(outRangeFee.status, 400);

    // Founder sets checkout fee to 3.00% (300 bps)
    const okFee = await fetch(`${baseUrl}/api/admin/payments/fee-schedule`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${founder.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ checkoutBps: 300, subscriptionBps: 150, invoiceBps: 250, qrBps: 100 })
    });
    assert.equal(okFee.status, 200);

    // SSRF guard blocks localhost webhook URLs
    const ssrfRes = await fetch(`${baseUrl}/api/payments/merchants`, {
      method: "POST",
      headers: { Authorization: `Bearer ${merchantOwner.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "EvilShop",
        environment: "production",
        webhookUrl: "http://127.0.0.1:8080/internal"
      })
    });
    assert.equal(ssrfRes.status, 400);

    // Create valid production merchant
    const mRes = await fetch(`${baseUrl}/api/payments/merchants`, {
      method: "POST",
      headers: { Authorization: `Bearer ${merchantOwner.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Ararat Books",
        domain: "books.awe",
        environment: "production",
        webhookUrl: "https://books.example.com/webhooks/onecoin"
      })
    });
    assert.equal(mRes.status, 201);
    const { oneTimeApiKey, oneTimeWebhookSecret } = (await mRes.json()) as {
      oneTimeApiKey: string;
      oneTimeWebhookSecret: string;
    };

    // External website creates payment intent using X-AWENET-API-KEY (100 ONECOIN @ 3% = 3 fee + 97 net)
    const piRes = await fetch(`${baseUrl}/api/payments/intents`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-AWENET-API-KEY": oneTimeApiKey },
      body: JSON.stringify({ amount: 100, paymentType: "checkout", description: "Hardcover Book", idempotencyKey: "ord_1001" })
    });
    assert.equal(piRes.status, 201);
    const { intent } = (await piRes.json()) as {
      intent: { id: string; amount: number; fee: number; net: number; feePercent: number; status: string };
    };
    assert.equal(intent.feePercent, 3);
    assert.equal(intent.fee, 3);
    assert.equal(intent.net, 97);

    // Unpaid verification MUST return verified: false (blocks fake client success!)
    const preVer = await fetch(`${baseUrl}/api/payments/intents/${intent.id}/verify`, { method: "POST" });
    assert.equal(((await preVer.json()) as { verified: boolean }).verified, false);

    // SQLite trigger locks payment_intents amount/fee
    assert.throws(() =>
      srv.store.db.prepare("UPDATE payment_intents SET amount_minor = 1 WHERE id = ?").run(intent.id)
    );

    // Enforce daily spending limit (buyer sets 50 ONECOIN cap -> 100 ONECOIN payment blocked!)
    await fetch(`${baseUrl}/api/security/limits`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${buyer.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ dailyLimitOnecoin: 50 })
    });
    const overLim = await fetch(`${baseUrl}/api/payments/intents/${intent.id}/pay`, {
      method: "POST",
      headers: { Authorization: `Bearer ${buyer.token}` }
    });
    assert.equal(overLim.status, 403);

    // Raise limit to 500 ONECOIN and pay
    await fetch(`${baseUrl}/api/security/limits`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${buyer.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ dailyLimitOnecoin: 500 })
    });
    const payRes = await fetch(`${baseUrl}/api/payments/intents/${intent.id}/pay`, {
      method: "POST",
      headers: { Authorization: `Bearer ${buyer.token}` }
    });
    assert.equal(payRes.status, 200);
    const payData = (await payRes.json()) as {
      intent: { finalityStatus: string; status: string };
      webhook: { signatureHmac: string; timestampSec: number };
    };
    assert.equal(payData.intent.status, "paid");
    assert.equal(payData.intent.finalityStatus, "locally_verified"); // Honest finality!

    // Double-pay MUST be rejected
    const doublePay = await fetch(`${baseUrl}/api/payments/intents/${intent.id}/pay`, {
      method: "POST",
      headers: { Authorization: `Bearer ${buyer.token}` }
    });
    assert.equal(doublePay.status, 409);

    // Verify exact double-entry balances (buyer: 100, merchant: 97, acct_fees: 3)
    assert.equal(getAccountBalanceMinor(srv.store, buyerAcct), 100 * MINOR_PER_ONECOIN);
    assert.equal(getAccountBalanceMinor(srv.store, `acct_user_${merchantOwner.aweId}`), 97 * MINOR_PER_ONECOIN);
    assert.equal(getAccountBalanceMinor(srv.store, "acct_fees"), 3 * MINOR_PER_ONECOIN);

    // Server-side webhook HMAC verification matches SDK verifier
    const whRes = await fetch(`${baseUrl}/api/payments/webhooks`, {
      headers: { Authorization: `Bearer ${merchantOwner.token}` }
    });
    const whList = (await whRes.json()) as {
      webhooks: Array<{ signatureHmac: string; payload: { timestamp: number } }>;
    };
    assert.ok(whList.webhooks.length >= 1);
    const raw = JSON.stringify(whList.webhooks[0].payload);
    assert.equal(
      verifyOnecoinWebhookSignature({
        webhookSecret: oneTimeWebhookSecret,
        timestampSec: whList.webhooks[0].payload.timestamp,
        rawPayloadJson: raw,
        signatureHeaderHex: computeWebhookSignature(oneTimeWebhookSecret, whList.webhooks[0].payload.timestamp, raw)
      }),
      true
    );

    // Buyer opens dispute -> Founder resolves with full atomic refund
    const dspRes = await fetch(`${baseUrl}/api/payments/disputes`, {
      method: "POST",
      headers: { Authorization: `Bearer ${buyer.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ paymentIntentId: intent.id, reason: "Item never arrived" })
    });
    assert.equal(dspRes.status, 201);
    const { id: disputeId } = (await dspRes.json()) as { id: string };

    const resDsp = await fetch(`${baseUrl}/api/admin/payments/disputes/${disputeId}/resolve`, {
      method: "POST",
      headers: { Authorization: `Bearer ${founder.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "resolved_refund", note: "Verified missing shipment" })
    });
    assert.equal(resDsp.status, 200);

    // Balances fully restored atomically!
    assert.equal(getAccountBalanceMinor(srv.store, buyerAcct), 200 * MINOR_PER_ONECOIN);
    assert.equal(getAccountBalanceMinor(srv.store, `acct_user_${merchantOwner.aweId}`), 0);
    assert.equal(getAccountBalanceMinor(srv.store, "acct_fees"), 0);
  } finally {
    await srv.close();
    env.cleanup();
  }
});
