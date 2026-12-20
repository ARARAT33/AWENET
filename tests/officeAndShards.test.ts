import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createAwenetServer } from "../server";
import { computeAweIdFromJwk } from "../server/crypto";
import {
  BUILTIN_STORAGE_SERVERS,
  reconstructBufferFromServerShards,
  removeServerReplicaForFile,
  verifyFileShardsOnDisk,
  writeFileShardsAcrossServers
} from "../server/shardLogic";
import {
  createDefaultSheet,
  createDefaultSlideDeck,
  evaluateSheetCell,
  exportSlideDeckToHtml,
  getDocumentStats,
  parseCsvToSheet,
  parseSlideDeck,
  sanitizeRichHtml,
  sheetToCsv
} from "../src/utils/officeFormat";

test("Pure shardLogic replicates across multiple servers, survives single-server outage, and reconstructs byte-for-byte", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "awenet-shards-"));
  try {
    // 140 KB buffer -> 3 chunks of 64 KB / 64 KB / 12 KB
    const original = crypto.randomBytes(140 * 1024);
    const { cid, chunks, placements } = writeFileShardsAcrossServers({
      uploadsDir: tmpDir,
      fileId: "file_test_1",
      buffer: original,
      servers: BUILTIN_STORAGE_SERVERS,
      replicationFactor: 3
    });

    assert.ok(cid.startsWith("cid:sha256:"));
    assert.equal(chunks.length, 3);
    assert.equal(placements.length, 4); // Rotated chunks span all 4 pool servers cleanly

    // Initial verification passes on all assigned servers
    const verify1 = verifyFileShardsOnDisk({
      uploadsDir: tmpDir,
      fileId: "file_test_1",
      chunks,
      placements
    });
    assert.equal(verify1.allChunksRecoverable, true);
    assert.equal(verify1.fullyReplicated, true);
    assert.equal(verify1.healthyServers, 4);

    // Simulate outage: wipe srv-eu-core directory completely
    const wiped = removeServerReplicaForFile({
      uploadsDir: tmpDir,
      fileId: "file_test_1",
      serverId: "srv-eu-core"
    });
    assert.equal(wiped, true);

    const verify2 = verifyFileShardsOnDisk({
      uploadsDir: tmpDir,
      fileId: "file_test_1",
      chunks,
      placements
    });
    assert.equal(verify2.allChunksRecoverable, true);
    assert.equal(verify2.fullyReplicated, false);
    assert.equal(verify2.healthyServers, 3);

    // Byte-for-byte reconstruction succeeds from surviving servers
    const rebuilt = reconstructBufferFromServerShards({
      uploadsDir: tmpDir,
      fileId: "file_test_1",
      chunks,
      serverIds: BUILTIN_STORAGE_SERVERS.map(s => s.serverId)
    });
    assert.ok(rebuilt);
    assert.equal(Buffer.compare(rebuilt.buffer, original), 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Pure officeFormat sanitizes HTML safely, evaluates spreadsheets (=SUM, =AVG, math), and exports standalone slides", () => {
  const dirty = '<h1>Spec</h1><script>alert(1)</script><p onclick="evil()">Hello <a href="javascript:alert(2)">link</a></p>';
  const clean = sanitizeRichHtml(dirty);
  assert.ok(!clean.includes("<script>"));
  assert.ok(!clean.includes("onclick"));
  assert.ok(!clean.includes("javascript:"));
  assert.ok(clean.includes("<h1>Spec</h1>"));

  const stats = getDocumentStats("<h1>Title</h1><p>One two three four.</p>");
  assert.equal(stats.words, 5);

  const deck = createDefaultSlideDeck("AWENET 1.0 Deck");
  const parsedDeck = parseSlideDeck(JSON.stringify(deck));
  assert.equal(parsedDeck.slides.length, 3);
  const deckHtml = exportSlideDeckToHtml("AWENET 1.0 Deck", parsedDeck);
  assert.ok(deckHtml.includes("AWENET 1.0 Deck"));
  assert.ok(deckHtml.includes("Resilient Multi-Server Vault"));

  const sheet = createDefaultSheet();
  // Row 3 (index 3) has =SUM(B1:B3) => 3 + 4 + 3 = 10
  assert.equal(evaluateSheetCell(sheet.rows[3][1], sheet, 3, 1).display, "10");
  // Row 4 (index 4) has =AVG(E1:E3) => (1.20 + 0.85 + 0.45)/3 = 0.83
  assert.equal(evaluateSheetCell(sheet.rows[4][4], sheet, 4, 4).display, "0.83");
  const csv = sheetToCsv(sheet);
  assert.ok(csv.includes("Total,10,252,Auto,2.5"));
  const roundTrip = parseCsvToSheet(csv);
  assert.equal(roundTrip.columns[0], "Item");
  assert.equal(roundTrip.rows[0][0], "Core Bundle");
});

