import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createAwenetServer } from "../server.ts";
import { computeAweIdFromJwk } from "../server/crypto.ts";
import { getAdminVaultPaths } from "../server/adminAnchor.ts";

async function startTempServer(name: string, fixedDir?: string) {
  const dir = fixedDir || fs.mkdtempSync(path.join(os.tmpdir(), `awenet-${name}-`));
  const dbPath = path.join(dir, "awenet.sqlite3");
  const instance = createAwenetServer({ dbPath, uploadsDir: path.join(dir, "uploads") });
  await new Promise<void>(resolve => instance.httpServer.listen(0, "127.0.0.1", () => resolve()));
  const addr = instance.httpServer.address();
  if (!addr || typeof addr === "string") throw new Error("Failed to bind ephemeral port");
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return { dir, baseUrl, instance };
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
      deviceLabel: "Anchor Test",
      devicePlatform: "Node",
      nonce: chal.nonce,
      signature
    })
  });
  assert.equal(regRes.status, 201);
  return (await regRes.json()) as { token: string; identity: { aweId: string; uid: string } };
}

test("Multi-location immutable Admin Vault & Firebase receipt enforcement across restarts", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "awenet-anchor-"));
  let server = await startTempServer("anchor-1", dir);
  const prevPass = process.env.AWENET_FOUNDER_PASSCODE;
  delete process.env.AWENET_FOUNDER_PASSCODE;

  try {
    const founder = await registerUser(server.baseUrl, "FounderOne");
    const attacker = await registerUser(server.baseUrl, "NormalNeter");
    const founderHeaders = { "Content-Type": "application/json", Authorization: `Bearer ${founder.token}` };
    const attackerHeaders = { "Content-Type": "application/json", Authorization: `Bearer ${attacker.token}` };

    // 1. Founder claims & seals permanently — and permanently receives reserved UID "ararat33"
    const claimRes = await fetch(`${server.baseUrl}/api/admin/claim-founder`, {
      method: "POST",
      headers: founderHeaders,
      body: JSON.stringify({ passcode: "UltraSecurePass77!" })
    });
    assert.equal(claimRes.status, 200);
    const claimJson = (await claimRes.json()) as { ok: boolean; identity: { aweId: string; uid: string; role: string } };
    assert.equal(claimJson.identity.role, "founder");
    assert.equal(claimJson.identity.uid, "ararat33");

    // 1b. Founder cannot change UID away from permanent ararat33
    const founderUidChange = await fetch(`${server.baseUrl}/api/identities/uid`, {
      method: "PATCH",
      headers: founderHeaders,
      body: JSON.stringify({ uid: "other1234" })
    });
    assert.equal(founderUidChange.status, 403);
    const founderUidBody = (await founderUidChange.json()) as { error: string };
    assert.equal(founderUidBody.error, "founder_uid_immutable");

    // 1c. Regular user cannot claim UID ararat33, alias ararat33, or duplicate another user's UID
    const attackerTakeArarat33 = await fetch(`${server.baseUrl}/api/identities/uid`, {
      method: "PATCH",
      headers: attackerHeaders,
      body: JSON.stringify({ uid: "ararat33" })
    });
    assert.equal(attackerTakeArarat33.status, 403);

    const attackerAliasArarat33 = await fetch(`${server.baseUrl}/api/identities/me`, {
      method: "PATCH",
      headers: attackerHeaders,
      body: JSON.stringify({ alias: "ararat33", bio: "" })
    });
    assert.equal(attackerAliasArarat33.status, 403);

    // Check duplicate UID rejection between two regular users
    const peer = await registerUser(server.baseUrl, "UniquePeer1");
    const peerHeaders = { "Content-Type": "application/json", Authorization: `Bearer ${peer.token}` };
    const peerUidSet = await fetch(`${server.baseUrl}/api/identities/uid`, {
      method: "PATCH",
      headers: peerHeaders,
      body: JSON.stringify({ uid: "peeruniq9" })
    });
    assert.equal(peerUidSet.status, 200);

    const attackerDuplicateUid = await fetch(`${server.baseUrl}/api/identities/uid`, {
      method: "PATCH",
      headers: attackerHeaders,
      body: JSON.stringify({ uid: "PEERUNIQ9" })
    });
    assert.equal(attackerDuplicateUid.status, 409);

    // Availability endpoint blocks ararat33 for both alias and uid
    const availRes = await fetch(`${server.baseUrl}/api/auth/check-availability?alias=ararat33&uid=ararat33`);
    assert.equal(availRes.status, 200);
    const availJson = (await availRes.json()) as { aliasAvailable: boolean; uidAvailable: boolean };
    assert.equal(availJson.aliasAvailable, false);
    assert.equal(availJson.uidAvailable, false);

    // 2. Verify SQLite + Disk Vault + Backup Archive mirrors all match
    const statusRes = await fetch(`${server.baseUrl}/api/admin/status`, { headers: founderHeaders });
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as {
      isFounder: boolean;
      founderLocked: boolean;
      anchorIntegrityOk: boolean;
      anchor: { founderAweId: string; sealChecksum: string };
      mirrors: { sqlitePrimary: boolean; diskVault: boolean; backupArchive: boolean; federationReady: boolean };
    };
    assert.equal(statusJson.isFounder, true);
    assert.equal(statusJson.founderLocked, true);
    assert.equal(statusJson.anchorIntegrityOk, true);
    assert.equal(statusJson.anchor.founderAweId, founder.identity.aweId);
    assert.match(statusJson.anchor.sealChecksum, /^[a-f0-9]{64}$/);
    assert.deepEqual(statusJson.mirrors, {
      sqlitePrimary: true,
      diskVault: true,
      backupArchive: true,
      federationReady: true
    });

    const vaultPaths = getAdminVaultPaths(server.instance.store);
    assert.ok(fs.existsSync(vaultPaths.diskVaultSealPath), "Expected disk vault seal file");
    assert.ok(fs.existsSync(vaultPaths.backupArchiveSealPath), "Expected backup archive seal file");

    // 3. Regular user cannot claim Founder or post Firebase Anchor receipt
    const attackerClaim = await fetch(`${server.baseUrl}/api/admin/claim-founder`, {
      method: "POST",
      headers: attackerHeaders,
      body: JSON.stringify({ passcode: "HijackPass99!" })
    });
    assert.equal(attackerClaim.status, 403);

    const attackerAnchor = await fetch(`${server.baseUrl}/api/admin/anchor-receipt`, {
      method: "POST",
      headers: attackerHeaders,
      body: JSON.stringify({
        projectId: "cogent-muse-s71nt",
        databaseId: "db",
        ownerUid: "evil_uid",
        sealChecksum: statusJson.anchor.sealChecksum
      })
    });
    assert.equal(attackerAnchor.status, 403);

    // 4. Reject mismatched checksum on Firebase receipt
    const badChecksumRes = await fetch(`${server.baseUrl}/api/admin/anchor-receipt`, {
      method: "POST",
      headers: founderHeaders,
      body: JSON.stringify({
        projectId: "cogent-muse-s71nt",
        databaseId: "ai-studio-awenet-ac151e1f-3f79-42df-b6cc-8546ede8f5cb",
        ownerUid: "firebase_founder_uid_1",
        sealChecksum: "0".repeat(64)
      })
    });
    assert.equal(badChecksumRes.status, 400);

    // 5. Record real Firebase Anchor receipt (write-once)
    const okReceipt = await fetch(`${server.baseUrl}/api/admin/anchor-receipt`, {
      method: "POST",
      headers: founderHeaders,
      body: JSON.stringify({
        projectId: "cogent-muse-s71nt",
        databaseId: "ai-studio-awenet-ac151e1f-3f79-42df-b6cc-8546ede8f5cb",
        ownerUid: "firebase_founder_uid_1",
        sealChecksum: statusJson.anchor.sealChecksum
      })
    });
    assert.equal(okReceipt.status, 200);
    assert.ok(fs.existsSync(vaultPaths.diskFirebaseReceiptPath));
    assert.ok(fs.existsSync(vaultPaths.backupFirebaseReceiptPath));

    // 6. Reassigning Firebase Anchor ownerUid MUST fail immutably
    const hijackReceipt = await fetch(`${server.baseUrl}/api/admin/anchor-receipt`, {
      method: "POST",
      headers: founderHeaders,
      body: JSON.stringify({
        projectId: "cogent-muse-s71nt",
        databaseId: "ai-studio-awenet-ac151e1f-3f79-42df-b6cc-8546ede8f5cb",
        ownerUid: "different_owner_uid",
        sealChecksum: statusJson.anchor.sealChecksum
      })
    });
    assert.equal(hijackReceipt.status, 403);

    // 7. Public federation manifest exposes zero-PII adminAnchor digest & firebaseAnchored: true
    const fedRes = await fetch(`${server.baseUrl}/api/federation/info`);
    assert.equal(fedRes.status, 200);
    const fedJson = (await fedRes.json()) as {
      adminAnchor: {
        sealed: boolean;
        integrityOk: boolean;
        founderAweId: string;
        sealChecksum: string;
        firebaseAnchored: boolean;
      };
    };
    assert.equal(fedJson.adminAnchor.sealed, true);
    assert.equal(fedJson.adminAnchor.integrityOk, true);
    assert.equal(fedJson.adminAnchor.founderAweId, founder.identity.aweId);
    assert.equal(fedJson.adminAnchor.sealChecksum, statusJson.anchor.sealChecksum);
    assert.equal(fedJson.adminAnchor.firebaseAnchored, true);
    assert.equal(JSON.stringify(fedJson).includes("araratavetisyan"), false);

    // 8. Even if primary SQLite DB files are deleted, surviving disk seals block another identity claiming Admin, and register with alias ararat33 is blocked!
    await server.instance.close();
    for (const f of ["awenet.sqlite3", "awenet.sqlite3-wal", "awenet.sqlite3-shm"]) {
      const p = path.join(dir, f);
      if (fs.existsSync(p)) fs.unlinkSync(p);
    }
    server = await startTempServer("anchor-2", dir);
    const intruder = await registerUser(server.baseUrl, "NewcomerAfterWipe");
    const intruderClaim = await fetch(`${server.baseUrl}/api/admin/claim-founder`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${intruder.token}` },
      body: JSON.stringify({ passcode: "IntruderPass88!" })
    });
    assert.equal(intruderClaim.status, 403);
    const intruderBody = (await intruderClaim.json()) as { error: string };
    assert.equal(intruderBody.error, "founder_sealed_on_disk");

    // Verify alias "ararat33" registration is blocked even on a fresh server
    const { publicKey: rPub, privateKey: rPriv } = crypto.generateKeyPairSync("ed25519");
    const rJwk = rPub.export({ format: "jwk" }) as JsonWebKey;
    const { aweId: rAweId } = computeAweIdFromJwk(rJwk);
    const rChalRes = await fetch(`${server.baseUrl}/api/auth/challenge`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ aweId: rAweId, purpose: "register" })
    });
    const rChal = (await rChalRes.json()) as { nonce: string; transcript: string };
    const rSig = crypto.sign(null, Buffer.from(rChal.transcript, "utf8"), rPriv).toString("base64");
    const rReg = await fetch(`${server.baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        algorithm: "Ed25519",
        publicKeyJwk: rJwk,
        alias: "ararat33",
        deviceLabel: "Blocked",
        devicePlatform: "Node",
        nonce: rChal.nonce,
        signature: rSig
      })
    });
    assert.equal(rReg.status, 409);
    const rRegBody = (await rReg.json()) as { error: string };
    assert.equal(rRegBody.error, "reserved_founder_uid");
  } finally {
    if (prevPass === undefined) delete process.env.AWENET_FOUNDER_PASSCODE;
    else process.env.AWENET_FOUNDER_PASSCODE = prevPass;
    await server.instance.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
