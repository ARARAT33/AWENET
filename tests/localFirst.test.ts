import assert from "node:assert/strict";
import test from "node:test";
import {
  enqueueOfflineAction,
  isNetworkUnreachableError,
  isOfflineActionAllowed,
  isSnapshotOwnedBy,
  outboxStorageKey,
  shouldAllowAdminAction,
  snapshotStorageKey,
  type OfflineQueueItem,
  type UserLocalSnapshot
} from "../src/core/localFirst.ts";

test("Local-First Engine: strict per-user isolation, offline allowlist, deduplication & inviolable Admin gate", () => {
  // 1. Storage keys are strictly scoped per AWE-ID
  assert.equal(snapshotStorageKey("awe_alice123"), "snapshot:v1:awe_alice123");
  assert.notEqual(snapshotStorageKey("awe_alice123"), snapshotStorageKey("awe_bob456"));
  assert.equal(outboxStorageKey("awe_alice123"), "outbox:v1:awe_alice123");
  assert.throws(() => snapshotStorageKey("   "));

  // 2. Snapshot ownership check prevents cross-user data leakage
  const aliceSnap: UserLocalSnapshot<{ aweId: string; alias: string }> = {
    schemaVersion: 1,
    aweId: "awe_alice123",
    savedAt: Date.now(),
    identity: { aweId: "awe_alice123", alias: "Alice" },
    balance: 10,
    balanceMinor: 10000,
    accountId: "acct_alice",
    ledgerEntries: [],
    channels: [],
    files: [],
    sites: [],
    apps: [],
    docs: [],
    tasks: [],
    nodes: [],
    directory: [],
    proposals: []
  };
  assert.equal(isSnapshotOwnedBy(aliceSnap, "awe_alice123"), true);
  assert.equal(isSnapshotOwnedBy(aliceSnap, "awe_bob456"), false);
  assert.equal(isSnapshotOwnedBy({ ...aliceSnap, identity: { aweId: "awe_evil", alias: "Mallory" } }, "awe_alice123"), false);

  // 3. Offline allowlist permits normal user workspace/chat edits and HARD-BLOCKS Admin/Money/Security
  assert.equal(isOfflineActionAllowed("PUT", "/api/work/docs/doc_1"), true);
  assert.equal(isOfflineActionAllowed("DELETE", "/api/work/docs/doc_1"), true);
  assert.equal(isOfflineActionAllowed("PUT", "/api/work/tasks/task_1"), true);
  assert.equal(isOfflineActionAllowed("POST", "/api/channels/ch_1/messages"), true);
  assert.equal(isOfflineActionAllowed("PATCH", "/api/identities/me"), true);
  assert.equal(isOfflineActionAllowed("PATCH", "/api/identities/uid"), true);

  assert.equal(isOfflineActionAllowed("POST", "/api/admin/claim-founder"), false);
  assert.equal(isOfflineActionAllowed("POST", "/api/admin/lock-founder"), false);
  assert.equal(isOfflineActionAllowed("PUT", "/api/admin/config"), false);
  assert.equal(isOfflineActionAllowed("PATCH", "/api/admin/users/awe_bob"), false);
  assert.equal(isOfflineActionAllowed("POST", "/api/wallet/transfer"), false);
  assert.equal(isOfflineActionAllowed("POST", "/api/payments/intents"), false);
  assert.equal(isOfflineActionAllowed("POST", "/api/governance/proposals"), false);
  assert.equal(isOfflineActionAllowed("POST", "/api/security/keys/rotate"), false);

  // 4. Outbox rejects disallowed actions, isolates users, and deduplicates doc edits
  let queue: OfflineQueueItem[] = [];
  queue = enqueueOfflineAction(queue, {
    id: "1",
    aweId: "awe_alice123",
    method: "POST",
    path: "/api/admin/claim-founder",
    body: { passcode: "hack" },
    createdAt: 1
  });
  assert.equal(queue.length, 0);

  queue = enqueueOfflineAction(queue, {
    id: "2",
    aweId: "awe_alice123",
    method: "PUT",
    path: "/api/work/docs/doc_1",
    body: { title: "v1", content: "old" },
    createdAt: 2
  });
  queue = enqueueOfflineAction(queue, {
    id: "3",
    aweId: "awe_alice123",
    method: "PUT",
    path: "/api/work/docs/doc_1",
    body: { title: "v2", content: "new" },
    createdAt: 3
  });
  assert.equal(queue.length, 1);
  assert.equal((queue[0].body as { title: string }).title, "v2");

  // Messages are NOT collapsed (both preserved in order)
  queue = enqueueOfflineAction(queue, {
    id: "4",
    aweId: "awe_alice123",
    method: "POST",
    path: "/api/channels/ch_1/messages",
    body: { body: "first" },
    createdAt: 4
  });
  queue = enqueueOfflineAction(queue, {
    id: "5",
    aweId: "awe_alice123",
    method: "POST",
    path: "/api/channels/ch_1/messages",
    body: { body: "second" },
    createdAt: 5
  });
  assert.equal(queue.length, 3);

  // 5. Admin authorization gate stays strictly closed offline, on lock mismatch, or for non-founders
  assert.equal(shouldAllowAdminAction({ networkOffline: false, lockIntegrityError: false, isFounder: true }), true);
  assert.equal(shouldAllowAdminAction({ networkOffline: true, lockIntegrityError: false, isFounder: true }), false);
  assert.equal(shouldAllowAdminAction({ networkOffline: false, lockIntegrityError: true, isFounder: true }), false);
  assert.equal(shouldAllowAdminAction({ networkOffline: false, lockIntegrityError: false, isFounder: false }), false);

  // 6. Network unreachable error discriminator ignores real HTTP status errors (401/403)
  assert.equal(isNetworkUnreachableError(new TypeError("Failed to fetch")), true);
  assert.equal(isNetworkUnreachableError(new Error("AbortError: timeout")), true);
  assert.equal(isNetworkUnreachableError({ status: 401, message: "Unauthorized" }), false);
  assert.equal(isNetworkUnreachableError({ status: 403, message: "Forbidden" }), false);
});
