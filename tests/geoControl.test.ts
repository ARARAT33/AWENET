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
      deviceLabel: "Geo Test",
      devicePlatform: "Node",
      nonce: chal.nonce,
      signature
    })
  });
  assert.equal(regRes.status, 201);
  return (await regRes.json()) as { token: string; identity: { aweId: string; uid: string } };
}

test("GeoControl: Admin regional map policies, firewall blocking, regional inspector & seasonal UI", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "awenet-geo-"));
  const server = createAwenetServer({ dbPath: path.join(dir, "awenet.sqlite3"), uploadsDir: path.join(dir, "uploads") });
  await new Promise<void>(resolve => server.httpServer.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.httpServer.address();
  if (!addr || typeof addr === "string") throw new Error("Failed to bind port");
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const prevPass = process.env.AWENET_FOUNDER_PASSCODE;
  const prevGemini = process.env.GEMINI_API_KEY;
  delete process.env.AWENET_FOUNDER_PASSCODE;
  delete process.env.GEMINI_API_KEY;

  try {
    const founder = await registerUser(baseUrl, "FounderGeo");
    const neter = await registerUser(baseUrl, "NeterGeo");
    const founderHeaders = { "Content-Type": "application/json", Authorization: `Bearer ${founder.token}` };
    const neterHeaders = { "Content-Type": "application/json", Authorization: `Bearer ${neter.token}` };

    const claimRes = await fetch(`${baseUrl}/api/admin/claim-founder`, {
      method: "POST",
      headers: founderHeaders,
      body: JSON.stringify({ passcode: "GeoAdminPass88!" })
    });
    assert.equal(claimRes.status, 200);

    // Seed a node in Armenia (AM-Yerevan) and a published site owned by Neter
    const nodeRes = await fetch(`${baseUrl}/api/nodes/register`, {
      method: "POST",
      headers: neterHeaders,
      body: JSON.stringify({
        nodeId: "node_am_yerevan_1",
        clusterName: "Ararat-Mesh",
        regionBucket: "AM-Yerevan",
        protocol: "WebSocket",
        multiaddr: "/dns4/yerevan.awenet/tcp/443",
        cpuCores: 8,
        gpuPercent: 50,
        ramGb: 32,
        storageGb: 500,
        bandwidthMbps: 1000,
        priceCpuMinor: 10,
        priceGpuMinor: 20,
        priceRamMinor: 5,
        priceStorageMinor: 2,
        priceBandwidthMinor: 1
      })
    });
    assert.equal(nodeRes.status, 201);

    // 1. Non-founder cannot edit regional geo policies
    const forb = await fetch(`${baseUrl}/api/admin/geo/policies/AM`, {
      method: "PUT",
      headers: neterHeaders,
      body: JSON.stringify({
        accessMode: "privileged_vip",
        restrictions: {
          disableApps: false,
          disablePublishing: false,
          disableStore: false,
          disableMessenger: false,
          disableCloud: false,
          transferLimitOne: 0,
          blockedNotice: "x"
        },
        privileges: { feeDiscountPct: 25, rewardMultiplier: 1.5, priorityRelay: true, badgeLabel: "VIP" },
        uiTheme: {
          presetId: "new_year",
          customName: "NY AM",
          accentHex: "#F5C563",
          tealHex: "#34D399",
          canvasBgHex: "#0B111E",
          surfaceBgHex: "#131C2E",
          textHex: "#F8FAFC",
          particleEffect: "snow",
          greeting: "Happy New Year",
          customCss: ""
        }
      })
    });
    assert.equal(forb.status, 403);

    // 2. Founder configures Armenia (AM) with VIP + New Year seasonal snow UI, and Europe (EU) with block_requests
    const amPut = await fetch(`${baseUrl}/api/admin/geo/policies/AM`, {
      method: "PUT",
      headers: founderHeaders,
      body: JSON.stringify({
        accessMode: "privileged_vip",
        restrictions: {
          disableApps: false,
          disablePublishing: false,
          disableStore: false,
          disableMessenger: false,
          disableCloud: false,
          transferLimitOne: 0,
          blockedNotice: "Restricted"
        },
        privileges: { feeDiscountPct: 40, rewardMultiplier: 2, priorityRelay: true, badgeLabel: "AM VIP" },
        uiTheme: {
          presetId: "new_year",
          customName: "Ամանորյա Հայաստան",
          accentHex: "#F5C563",
          tealHex: "#34D399",
          canvasBgHex: "#0B111E",
          surfaceBgHex: "#131C2E",
          textHex: "#F8FAFC",
          particleEffect: "snow",
          greeting: "Շնորհավոր Ամանոր",
          customCss: ""
        }
      })
    });
    assert.equal(amPut.status, 200);

    const euPut = await fetch(`${baseUrl}/api/admin/geo/policies/EU`, {
      method: "PUT",
      headers: founderHeaders,
      body: JSON.stringify({
        accessMode: "block_requests",
        restrictions: {
          disableApps: true,
          disablePublishing: false,
          disableStore: false,
          disableMessenger: false,
          disableCloud: false,
          transferLimitOne: 0,
          blockedNotice: "EU corridor paused by Admin."
        },
        privileges: { feeDiscountPct: 0, rewardMultiplier: 1, priorityRelay: false, badgeLabel: "" },
        uiTheme: {
          presetId: "winter",
          customName: "EU Winter",
          accentHex: "#7DD3FC",
          tealHex: "#38BDF8",
          canvasBgHex: "#08101C",
          surfaceBgHex: "#0F1B2D",
          textHex: "#F0F9FF",
          particleEffect: "frost",
          greeting: "Winter Notice",
          customCss: ""
        }
      })
    });
    assert.equal(euPut.status, 200);

    // 3. Regular user from DE (continent EU) gets blocked (451), while Founder Admin from DE bypasses block!
    const blockedDe = await fetch(`${baseUrl}/api/nodes`, {
      headers: { ...neterHeaders, "x-awenet-geo": "DE" }
    });
    assert.equal(blockedDe.status, 451);
    const blockedJson = (await blockedDe.json()) as { error: string; regionCode: string };
    assert.equal(blockedJson.error, "geo_blocked");
    assert.equal(blockedJson.regionCode, "EU");

    const founderBypassDe = await fetch(`${baseUrl}/api/nodes`, {
      headers: { ...founderHeaders, "x-awenet-geo": "DE" }
    });
    assert.equal(founderBypassDe.status, 200);

    // 4. GET /api/geo/active returns Armenia seasonal theme & VIP perks
    const activeAm = await fetch(`${baseUrl}/api/geo/active`, {
      headers: { "x-awenet-geo": "AM" }
    });
    assert.equal(activeAm.status, 200);
    const activeJson = (await activeAm.json()) as {
      matchedPolicyCode: string;
      effective: { uiTheme: { presetId: string; particleEffect: string }; privileges: { feeDiscountPct: number } };
    };
    assert.equal(activeJson.matchedPolicyCode, "AM");
    assert.equal(activeJson.effective.uiTheme.presetId, "new_year");
    assert.equal(activeJson.effective.uiTheme.particleEffect, "snow");
    assert.equal(activeJson.effective.privileges.feeDiscountPct, 40);

    // 5. Admin inspects AM resources -> finds Yerevan node & operator
    const inspectAm = await fetch(`${baseUrl}/api/admin/geo/inspect?code=AM`, { headers: founderHeaders });
    assert.equal(inspectAm.status, 200);
    const inspectJson = (await inspectAm.json()) as {
      nodes: Array<{ nodeId: string }>;
      operators: Array<{ aweId: string }>;
    };
    assert.ok(inspectJson.nodes.some(n => n.nodeId === "node_am_yerevan_1"));
    assert.ok(inspectJson.operators.some(o => o.aweId === neter.identity.aweId));

    // 6. AI theme designer fails honestly with 503 when GEMINI_API_KEY is absent
    const aiNoKey = await fetch(`${baseUrl}/api/admin/geo/ai-theme`, {
      method: "POST",
      headers: founderHeaders,
      body: JSON.stringify({ regionCode: "AM", regionName: "Armenia", prompt: "Spring pink sakura" })
    });
    assert.equal(aiNoKey.status, 503);
    const aiJson = (await aiNoKey.json()) as { error: string };
    assert.equal(aiJson.error, "ai_not_configured");
  } finally {
    if (prevPass !== undefined) process.env.AWENET_FOUNDER_PASSCODE = prevPass;
    if (prevGemini !== undefined) process.env.GEMINI_API_KEY = prevGemini;
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
