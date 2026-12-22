import test from "node:test";
import assert from "node:assert/strict";
import {
  accountStorageKey,
  applyImmutableProfileUpdate,
  createSealedLocalAccount,
  evaluatePasscodeStrength,
  hashLocalPasscode,
  matchLocalAccountByIdentifier,
  validateLocalUid,
  verifyAccountIntegrity,
  verifyLocalPasscode
} from "../src/core/localAccountVault.ts";

test("Local Sovereign Account Vault: immutable seal, PBKDF2 passcode, lockout, UID rules & offline lookup", async () => {
  const samplePubJwk: JsonWebKey = {
    kty: "OKP",
    crv: "Ed25519",
    x: "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo"
  };

  // 1. Sealed account creation enforces non-escalated member role by default
  const acc = await createSealedLocalAccount({
    aweId: "awe_0123456789abcdef01234567",
    uid: "ararat777",
    alias: "Ararat",
    bio: "Founder workspace",
    algorithm: "Ed25519",
    publicKeyJwk: samplePubJwk,
    fingerprint: "0123:4567:89ab:cdef",
    passcode: "MySecret!9"
  });

  assert.equal(accountStorageKey(acc.aweId), "account:v1:awe_0123456789abcdef01234567");
  assert.equal(acc.role, "member");
  assert.equal(await verifyAccountIntegrity(acc), true);
  assert.ok(acc.passcode);
  assert.notEqual(acc.passcode.hashHex, "MySecret!9");

  // 2. Tampering with immutable role, aweId, or fingerprint breaks integrity seal immediately
  assert.equal(await verifyAccountIntegrity({ ...acc, role: "founder" }), false);
  assert.equal(await verifyAccountIntegrity({ ...acc, fingerprint: "ffff:ffff:ffff:ffff" }), false);
  assert.equal(await verifyAccountIntegrity({ ...acc, aweId: "awe_tampered00000000000000" }), false);

  // 3. Only UID, alias, bio can change; immutable IDs remain untouched and seal stays valid
  const edited = applyImmutableProfileUpdate(acc, {
    uid: "ararat999",
    alias: "Ararat Prime",
    bio: "Offline sovereign profile"
  });
  assert.equal(edited.uid, "ararat999");
  assert.equal(edited.alias, "Ararat Prime");
  assert.equal(edited.bio, "Offline sovereign profile");
  assert.equal(edited.aweId, acc.aweId);
  assert.equal(edited.fingerprint, acc.fingerprint);
  assert.equal(edited.role, acc.role);
  assert.equal(await verifyAccountIntegrity(edited), true);

  // 4. UID validation enforces 8-10 lowercase alphanumeric
  assert.equal(validateLocalUid("ValidUID9"), "validuid9");
  assert.throws(() => validateLocalUid("short"));
  assert.throws(() => validateLocalUid("has_under"));
  assert.throws(() => validateLocalUid("toolonguid123"));

  // 5. PBKDF2-SHA256 passcode verification + brute-force lockout progression
  const good = await verifyLocalPasscode(acc.passcode, "MySecret!9", 1000);
  assert.equal(good.ok, true);
  assert.equal(good.lockedSeconds, 0);

  let state = good.updatedRecord!;
  for (let i = 1; i <= 4; i++) {
    const bad = await verifyLocalPasscode(state, "wrongpass", 1000 + i);
    assert.equal(bad.ok, false);
    assert.equal(bad.reason, "mismatch");
    state = bad.updatedRecord!;
  }
  // 5th wrong attempt triggers 30s lockout
  const locked = await verifyLocalPasscode(state, "wrongpass", 2000);
  assert.equal(locked.ok, false);
  assert.equal(locked.reason, "locked");
  assert.equal(locked.lockedSeconds, 30);

  // Even the RIGHT passcode is rejected while locked
  const rejectedWhileLocked = await verifyLocalPasscode(locked.updatedRecord, "MySecret!9", 10_000);
  assert.equal(rejectedWhileLocked.ok, false);
  assert.equal(rejectedWhileLocked.reason, "locked");

  // After lockout expires, right passcode works and resets failedAttempts
  const unlocked = await verifyLocalPasscode(locked.updatedRecord, "MySecret!9", 35_000);
  assert.equal(unlocked.ok, true);
  assert.equal(unlocked.updatedRecord?.failedAttempts, 0);

  // 6. Rejects passcodes shorter than 4 chars
  await assert.rejects(() => hashLocalPasscode("12"));

  // 7. Passcode strength meter
  assert.equal(evaluatePasscodeStrength("12").score, 0);
  assert.equal(evaluatePasscodeStrength("1234").score, 1);
  assert.ok(evaluatePasscodeStrength("MySecret!99").score >= 3);

  // 8. Identifier matching supports AWE-ID, UID, and Alias case-insensitively
  assert.equal(matchLocalAccountByIdentifier([edited], "ararat999")?.aweId, edited.aweId);
  assert.equal(matchLocalAccountByIdentifier([edited], "ARARAT PRIME")?.aweId, edited.aweId);
  assert.equal(matchLocalAccountByIdentifier([edited], edited.aweId)?.aweId, edited.aweId);
  assert.equal(matchLocalAccountByIdentifier([edited], "nobody"), null);
});
