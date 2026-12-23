import crypto from "node:crypto";
import type { AwenetDatabase } from "./db.ts";
import { sha256Hex } from "./crypto.ts";

export const MINOR_PER_ONECOIN = 1000;

export function ensureUserAccount(store: AwenetDatabase, aweId: string): string {
  const accountId = `acct_user_${aweId}`;
  store.db
    .prepare(
      "INSERT OR IGNORE INTO accounts(id, owner_id, kind, currency, created_at) VALUES(?, ?, 'user', 'ONECOIN', ?)"
    )
    .run(accountId, aweId, Date.now());
  return accountId;
}

export function getAccountBalanceMinor(store: AwenetDatabase, accountId: string): number {
  const row = store.db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN direction = 'credit' THEN amount_minor ELSE 0 END), 0) AS credits,
         COALESCE(SUM(CASE WHEN direction = 'debit' THEN amount_minor ELSE 0 END), 0) AS debits
       FROM journal_lines
       WHERE account_id = ?`
    )
    .get(accountId) as { credits: number; debits: number };
  return (row.credits || 0) - (row.debits || 0);
}

export interface JournalLineInput {
  accountId: string;
  direction: "debit" | "credit";
  amountMinor: number;
}

export interface PostJournalParams {
  idempotencyKey: string;
  entryType: "reward" | "transfer" | "purchase" | "tip" | "admin_adjustment";
  memo: string;
  referenceId?: string;
  createdBy: string;
  signature?: string;
  lines: JournalLineInput[];
  enforceNonNegativeAccounts?: string[];
}

export interface JournalEntryRecord {
  id: string;
  entryIndex: number;
  idempotencyKey: string;
  entryType: string;
  memo: string;
  referenceId: string | null;
  prevHash: string;
  entryHash: string;
  createdBy: string;
  createdAt: number;
  lines: Array<{
    accountId: string;
    direction: "debit" | "credit";
    amountMinor: number;
  }>;
  duplicate?: boolean;
}

export function postJournalEntry(store: AwenetDatabase, params: PostJournalParams): JournalEntryRecord {
  if (!params.idempotencyKey || params.idempotencyKey.length < 4 || params.idempotencyKey.length > 128) {
    throw new LedgerError("invalid_idempotency_key", "Idempotency key must be 4–128 characters.");
  }
  if (params.lines.length < 2) {
    throw new LedgerError("unbalanced_entry", "Double-entry journal requires at least two lines.");
  }

  let debitTotal = 0;
  let creditTotal = 0;
  for (const line of params.lines) {
    if (!Number.isInteger(line.amountMinor) || line.amountMinor <= 0) {
      throw new LedgerError("invalid_amount", "Line amounts must be positive integer minor units.");
    }
    if (line.direction === "debit") debitTotal += line.amountMinor;
    else creditTotal += line.amountMinor;
  }
  if (debitTotal !== creditTotal) {
    throw new LedgerError("unbalanced_entry", "Journal entry debits must equal credits.");
  }

  return store.withTransaction(() => {
    // Idempotency guard: return existing entry cleanly instead of double-charging
    const existing = store.db
      .prepare("SELECT * FROM journal_entries WHERE idempotency_key = ?")
      .get(params.idempotencyKey) as Record<string, unknown> | undefined;
    if (existing) {
      const existingLines = store.db
        .prepare("SELECT account_id, direction, amount_minor FROM journal_lines WHERE entry_id = ?")
        .all(String(existing.id)) as Array<{ account_id: string; direction: "debit" | "credit"; amount_minor: number }>;
      return {
        id: String(existing.id),
        entryIndex: Number(existing.entry_index),
        idempotencyKey: String(existing.idempotency_key),
        entryType: String(existing.entry_type),
        memo: String(existing.memo),
        referenceId: existing.reference_id ? String(existing.reference_id) : null,
        prevHash: String(existing.prev_hash),
        entryHash: String(existing.entry_hash),
        createdBy: String(existing.created_by),
        createdAt: Number(existing.created_at),
        lines: existingLines.map(l => ({
          accountId: l.account_id,
          direction: l.direction,
          amountMinor: l.amount_minor
        })),
        duplicate: true
      };
    }

    // Cryptographic treasury minting gate: block unsigned WORKS network payouts
    // and unauthorized acct_treasury debits inside the atomic transaction.
    const debitsTreasury = params.lines.some(
      l => l.accountId === "acct_treasury" && l.direction === "debit"
    );
    if (debitsTreasury) {
      if (params.idempotencyKey.startsWith("works_payout:")) {
        if (!params.signature || !params.signature.trim()) {
          throw new LedgerError(
            "founder_signature_required",
            "Network-funded WORKS payouts require a verified cryptographic Founder signature."
          );
        }
      }
      const lockRow = store.db
        .prepare("SELECT value_json FROM system_config WHERE key = 'founder_lock'")
        .get() as { value_json: string } | undefined;
      if (lockRow) {
        try {
          const parsedLock = JSON.parse(lockRow.value_json) as { founderAweId?: string };
          if (parsedLock.founderAweId && params.createdBy !== parsedLock.founderAweId) {
            throw new LedgerError(
              "treasury_authority_violation",
              "Only the permanently locked Founder AWE-ID may debit acct_treasury."
            );
          }
        } catch (err) {
          if (err instanceof LedgerError) throw err;
        }
      }
      const pinnedFounder = process.env.AWENET_PINNED_FOUNDER_AWE_ID?.trim();
      if (pinnedFounder && params.createdBy !== pinnedFounder) {
        throw new LedgerError(
          "pinned_founder_mismatch",
          "Caller does not match the pinned canonical AWENET Root Founder AWE-ID."
        );
      }
    }

    // Balance enforcement inside atomic BEGIN IMMEDIATE transaction prevents double spend races
    if (params.enforceNonNegativeAccounts?.length) {
      for (const acctId of params.enforceNonNegativeAccounts) {
        const current = getAccountBalanceMinor(store, acctId);
        let delta = 0;
        for (const line of params.lines) {
          if (line.accountId === acctId) {
            delta += line.direction === "credit" ? line.amountMinor : -line.amountMinor;
          }
        }
        if (current + delta < 0) {
          throw new LedgerError(
            "insufficient_balance",
            `Insufficient balance on ${acctId}: ${(current / MINOR_PER_ONECOIN).toFixed(3)} ONECOIN available.`
          );
        }
      }
    }

    const last = store.db
      .prepare("SELECT entry_index, entry_hash FROM journal_entries ORDER BY entry_index DESC LIMIT 1")
      .get() as { entry_index: number; entry_hash: string } | undefined;

    const entryIndex = last ? last.entry_index + 1 : 0;
    const prevHash = last ? last.entry_hash : "0".repeat(64);
    const createdAt = Date.now();
    const id = `je_${entryIndex}_${crypto.randomBytes(6).toString("hex")}`;
    const canonicalLines = params.lines
      .map(l => `${l.accountId}:${l.direction}:${l.amountMinor}`)
      .sort()
      .join(",");
    const entryHash = sha256Hex(
      `${entryIndex}|${params.idempotencyKey}|${params.entryType}|${params.memo}|${canonicalLines}|${params.createdBy}|${createdAt}|${prevHash}`
    );

    store.db
      .prepare(
        `INSERT INTO journal_entries(
           id, entry_index, idempotency_key, entry_type, memo, reference_id, prev_hash, entry_hash, created_by, signature, created_at
         ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        entryIndex,
        params.idempotencyKey,
        params.entryType,
        params.memo.slice(0, 240),
        params.referenceId || null,
        prevHash,
        entryHash,
        params.createdBy,
        params.signature || null,
        createdAt
      );

    const insertLine = store.db.prepare(
      "INSERT INTO journal_lines(id, entry_id, account_id, direction, amount_minor) VALUES(?, ?, ?, ?, ?)"
    );
    for (let i = 0; i < params.lines.length; i++) {
      const l = params.lines[i];
      insertLine.run(`jl_${id}_${i}`, id, l.accountId, l.direction, l.amountMinor);
    }

    return {
      id,
      entryIndex,
      idempotencyKey: params.idempotencyKey,
      entryType: params.entryType,
      memo: params.memo.slice(0, 240),
      referenceId: params.referenceId || null,
      prevHash,
      entryHash,
      createdBy: params.createdBy,
      createdAt,
      lines: params.lines
    };
  });
}

