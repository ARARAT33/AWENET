export interface OfflineQueueItem {
  id: string;
  aweId: string;
  method: "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  body?: unknown;
  createdAt: number;
}

export interface UserLocalSnapshot<TIdentity = unknown> {
  schemaVersion: 1;
  aweId: string;
  savedAt: number;
  identity: TIdentity;
  balance: number;
  balanceMinor: number;
  accountId: string;
  ledgerEntries: unknown[];
  channels: unknown[];
  files: unknown[];
  sites: unknown[];
  apps: unknown[];
  docs: unknown[];
  tasks: unknown[];
  nodes: unknown[];
  directory: unknown[];
  proposals: unknown[];
  messagesByChannel?: Record<string, unknown[]>;
  bots?: unknown[];
  messengerPrefs?: Record<string, boolean>;
}

export const LAST_ACTIVE_AWE_ID_KEY = "awenet.local.lastAweId";
export const FOUNDER_SEAL_KEY = "awenet.security.founderLockedSeal";
export const MAX_OUTBOX_ITEMS = 200;

export function snapshotStorageKey(aweId: string): string {
  const safe = aweId.trim();
  if (!safe) throw new Error("Cannot scope local snapshot without an AWE-ID.");
  return `snapshot:v1:${safe}`;
}

export function outboxStorageKey(aweId: string): string {
  const safe = aweId.trim();
  if (!safe) throw new Error("Cannot scope offline outbox without an AWE-ID.");
  return `outbox:v1:${safe}`;
}

/**
 * Strict allowlist for offline mutations queued for later replay.
 * Admin, governance, wallet transfers, payments, and security routes
 * are NEVER allowed offline — Admin remains strictly untouchable.
 */
export function isOfflineActionAllowed(
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  rawPath: string
): boolean {
  const cleanPath = rawPath.split("?")[0];
  if (
    cleanPath.startsWith("/api/admin") ||
    cleanPath.startsWith("/api/governance") ||
    cleanPath.startsWith("/api/wallet") ||
    cleanPath.startsWith("/api/payments") ||
    cleanPath.startsWith("/api/security") ||
    cleanPath.startsWith("/api/auth")
  ) {
    return false;
  }

  if ((method === "PUT" || method === "DELETE") && /^\/api\/work\/docs\/[^/]+$/.test(cleanPath)) {
    return true;
  }
  if ((method === "PUT" || method === "DELETE") && /^\/api\/work\/tasks\/[^/]+$/.test(cleanPath)) {
    return true;
  }
  if (method === "POST" && /^\/api\/channels\/[^/]+\/messages$/.test(cleanPath)) {
    return true;
  }
  if (method === "PATCH" && /^\/api\/messenger\/channels\/[^/]+\/settings$/.test(cleanPath)) {
    return true;
  }
  if (method === "PUT" && cleanPath === "/api/messenger/preferences") {
    return true;
  }
  if ((method === "POST" || method === "DELETE") && /^\/api\/messenger\/bookmarks(\/[^/]+)?$/.test(cleanPath)) {
    return true;
  }
  if (method === "PATCH" && /^\/api\/messenger\/bots\/[^/]+$/.test(cleanPath)) {
    return true;
  }
  if (method === "PATCH" && (cleanPath === "/api/identities/me" || cleanPath === "/api/identities/uid")) {
    return true;
  }
  return false;
}

/**
 * Adds an allowed offline action to the user's outbox.
 * Repeated PUT/PATCH edits to the exact same document/task/profile collapse
 * to the latest payload so syncing back is fast and clean.
 */
export function enqueueOfflineAction(
  current: OfflineQueueItem[],
  item: OfflineQueueItem
): OfflineQueueItem[] {
  if (!item.aweId || !isOfflineActionAllowed(item.method, item.path)) {
    return current;
  }
  const filteredByUser = current.filter(x => x.aweId === item.aweId);
  const canDeduplicate =
    (item.method === "PUT" || item.method === "PATCH") &&
    (/^\/api\/work\/(docs|tasks)\/[^/]+$/.test(item.path) ||
      item.path === "/api/identities/me" ||
      item.path === "/api/messenger/preferences" ||
      /^\/api\/messenger\/channels\/[^/]+\/settings$/.test(item.path) ||
      /^\/api\/messenger\/bots\/[^/]+$/.test(item.path));

  const next = canDeduplicate
    ? filteredByUser.filter(x => !(x.method === item.method && x.path === item.path))
    : filteredByUser.slice();

  next.push(item);
  if (next.length > MAX_OUTBOX_ITEMS) {
    return next.slice(next.length - MAX_OUTBOX_ITEMS);
  }
  return next;
}

/**
 * Fail-closed Admin authorization gate:
 * Admin actions are permitted ONLY when connected to a verified live server,
 * with intact Founder lock state, and authenticated as the single Founder.
 */
export function shouldAllowAdminAction(params: {
  networkOffline: boolean;
  lockIntegrityError: boolean;
  isFounder: boolean;
}): boolean {
  return !params.networkOffline && !params.lockIntegrityError && params.isFounder === true;
}

/**
 * Ensures cached snapshot identity belongs strictly to the requested AWE-ID
 * so one user's offline data can never bleed into another user's session.
 */
export function isSnapshotOwnedBy<T extends { aweId?: string }>(
  snapshot: UserLocalSnapshot<T> | undefined | null,
  expectedAweId: string | null | undefined
): snapshot is UserLocalSnapshot<T> {
  if (!snapshot || !expectedAweId) return false;
  if (snapshot.schemaVersion !== 1) return false;
  return snapshot.aweId === expectedAweId && snapshot.identity?.aweId === expectedAweId;
}

export function isNetworkUnreachableError(err: unknown): boolean {
  if (!err) return false;
  // HTTP application errors (401/403/400/etc.) carry a numeric status; fetch/abort failures do not
  if (typeof err === "object" && "status" in err && typeof (err as { status?: unknown }).status === "number") {
    return false;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /fetch|network|abort|timeout|offline|load failed|connection/i.test(msg);
}
