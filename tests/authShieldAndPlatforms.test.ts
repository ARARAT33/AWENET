import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createAwenetServer } from "../server.ts";
import { base32Decode, base32Encode, computeTotpCode, verifyTotpWindow } from "../server/authSecurity.ts";
import { computeAweIdFromJwk } from "../server/crypto.ts";

async function startTempServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "awenet-auth-shield-"));
  const dbPath = path.join(dir, "awenet.sqlite3");
  const instance = createAwenetServer({ dbPath });
  await new Promise<void>(resolve => instance.httpServer.listen(0, "127.0.0.1", () => resolve()));
  const addr = instance.httpServer.address();
  if (!addr || typeof addr === "string") throw new Error("Failed to bind port");
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    instance,
    cleanup: async () => {
      await instance.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
}

async function registerAndLoginSecondSession(baseUrl: string, alias: string) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const publicKeyJwk = publicKey.export({ format: "jwk" }) as JsonWebKey;
  const { aweId } = computeAweIdFromJwk(publicKeyJwk);

  const regChalRes = await fetch(`${baseUrl}/api/auth/challenge`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ aweId, purpose: "register" })
  });
  const regChal = (await regChalRes.json()) as { nonce: string; transcript: string };
  const regSig = crypto.sign(null, Buffer.from(regChal.transcript, "utf8"), privateKey).toString("base64");
  const regRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      algorithm: "Ed25519",
      publicKeyJwk,
      alias,
      deviceLabel: "Session 1",
      devicePlatform: "Desktop",
      nonce: regChal.nonce,
      signature: regSig
    })
  });
  assert.equal(regRes.status, 201);
  const regData = (await regRes.json()) as { token: string };

  const loginChalRes = await fetch(`${baseUrl}/api/auth/challenge`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ aweId, purpose: "login" })
  });
  const loginChal = (await loginChalRes.json()) as { nonce: string; transcript: string };
  const loginSig = crypto.sign(null, Buffer.from(loginChal.transcript, "utf8"), privateKey).toString("base64");
  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      aweId,
      deviceLabel: "Session 2",
      devicePlatform: "Mobile",
      nonce: loginChal.nonce,
      signature: loginSig
    })
  });
  assert.equal(loginRes.status, 200);
  const loginData = (await loginRes.json()) as { token: string };

  return {
    aweId,
    token1: regData.token,
    token2: loginData.token,
    h1: { Authorization: `Bearer ${regData.token}`, "Content-Type": "application/json" },
    h2: { Authorization: `Bearer ${loginData.token}`, "Content-Type": "application/json" }
  };
}

test("Pure RFC 6238 TOTP & Base32 helpers enforce replay protection and drift bounds", () => {
  const raw = crypto.randomBytes(20);
  const b32 = base32Encode(raw);
  assert.deepEqual(base32Decode(b32), raw);

  const nowMs = 1_798_000_000_000;
  const step = Math.floor(nowMs / 30_000);
  const code = computeTotpCode(b32, step);
  assert.match(code, /^\d{6}$/);

  const ok = verifyTotpWindow(b32, code, nowMs, -1, 1);
  assert.equal(ok.valid, true);
  assert.equal(ok.matchedStep, step);

  // Replay same step -> rejected
  const replay = verifyTotpWindow(b32, code, nowMs, step, 1);
  assert.equal(replay.valid, false);
  assert.equal(replay.replayed, true);

  // Wrong code -> rejected
  const bad = verifyTotpWindow(b32, code === "000000" ? "111111" : "000000", nowMs, -1, 1);
  assert.equal(bad.valid, false);
  assert.equal(bad.replayed, false);

  // +1 drift allowed
  const nextCode = computeTotpCode(b32, step + 1);
  assert.equal(verifyTotpWindow(b32, nextCode, nowMs, step, 1).valid, true);
});