test("HTTP integration: /api/health v1.0.0, multi-server /api/files failover + heal, and typed /api/work/docs", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "awenet-http-10-"));
  const srv = createAwenetServer({
    dbPath: path.join(dir, "awenet.sqlite3"),
    uploadsDir: path.join(dir, "uploads")
  });
  await new Promise<void>(resolve => srv.httpServer.listen(0, "127.0.0.1", resolve));
  const addr = srv.httpServer.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Version 1.0.0 reported in /api/health
    const hRes = await fetch(`${baseUrl}/api/health`);
    const health = (await hRes.json()) as Record<string, unknown>;
    assert.equal(health.version, "1.0.0");
    assert.equal(health.release, "AWENET 1.0");

    // 2. Register an operator
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const publicKeyJwk = publicKey.export({ format: "jwk" }) as JsonWebKey;
    const { aweId } = computeAweIdFromJwk(publicKeyJwk);
    const sign = (msg: string) => crypto.sign(null, Buffer.from(msg, "utf8"), privateKey).toString("base64");

    const chRes = await fetch(`${baseUrl}/api/auth/challenge`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ aweId, purpose: "register" })
    });
    const ch = (await chRes.json()) as { nonce: string; transcript: string };
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        algorithm: "Ed25519",
        publicKeyJwk,
        alias: "ReleaseTester",
        nonce: ch.nonce,
        signature: sign(ch.transcript)
      })
    });
    assert.equal(regRes.status, 201);
    const { token } = (await regRes.json()) as { token: string };
    const headers = { "content-type": "application/json", authorization: `Bearer ${token}` };

    // 3. Upload file replicated to 3 servers
    const payloadText = "AWENET 1.0 Multi-Server Document Payload";
    const upRes = await fetch(`${baseUrl}/api/files`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        name: "release-notes.md",
        mimeType: "text/markdown",
        contentBase64: Buffer.from(payloadText, "utf8").toString("base64"),
        replicationFactor: 3
      })
    });
    assert.equal(upRes.status, 201);
    const upJson = (await upRes.json()) as {
      file: { id: string; healthyServers: number; serverReplicas: Array<{ serverId: string }> };
    };
    assert.equal(upJson.file.healthyServers, 3);
    assert.equal(upJson.file.serverReplicas.length, 3);

    // 4. Simulate losing 1 server replica -> verify detects missing server -> download still succeeds -> heal restores 3/3
    const droppedServer = upJson.file.serverReplicas[0].serverId;
    const dropRes = await fetch(
      `${baseUrl}/api/files/${upJson.file.id}/servers/${encodeURIComponent(droppedServer)}`,
      { method: "DELETE", headers }
    );
    assert.equal(dropRes.status, 200);

    const verRes = await fetch(`${baseUrl}/api/files/${upJson.file.id}/verify`, { headers });
    const ver = (await verRes.json()) as { valid: boolean; healthyServers: number; totalServers: number };
    assert.equal(ver.valid, true);
    assert.equal(ver.healthyServers, 2);
    assert.equal(ver.totalServers, 3);

    const dlRes = await fetch(`${baseUrl}/api/files/${upJson.file.id}/download`, { headers });
    assert.equal(dlRes.status, 200);
    assert.equal(await dlRes.text(), payloadText);

    const healRes = await fetch(`${baseUrl}/api/files/${upJson.file.id}/replicate`, {
      method: "POST",
      headers,
      body: JSON.stringify({ replicationFactor: 3 })
    });
    const healed = (await healRes.json()) as { healthyServers: number };
    assert.equal(healed.healthyServers, 3);

    // 5. Read file text content for in-app editor
    const contentRes = await fetch(`${baseUrl}/api/files/${upJson.file.id}/content`, { headers });
    const contentJson = (await contentRes.json()) as { textContent: string };
    assert.equal(contentJson.textContent, payloadText);

    // 6. Save & reload typed Slide Deck in /api/work/docs
    const deck = createDefaultSlideDeck("Roadmap 1.0");
    const putDoc = await fetch(`${baseUrl}/api/work/docs/deck_1`, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        title: "Roadmap 1.0",
        content: JSON.stringify(deck),
        docType: "slides",
        meta: { theme: "obsidian-gold" }
      })
    });
    assert.equal(putDoc.status, 200);

    const listDocs = await fetch(`${baseUrl}/api/work/docs`, { headers });
    const docsJson = (await listDocs.json()) as { docs: Array<{ id: string; docType: string }> };
    assert.equal(docsJson.docs[0].id, "deck_1");
    assert.equal(docsJson.docs[0].docType, "slides");
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