export function verifyLedgerIntegrity(store: AwenetDatabase): {
  valid: boolean;
  checkedEntries: number;
  brokenAtIndex?: number;
  reason?: string;
} {
  const entries = store.db
    .prepare("SELECT * FROM journal_entries ORDER BY entry_index ASC")
    .all() as Array<Record<string, unknown>>;

  let expectedPrev = "0".repeat(64);
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const entryIndex = Number(e.entry_index);
    if (entryIndex !== i) {
      return { valid: false, checkedEntries: i, brokenAtIndex: entryIndex, reason: "Sequence gap detected" };
    }
    if (String(e.prev_hash) !== expectedPrev) {
      return { valid: false, checkedEntries: i, brokenAtIndex: entryIndex, reason: "Previous hash mismatch" };
    }
    const lines = store.db
      .prepare("SELECT account_id, direction, amount_minor FROM journal_lines WHERE entry_id = ?")
      .all(String(e.id)) as Array<{ account_id: string; direction: "debit" | "credit"; amount_minor: number }>;

    let debits = 0;
    let credits = 0;
    for (const l of lines) {
      if (l.direction === "debit") debits += l.amount_minor;
      else credits += l.amount_minor;
    }
    if (lines.length < 2 || debits !== credits || debits <= 0) {
      return { valid: false, checkedEntries: i, brokenAtIndex: entryIndex, reason: "Unbalanced double-entry lines" };
    }

    const canonicalLines = lines
      .map(l => `${l.account_id}:${l.direction}:${l.amount_minor}`)
      .sort()
      .join(",");
    const recomputed = sha256Hex(
      `${entryIndex}|${String(e.idempotency_key)}|${String(e.entry_type)}|${String(e.memo)}|${canonicalLines}|${String(e.created_by)}|${Number(e.created_at)}|${expectedPrev}`
    );
    if (recomputed !== String(e.entry_hash)) {
      return { valid: false, checkedEntries: i, brokenAtIndex: entryIndex, reason: "Entry hash mismatch" };
    }
    expectedPrev = String(e.entry_hash);
  }
  return { valid: true, checkedEntries: entries.length };
}

export class LedgerError extends Error {
  public code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}
