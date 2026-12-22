import test from "node:test";
import assert from "node:assert/strict";
import { createSealedLocalAccount } from "../src/core/localAccountVault.ts";
import {
  exportNeterBundle,
  importNeterBundle,
  inspectNeterBundle
} from "../src/core/neterBundle.ts";

test("AWENET NET Portable .netpack Vault: cross-device AES-256-GCM export/import, sync code & tamper reject", async () => {
  const pubJwk: JsonWebKey = {
    kty: "OKP",
    crv: "Ed25519",
    x: "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo"
  };

  const account = await createSealedLocalAccount({
    aweId: "awe_aaaaaaaaaaaaaaaaaaaaaaaa",
    uid: "neter2026",
    alias: "AraratNET",
    bio: "Zero-server NETER",
    algorithm: "Ed25519",
    publicKeyJwk: pubJwk,
    fingerprint: "aaaa:bbbb:cccc:dddd",
    passcode: "Strong!99"
  });

  const exported = await exportNeterBundle({
    account,
    keypair: null,
    snapshot: {
      schemaVersion: 1,
      aweId: account.aweId,
      savedAt: Date.now(),
      identity: { aweId: account.aweId, alias: account.alias, uid: account.uid },
      balance: 12.5,
      balanceMinor: 12500,
      accountId: "acct_neter",
      ledgerEntries: [],
      channels: [],
      files: [],
      sites: [],
      apps: [],
      docs: [{ id: "doc_1", title: "Offline Note", content: "<p>Hello NET</p>", updatedAt: Date.now() }],
      tasks: [{ id: "task_1", title: "Carry across devices", description: "", status: "todo", priority: "High", assigneeId: null, updatedAt: Date.now() }],
      nodes: [],
      directory: [],
      proposals: []
    },
    outbox: [],
    passphrase: "BundleSecret!42"
  });

  assert.equal(exported.filename, "araratnet-neter2026.netpack");
  assert.ok(exported.syncCode.startsWith("NETER1:"));

  // Header inspection works without passphrase
  const info = inspectNeterBundle(exported.syncCode);
  assert.equal(info.kind, "neter-bundle");
  if (info.kind === "neter-bundle") {
    assert.equal(info.uid, "neter2026");
    assert.equal(info.alias, "AraratNET");
  }

  // Round-trip import via .netpack JSON AND via NETER1: sync code
  const fromJson = await importNeterBundle(exported.json, "BundleSecret!42");
  const fromCode = await importNeterBundle(exported.syncCode, "BundleSecret!42");
  assert.equal(fromJson.account.aweId, account.aweId);
  assert.equal(fromCode.account.uid, "neter2026");
  assert.equal((fromCode.snapshot?.docs as Array<{ title: string }>)[0].title, "Offline Note");
  assert.ok(fromCode.account.passcode);

  // Wrong passphrase rejected cleanly
  await assert.rejects(() => importNeterBundle(exported.json, "WrongPass!"), /Incorrect passphrase/);

  // Tampered ciphertext rejected by outer SHA-256 checksum
  const tampered = JSON.parse(exported.json) as Record<string, string>;
  tampered.ciphertext = tampered.ciphertext.slice(0, -4) + "AAAA";
  await assert.rejects(() => importNeterBundle(JSON.stringify(tampered), "BundleSecret!42"), /Integrity check failed/);
});