test("Auth Shield lifecycle: TOTP setup/confirm/verify/disable, policies, trusted devices & emergency panic lock", async () => {
  const srv = await startTempServer();
  try {
    const user = await registerAndLoginSecondSession(srv.baseUrl, "ShieldUser");

    // Unauthenticated rejected
    const unauth = await fetch(`${srv.baseUrl}/api/security/auth-shield`);
    assert.equal(unauth.status, 401);

    // Setup TOTP
    const setupRes = await fetch(`${srv.baseUrl}/api/security/totp/setup`, {
      method: "POST",
      headers: user.h1
    });
    assert.equal(setupRes.status, 200);
    const setup = (await setupRes.json()) as { secretBase32: string; otpauthUri: string };
    assert.ok(setup.otpauthUri.startsWith("otpauth://totp/AWENET"));

    // Invalid code rejected
    const badConfirm = await fetch(`${srv.baseUrl}/api/security/totp/confirm`, {
      method: "POST",
      headers: user.h1,
      body: JSON.stringify({ code: "999998" })
    });
    // Guard against 1-in-1M collision
    if (computeTotpCode(setup.secretBase32, Math.floor(Date.now() / 30_000)) !== "999998") {
      assert.equal(badConfirm.status, 400);
    }

    // Valid confirm activates 2FA
    const curStep = Math.floor(Date.now() / 30_000);
    const code1 = computeTotpCode(setup.secretBase32, curStep);
    const confirmRes = await fetch(`${srv.baseUrl}/api/security/totp/confirm`, {
      method: "POST",
      headers: user.h1,
      body: JSON.stringify({ code: code1 })
    });
    assert.equal(confirmRes.status, 200);

    // Replay same code rejected
    const replayRes = await fetch(`${srv.baseUrl}/api/security/totp/verify`, {
      method: "POST",
      headers: user.h1,
      body: JSON.stringify({ code: code1 })
    });
    assert.equal(replayRes.status, 400);
    const replayJson = (await replayRes.json()) as { error: string };
    assert.equal(replayJson.error, "code_replayed");

    // Next step code verifies cleanly
    const code2 = computeTotpCode(setup.secretBase32, curStep + 1);
    const verifyRes = await fetch(`${srv.baseUrl}/api/security/totp/verify`, {
      method: "POST",
      headers: user.h1,
      body: JSON.stringify({ code: code2 })
    });
    assert.equal(verifyRes.status, 200);
    const verifyJson = (await verifyRes.json()) as { verified: boolean; receipt: string };
    assert.equal(verifyJson.verified, true);
    assert.ok(verifyJson.receipt.length >= 16);

    // Policy update
    const polRes = await fetch(`${srv.baseUrl}/api/security/policy`, {
      method: "PUT",
      headers: user.h1,
      body: JSON.stringify({ require2faForTransfers: true, require2faForAdmin: true, idleLockMinutes: 15 })
    });
    assert.equal(polRes.status, 200);

    // Trusted device add/list/delete
    const tdRes = await fetch(`${srv.baseUrl}/api/security/devices/trust`, {
      method: "POST",
      headers: user.h1,
      body: JSON.stringify({ label: "Ararat Workstation", platform: "Desktop" })
    });
    assert.equal(tdRes.status, 201);
    const td = (await tdRes.json()) as { id: string };

    const shieldRes = await fetch(`${srv.baseUrl}/api/security/auth-shield`, { headers: user.h1 });
    assert.equal(shieldRes.status, 200);
    const shield = (await shieldRes.json()) as {
      shieldLevel: string;
      activeSessionsCount: number;
      trustedDevices: Array<{ id: string }>;
    };
    assert.equal(shield.shieldLevel, "Maximum");
    assert.equal(shield.activeSessionsCount, 2);
    assert.equal(shield.trustedDevices.length, 1);

    const tdDel = await fetch(`${srv.baseUrl}/api/security/devices/${td.id}`, {
      method: "DELETE",
      headers: user.h1
    });
    assert.equal(tdDel.status, 200);

    // Emergency panic lock terminates session 2 while keeping session 1 alive
    const panicRes = await fetch(`${srv.baseUrl}/api/security/panic-lock`, {
      method: "POST",
      headers: user.h1
    });
    assert.equal(panicRes.status, 200);
    const panicJson = (await panicRes.json()) as { revokedSessions: number };
    assert.equal(panicJson.revokedSessions, 1);

    const s1Check = await fetch(`${srv.baseUrl}/api/security/auth-shield`, { headers: user.h1 });
    assert.equal(s1Check.status, 200);
    const s2Check = await fetch(`${srv.baseUrl}/api/security/auth-shield`, { headers: user.h2 });
    assert.equal(s2Check.status, 401);
  } finally {
    await srv.cleanup();
  }
});

test("Tri-platform AWENET Versia net packaging assets exist and parse cleanly", () => {
  const root = process.cwd();
  const tauriConf = JSON.parse(fs.readFileSync(path.join(root, "src-tauri/tauri.conf.json"), "utf8")) as {
    productName: string;
    version: string;
  };
  assert.equal(tauriConf.productName, "AWENET Versia net");
  assert.equal(tauriConf.version, "1.0.0");

  const capConf = JSON.parse(fs.readFileSync(path.join(root, "capacitor.config.json"), "utf8")) as { appName: string };
  assert.equal(capConf.appName, "AWENET");

  for (const rel of [
    "deploy/Dockerfile",
    "deploy/docker-compose.yml",
    "deploy/Caddyfile",
    "scripts/awenet-node-daemon.ts",
    "public/pwa-192x192.png",
    "public/pwa-512x512.png",
    "public/pwa-maskable-512x512.png",
    "public/apple-touch-icon.png"
  ]) {
    assert.ok(fs.existsSync(path.join(root, rel)), `Missing expected platform asset: ${rel}`);
  }
});
