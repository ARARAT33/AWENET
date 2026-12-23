import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createAwenetServer } from "../server.ts";
import { computeAweIdFromJwk } from "../server/crypto.ts";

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
      deviceLabel: "Complaint Test",
      devicePlatform: "Node",
      nonce: chal.nonce,
      signature
    })
  });
  assert.equal(regRes.status, 201);
  return (await regRes.json()) as { token: string; identity: { aweId: string; uid: string } };
}

test("User Complaints -> Discretionary Founder Review workflow", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "awenet-complaints-"));
  const server = createAwenetServer({ dbPath: path.join(dir, "awenet.sqlite3"), uploadsDir: path.join(dir, "uploads") });
  await new Promise<void>(resolve => server.httpServer.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.httpServer.address();
  if (!addr || typeof addr === "string") throw new Error("Failed to bind port");
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const prevPass = process.env.AWENET_FOUNDER_PASSCODE;
  delete process.env.AWENET_FOUNDER_PASSCODE;

  try {
    const founder = await registerUser(baseUrl, "FounderAdmin");
    const neter = await registerUser(baseUrl, "CitizenOne");
    const founderHeaders = { "Content-Type": "application/json", Authorization: `Bearer ${founder.token}` };
    const neterHeaders = { "Content-Type": "application/json", Authorization: `Bearer ${neter.token}` };

    const claimRes = await fetch(`${baseUrl}/api/admin/claim-founder`, {
      method: "POST",
      headers: founderHeaders,
      body: JSON.stringify({ passcode: "ComplaintAdmin99!" })
    });
    assert.equal(claimRes.status, 200);

    // 1. User submits complaint
    const createRes = await fetch(`${baseUrl}/api/complaints`, {
      method: "POST",
      headers: neterHeaders,
      body: JSON.stringify({
        category: "payments",
        targetRef: "order_123",
        subject: "Delayed settlement review",
        body: "Please inspect payment confirmation delay on node pool."
      })
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as {
      complaint: { id: string; status: string; resolutionGuaranteed: boolean };
      disclaimer: string;
    };
    assert.equal(created.complaint.status, "open");
    assert.equal(created.complaint.resolutionGuaranteed, false);
    assert.ok(created.disclaimer.toLowerCase().includes("not guarantee"));

    // 2. Non-founder cannot view admin queue or decide complaints
    const forbiddenQueue = await fetch(`${baseUrl}/api/admin/complaints`, { headers: neterHeaders });
    assert.equal(forbiddenQueue.status, 403);
    const forbiddenPatch = await fetch(`${baseUrl}/api/admin/complaints/${created.complaint.id}`, {
      method: "PATCH",
      headers: neterHeaders,
      body: JSON.stringify({ status: "resolved" })
    });
    assert.equal(forbiddenPatch.status, 403);

    // 3. Founder views queue and exercises discretion (can decline or resolve)
    const adminListRes = await fetch(`${baseUrl}/api/admin/complaints`, { headers: founderHeaders });
    assert.equal(adminListRes.status, 200);
    const adminList = (await adminListRes.json()) as {
      complaints: Array<{ id: string }>;
      summary: { open: number; total: number };
    };
    assert.equal(adminList.summary.open, 1);
    assert.equal(adminList.complaints.length, 1);

    const declineRes = await fetch(`${baseUrl}/api/admin/complaints/${created.complaint.id}`, {
      method: "PATCH",
      headers: founderHeaders,
      body: JSON.stringify({ status: "declined", adminNote: "Insufficient proof attached." })
    });
    assert.equal(declineRes.status, 200);
    const declinedJson = (await declineRes.json()) as {
      complaint: { status: string; adminNote: string; resolutionGuaranteed: boolean };
    };
    assert.equal(declinedJson.complaint.status, "declined");
    assert.equal(declinedJson.complaint.adminNote, "Insufficient proof attached.");
    assert.equal(declinedJson.complaint.resolutionGuaranteed, false);

    // 4. User sees updated discretionary decision in /api/complaints/mine
    const mineRes = await fetch(`${baseUrl}/api/complaints/mine`, { headers: neterHeaders });
    assert.equal(mineRes.status, 200);
    const mineJson = (await mineRes.json()) as { complaints: Array<{ status: string; adminNote: string }> };
    assert.equal(mineJson.complaints[0].status, "declined");
    assert.equal(mineJson.complaints[0].adminNote, "Insufficient proof attached.");
  } finally {
    if (prevPass !== undefined) process.env.AWENET_FOUNDER_PASSCODE = prevPass;
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
