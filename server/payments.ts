import crypto from "node:crypto";
import net from "node:net";
import type { Express, Request, RequestHandler } from "express";
import { z } from "zod";
import { sha256Hex } from "./crypto.ts";
import type { AwenetDatabase } from "./db.ts";
import { ensureUserAccount, LedgerError, MINOR_PER_ONECOIN, postJournalEntry } from "./ledger.ts";
import type { RealtimeHub } from "./ws.ts";

export interface PaymentFeeSchedule {
  checkoutBps: number; // 100..500 (1%..5%)
  subscriptionBps: number; // 100..500
  invoiceBps: number; // 100..500
  qrBps: number; // 100..500
}

export const DEFAULT_FEE_SCHEDULE: PaymentFeeSchedule = {
  checkoutBps: 200, // 2.00%
  subscriptionBps: 150, // 1.50%
  invoiceBps: 250, // 2.50%
  qrBps: 100 // 1.00%
};

function isBlockedWebhookHost(rawUrl: string): { safe: boolean; reason?: string } {
  if (!rawUrl) return { safe: true };
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { safe: false, reason: "Invalid webhook URL." };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { safe: false, reason: "Webhook must use http or https." };
  }
  const host = parsed.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") || host === "metadata.google.internal") {
    return { safe: false, reason: "Local/internal webhook hosts are blocked." };
  }
  if (net.isIP(host) === 4) {
    const [a, b] = host.split(".").map(Number);
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) {
      return { safe: false, reason: "Private/loopback IP webhooks are blocked." };
    }
  }
  if (net.isIP(host) === 6) {
    if (host === "::1" || host === "::" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80")) {
      return { safe: false, reason: "Private IPv6 webhooks are blocked." };
    }
  }
  return { safe: true };
}

export function computeWebhookSignature(secret: string, timestampSec: number, payloadJson: string): string {
  return crypto.createHmac("sha256", secret).update(`${timestampSec}.${payloadJson}`).digest("hex");
}

function getBpsForType(schedule: PaymentFeeSchedule, type: "checkout" | "subscription" | "invoice" | "qr"): number {
  const raw =
    type === "subscription"
      ? schedule.subscriptionBps
      : type === "invoice"
        ? schedule.invoiceBps
        : type === "qr"
          ? schedule.qrBps
          : schedule.checkoutBps;
  return Math.max(100, Math.min(500, Math.round(raw)));
}

export function registerPaymentsModule(
  app: Express,
  store: AwenetDatabase,
  hub: RealtimeHub,
  requireAuth: RequestHandler,
  requireFounder: RequestHandler
) {
  const getFeeSchedule = (): PaymentFeeSchedule => {
    const stored = store.getConfig<Partial<PaymentFeeSchedule>>("payment_fees", DEFAULT_FEE_SCHEDULE);
    return {
      checkoutBps: Math.max(100, Math.min(500, Number(stored.checkoutBps ?? DEFAULT_FEE_SCHEDULE.checkoutBps))),
      subscriptionBps: Math.max(100, Math.min(500, Number(stored.subscriptionBps ?? DEFAULT_FEE_SCHEDULE.subscriptionBps))),
      invoiceBps: Math.max(100, Math.min(500, Number(stored.invoiceBps ?? DEFAULT_FEE_SCHEDULE.invoiceBps))),
      qrBps: Math.max(100, Math.min(500, Number(stored.qrBps ?? DEFAULT_FEE_SCHEDULE.qrBps)))
    };
  };

  const resolveMerchantFromApiKey = (req: Request): Record<string, unknown> | null => {
    const apiKey = String(req.headers["x-awenet-api-key"] || "").trim();
    if (!apiKey) return null;
    const hash = sha256Hex(apiKey);
    const row = store.db
      .prepare("SELECT * FROM merchant_accounts WHERE api_key_hash = ? AND status = 'active'")
      .get(hash) as Record<string, unknown> | undefined;
    return row || null;
  };

  const recordWebhookEvent = (merchant: Record<string, unknown>, paymentIntentId: string, eventType: string, data: Record<string, unknown>) => {
    const timestampSec = Math.floor(Date.now() / 1000);
    const payloadJson = JSON.stringify({ event: eventType, timestamp: timestampSec, data });
    const sig = computeWebhookSignature(String(merchant.webhook_secret), timestampSec, payloadJson);
    const webhookUrl = String(merchant.webhook_url || "");
    const ssrf = isBlockedWebhookHost(webhookUrl);
    const status = !webhookUrl || String(merchant.environment) === "sandbox"
      ? "sandbox_logged"
      : !ssrf.safe
        ? "blocked_ssrf"
        : "sandbox_logged"; // Safe queued delivery record; outbound dispatch requires production worker config
    const id = `wh_${crypto.randomBytes(6).toString("hex")}`;
    store.db
      .prepare(
        `INSERT INTO payment_webhooks(id, merchant_id, payment_intent_id, event_type, payload_json, signature_hmac, delivery_status, http_status, created_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, NULL, ?)`
      )
      .run(id, String(merchant.id), paymentIntentId, eventType, payloadJson, sig, status, Date.now());
    return { id, signatureHmac: sig, timestampSec, status };
  };

  const formatIntent = (row: Record<string, unknown>) => ({
    id: String(row.id),
    idempotencyKey: String(row.idempotency_key),
    merchantId: String(row.merchant_id),
    buyerId: row.buyer_id ? String(row.buyer_id) : null,
    environment: String(row.environment),
    paymentType: String(row.payment_type),
    description: String(row.description),
    amountMinor: Number(row.amount_minor),
    amount: Number(row.amount_minor) / MINOR_PER_ONECOIN,
    feeBps: Number(row.fee_bps),
    feePercent: Number(row.fee_bps) / 100,
    feeMinor: Number(row.fee_minor),
    fee: Number(row.fee_minor) / MINOR_PER_ONECOIN,
    netMinor: Number(row.net_minor),
    net: Number(row.net_minor) / MINOR_PER_ONECOIN,
    status: String(row.status),
    finalityStatus: String(row.finality_status), // Honest: 'pending' | 'locally_verified'
    qrPayload: String(row.qr_payload),
    ledgerEntryId: row.ledger_entry_id ? String(row.ledger_entry_id) : null,
    refundEntryId: row.refund_entry_id ? String(row.refund_entry_id) : null,
    expiresAt: Number(row.expires_at),
    createdAt: Number(row.created_at),
    paidAt: row.paid_at ? Number(row.paid_at) : null
  });

  // =========================================================================
  // 1. ONEBANK Transparent 1–5% Fee Schedule
  // =========================================================================
  app.get("/api/payments/fee-schedule", (_req, res) => {
    const s = getFeeSchedule();
    res.json({
      minPercent: 1,
      maxPercent: 5,
      schedule: s,
      displayPercent: {
        checkout: s.checkoutBps / 100,
        subscription: s.subscriptionBps / 100,
        invoice: s.invoiceBps / 100,
        qr: s.qrBps / 100
      }
    });
  });

  app.put("/api/admin/payments/fee-schedule", requireAuth, requireFounder, (req, res) => {
    const parsed = z
      .object({
        checkoutBps: z.number().int().min(100).max(500),
        subscriptionBps: z.number().int().min(100).max(500),
        invoiceBps: z.number().int().min(100).max(500),
        qrBps: z.number().int().min(100).max(500)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "invalid_fee_range",
        message: "ONEBANK fee rates must remain strictly between 1.00% (100 bps) and 5.00% (500 bps)."
      });
      return;
    }
    store.setConfig("payment_fees", parsed.data, req.authUser!.aweId);
    store.audit(req.authUser!.aweId, "onebank.fee_schedule_updated", "payment_fees", "global", parsed.data);
    res.json({ ok: true, schedule: parsed.data });
  });

  // =========================================================================
  // 2. Merchant Accounts (Sandbox vs Production, Hashed API Keys, HMAC Secrets)
  // =========================================================================
  app.get("/api/payments/merchants", requireAuth, (req, res) => {
    const isFounder = req.authUser!.role === "founder";
    const rows = isFounder
      ? (store.db.prepare("SELECT id, owner_id, name, domain, environment, api_key_prefix, webhook_url, status, created_at FROM merchant_accounts ORDER BY created_at DESC").all() as Array<Record<string, unknown>>)
      : (store.db
          .prepare(
            "SELECT id, owner_id, name, domain, environment, api_key_prefix, webhook_url, status, created_at FROM merchant_accounts WHERE owner_id = ? ORDER BY created_at DESC"
          )
          .all(req.authUser!.aweId) as Array<Record<string, unknown>>);
    res.json({
      merchants: rows.map(m => ({
        id: String(m.id),
        ownerId: String(m.owner_id),
        name: String(m.name),
        domain: String(m.domain),
        environment: String(m.environment),
        apiKeyPrefix: String(m.api_key_prefix),
        webhookUrl: String(m.webhook_url),
        status: String(m.status),
        createdAt: Number(m.created_at)
      }))
    });
  });

  app.post("/api/payments/merchants", requireAuth, (req, res) => {
    const parsed = z
      .object({
        name: z.string().trim().min(2).max(80),
        domain: z.string().trim().max(120).optional().default(""),
        environment: z.enum(["sandbox", "production"]).default("sandbox"),
        webhookUrl: z.string().trim().max(300).optional().default("")
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const check = isBlockedWebhookHost(parsed.data.webhookUrl);
    if (!check.safe) {
      res.status(400).json({ error: "blocked_webhook_url", message: check.reason });
      return;
    }
    const id = `mrc_${crypto.randomBytes(6).toString("hex")}`;
    const rawApiKey = `awe_${parsed.data.environment === "production" ? "live" : "sb"}_${crypto.randomBytes(18).toString("base64url")}`;
    const apiKeyPrefix = rawApiKey.slice(0, 14);
    const apiKeyHash = sha256Hex(rawApiKey);
    const webhookSecret = `whsec_${crypto.randomBytes(20).toString("base64url")}`;
    const now = Date.now();

    store.db
      .prepare(
        `INSERT INTO merchant_accounts(id, owner_id, name, domain, environment, api_key_prefix, api_key_hash, webhook_url, webhook_secret, status, created_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`
      )
      .run(
        id,
        req.authUser!.aweId,
        parsed.data.name,
        parsed.data.domain,
        parsed.data.environment,
        apiKeyPrefix,
        apiKeyHash,
        parsed.data.webhookUrl,
        webhookSecret,
        now
      );
    store.audit(req.authUser!.aweId, "payments.merchant_created", "merchant_account", id, {
      environment: parsed.data.environment,
      name: parsed.data.name
    });

    res.status(201).json({
      ok: true,
      merchant: {
        id,
        name: parsed.data.name,
        domain: parsed.data.domain,
        environment: parsed.data.environment,
        apiKeyPrefix,
        webhookUrl: parsed.data.webhookUrl
      },
      oneTimeApiKey: rawApiKey,
      oneTimeWebhookSecret: webhookSecret,
      warning: "Save the API key and webhook signing secret now. They cannot be retrieved again."
    });
  });

  // =========================================================================
  // 3. Payment Intents (Idempotent, 1–5% Fee Preview, Honest Finality)
  // =========================================================================
  app.post("/api/payments/intents", (req, res, next) => {
    // Allow either external merchant API key OR authenticated AWENET session
    if (req.headers["x-awenet-api-key"]) {
      next();
      return;
    }
    requireAuth(req, res, next);
  }, (req, res) => {
    const apiMerchant = resolveMerchantFromApiKey(req);
    const parsed = z
      .object({
        merchantId: z.string().min(4).max(40).optional(),
        amount: z.number().positive().max(1000000),
        paymentType: z.enum(["checkout", "subscription", "invoice", "qr"]).default("checkout"),
        description: z.string().trim().max(240).optional().default(""),
        idempotencyKey: z.string().trim().min(4).max(120).optional(),
        metadata: z.record(z.string(), z.unknown()).optional().default({})
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }

    let merchant: Record<string, unknown> | undefined = apiMerchant || undefined;
    if (!merchant) {
      if (!req.authUser || !parsed.data.merchantId) {
        res.status(401).json({ error: "merchant_auth_required", message: "Provide X-AWENET-API-KEY or select your merchant account." });
        return;
      }
      merchant = store.db
        .prepare("SELECT * FROM merchant_accounts WHERE id = ? AND status = 'active'")
        .get(parsed.data.merchantId) as Record<string, unknown> | undefined;
      if (!merchant || (String(merchant.owner_id) !== req.authUser.aweId && req.authUser.role !== "founder")) {
        res.status(403).json({ error: "forbidden" });
        return;
      }
    }

    const idemKey = parsed.data.idempotencyKey || `pay_${crypto.randomBytes(8).toString("hex")}`;
    const existing = store.db.prepare("SELECT * FROM payment_intents WHERE idempotency_key = ?").get(idemKey) as
      | Record<string, unknown>
      | undefined;
    if (existing) {
      res.json({ ok: true, duplicate: true, intent: formatIntent(existing) });
      return;
    }

    const amountMinor = Math.round(parsed.data.amount * MINOR_PER_ONECOIN);
    if (amountMinor < 10) {
      res.status(400).json({ error: "amount_too_small", message: "Minimum payment is 0.010 ONECOIN." });
      return;
    }
    const feeBps = getBpsForType(getFeeSchedule(), parsed.data.paymentType);
    const feeMinor = Math.max(1, Math.floor((amountMinor * feeBps) / 10000));
    const netMinor = amountMinor - feeMinor;
    const id = `pi_${crypto.randomBytes(8).toString("hex")}`;
    const now = Date.now();
    const expiresAt = now + 30 * 60 * 1000;
    const qrPayload = `awenet://pay?intent=${id}&amount=${(amountMinor / MINOR_PER_ONECOIN).toFixed(3)}&fee=${(feeMinor / MINOR_PER_ONECOIN).toFixed(3)}`;

    store.db
      .prepare(
        `INSERT INTO payment_intents(
           id, idempotency_key, merchant_id, environment, payment_type, description,
           amount_minor, fee_bps, fee_minor, net_minor, status, finality_status, qr_payload,
           metadata_json, expires_at, created_at
         ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'pending', ?, ?, ?, ?)`
      )
      .run(
        id,
        idemKey,
        String(merchant.id),
        String(merchant.environment),
        parsed.data.paymentType,
        parsed.data.description,
        amountMinor,
        feeBps,
        feeMinor,
        netMinor,
        qrPayload,
        JSON.stringify(parsed.data.metadata),
        expiresAt,
        now
      );

    const row = store.db.prepare("SELECT * FROM payment_intents WHERE id = ?").get(id) as Record<string, unknown>;
    res.status(201).json({ ok: true, intent: formatIntent(row) });
  });

  app.get("/api/payments/intents", requireAuth, (req, res) => {
    const aweId = req.authUser!.aweId;
    const isFounder = req.authUser!.role === "founder";
    const rows = isFounder
      ? (store.db.prepare("SELECT * FROM payment_intents ORDER BY created_at DESC LIMIT 120").all() as Array<Record<string, unknown>>)
      : (store.db
          .prepare(
            `SELECT p.* FROM payment_intents p
             JOIN merchant_accounts m ON m.id = p.merchant_id
             WHERE m.owner_id = ? OR p.buyer_id = ?
             ORDER BY p.created_at DESC LIMIT 120`
          )
          .all(aweId, aweId) as Array<Record<string, unknown>>);
    res.json({ intents: rows.map(formatIntent) });
  });

  app.get("/api/payments/intents/:id", (req, res) => {
    const row = store.db.prepare("SELECT * FROM payment_intents WHERE id = ?").get(String(req.params.id)) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    const merchant = store.db
      .prepare("SELECT name, domain, environment FROM merchant_accounts WHERE id = ?")
      .get(String(row.merchant_id)) as { name: string; domain: string; environment: string } | undefined;
    res.json({
      intent: formatIntent(row),
      merchant: merchant || null
    });
  });

  // Server-authoritative Payment Execution (Atomic Double-Entry + Separate Fee Line + Daily Limit)
  app.post("/api/payments/intents/:id/pay", requireAuth, (req, res) => {
    const intentId = String(req.params.id);
    const intent = store.db.prepare("SELECT * FROM payment_intents WHERE id = ?").get(intentId) as
      | Record<string, unknown>
      | undefined;
    if (!intent) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (String(intent.status) !== "pending") {
      res.status(409).json({ error: "invalid_state", message: `Payment is already ${String(intent.status)}.` });
      return;
    }
    if (Number(intent.expires_at) < Date.now()) {
      store.db.prepare("UPDATE payment_intents SET status = 'cancelled' WHERE id = ? AND status = 'pending'").run(intentId);
      res.status(410).json({ error: "payment_expired", message: "Payment intent expired." });
      return;
    }

    const merchant = store.db.prepare("SELECT * FROM merchant_accounts WHERE id = ?").get(String(intent.merchant_id)) as
      | Record<string, unknown>
      | undefined;
    if (!merchant || String(merchant.status) !== "active") {
      res.status(409).json({ error: "merchant_inactive" });
      return;
    }
    if (String(merchant.owner_id) === req.authUser!.aweId && String(intent.environment) === "production") {
      res.status(400).json({ error: "self_payment", message: "Merchants cannot pay their own production checkout." });
      return;
    }

    const amountMinor = Number(intent.amount_minor);
    const feeMinor = Number(intent.fee_minor);
    const netMinor = Number(intent.net_minor);

    // Enforce user daily spending limit on production payments
    if (String(intent.environment) === "production") {
      const limitRow = store.db
        .prepare("SELECT daily_limit_minor FROM user_security_limits WHERE awe_id = ?")
        .get(req.authUser!.aweId) as { daily_limit_minor: number } | undefined;
      const dailyLimitMinor = limitRow?.daily_limit_minor ?? 10000000;
      const since24h = Date.now() - 24 * 60 * 60 * 1000;
      const spent = store.db
        .prepare(
          `SELECT COALESCE(SUM(amount_minor), 0) AS s FROM payment_intents
           WHERE buyer_id = ? AND environment = 'production' AND status IN ('paid', 'disputed') AND paid_at >= ?`
        )
        .get(req.authUser!.aweId, since24h) as { s: number };
      if (Number(spent.s) + amountMinor > dailyLimitMinor) {
        res.status(403).json({
          error: "daily_limit_exceeded",
          message: `Daily spending limit (${(dailyLimitMinor / MINOR_PER_ONECOIN).toFixed(2)} ONECOIN) exceeded.`
        });
        return;
      }
    }

    // Reserve row atomically BEFORE ledger write (prevents concurrent double-pay!)
    const lockUpd = store.db
      .prepare("UPDATE payment_intents SET status = 'paid', buyer_id = ?, paid_at = ?, finality_status = 'locally_verified' WHERE id = ? AND status = 'pending'")
      .run(req.authUser!.aweId, Date.now(), intentId);
    if (!lockUpd.changes) {
      res.status(409).json({ error: "already_processed" });
      return;
    }

    let ledgerEntryId: string | null = null;
    if (String(intent.environment) === "production") {
      const buyerAcct = ensureUserAccount(store, req.authUser!.aweId);
      const merchantAcct = ensureUserAccount(store, String(merchant.owner_id));
      try {
        const je = postJournalEntry(store, {
          idempotencyKey: `pay_intent_${intentId}`,
          entryType: "purchase",
          memo: `ONECOIN payment ${intentId} (${String(intent.payment_type)}, fee ${(Number(intent.fee_bps) / 100).toFixed(2)}%)`,
          referenceId: intentId,
          createdBy: req.authUser!.aweId,
          lines: [
            { accountId: buyerAcct, direction: "debit", amountMinor },
            { accountId: merchantAcct, direction: "credit", amountMinor: netMinor },
            { accountId: "acct_fees", direction: "credit", amountMinor: feeMinor }
          ],
          enforceNonNegativeAccounts: [buyerAcct]
        });
        ledgerEntryId = je.id;
        store.db.prepare("UPDATE payment_intents SET ledger_entry_id = ? WHERE id = ?").run(ledgerEntryId, intentId);
        hub.broadcast("ledger:updated", {});
      } catch (err) {
        // Revert payment reservation cleanly if ledger rejected (e.g., insufficient balance)
        store.db
          .prepare("UPDATE payment_intents SET status = 'pending', buyer_id = NULL, paid_at = NULL, finality_status = 'pending' WHERE id = ?")
          .run(intentId);
        if (err instanceof LedgerError) {
          res.status(409).json({ error: err.code, message: err.message });
          return;
        }
        throw err;
      }
    }

    const updated = store.db.prepare("SELECT * FROM payment_intents WHERE id = ?").get(intentId) as Record<string, unknown>;
    const wh = recordWebhookEvent(merchant, intentId, "payment.succeeded", {
      paymentIntentId: intentId,
      environment: String(intent.environment),
      amount: amountMinor / MINOR_PER_ONECOIN,
      fee: feeMinor / MINOR_PER_ONECOIN,
      net: netMinor / MINOR_PER_ONECOIN,
      finalityStatus: "locally_verified",
      ledgerEntryId
    });

    res.json({
      ok: true,
      intent: formatIntent(updated),
      webhook: wh,
      finalityNotice: "locally_verified in local SQLite ACID double-entry ledger (multi-node BFT consensus not yet active)."
    });
  });

  // Authoritative Verification API (never trusts client-side "paid" flags)
  app.post("/api/payments/intents/:id/verify", (req, res) => {
    const row = store.db.prepare("SELECT * FROM payment_intents WHERE id = ?").get(String(req.params.id)) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      res.status(404).json({ error: "not_found", verified: false });
      return;
    }
    const isProd = String(row.environment) === "production";
    const ledgerVerified = !isProd || Boolean(row.ledger_entry_id);
    const verified = String(row.status) === "paid" && ledgerVerified;
    res.json({
      verified,
      status: String(row.status),
      finalityStatus: String(row.finality_status),
      environment: String(row.environment),
      amount: Number(row.amount_minor) / MINOR_PER_ONECOIN,
      fee: Number(row.fee_minor) / MINOR_PER_ONECOIN,
      net: Number(row.net_minor) / MINOR_PER_ONECOIN,
      ledgerEntryId: row.ledger_entry_id ? String(row.ledger_entry_id) : null
    });
  });

  // Helper to execute atomic refund
  const executeRefund = (intentId: string, actorId: string, memoPrefix: string) => {
    const intent = store.db.prepare("SELECT * FROM payment_intents WHERE id = ?").get(intentId) as
      | Record<string, unknown>
      | undefined;
    if (!intent) throw new LedgerError("not_found", "Payment intent not found.");
    if (String(intent.status) !== "paid" && String(intent.status) !== "disputed") {
      throw new LedgerError("invalid_state", "Only paid or disputed payments can be refunded.");
    }
    const merchant = store.db.prepare("SELECT * FROM merchant_accounts WHERE id = ?").get(String(intent.merchant_id)) as Record<string, unknown>;

    const upd = store.db
      .prepare("UPDATE payment_intents SET status = 'refunded' WHERE id = ? AND status IN ('paid', 'disputed')")
      .run(intentId);
    if (!upd.changes) throw new LedgerError("already_refunded", "Payment already refunded.");

    let refundEntryId: string | null = null;
    if (String(intent.environment) === "production" && intent.buyer_id) {
      const buyerAcct = ensureUserAccount(store, String(intent.buyer_id));
      const merchantAcct = ensureUserAccount(store, String(merchant.owner_id));
      const je = postJournalEntry(store, {
        idempotencyKey: `pay_refund_${intentId}`,
        entryType: "transfer",
        memo: `${memoPrefix}: ${intentId}`,
        referenceId: intentId,
        createdBy: actorId,
        lines: [
          { accountId: merchantAcct, direction: "debit", amountMinor: Number(intent.net_minor) },
          { accountId: "acct_fees", direction: "debit", amountMinor: Number(intent.fee_minor) },
          { accountId: buyerAcct, direction: "credit", amountMinor: Number(intent.amount_minor) }
        ]
      });
      refundEntryId = je.id;
      store.db.prepare("UPDATE payment_intents SET refund_entry_id = ? WHERE id = ?").run(refundEntryId, intentId);
      hub.broadcast("ledger:updated", {});
    }
    recordWebhookEvent(merchant, intentId, "payment.refunded", { paymentIntentId: intentId, refundEntryId });
    return refundEntryId;
  };

  app.post("/api/payments/intents/:id/refund", requireAuth, (req, res) => {
    const intentId = String(req.params.id);
    const intent = store.db.prepare("SELECT merchant_id FROM payment_intents WHERE id = ?").get(intentId) as
      | { merchant_id: string }
      | undefined;
    if (!intent) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    const merchant = store.db.prepare("SELECT owner_id FROM merchant_accounts WHERE id = ?").get(intent.merchant_id) as
      | { owner_id: string }
      | undefined;
    if (!merchant || (merchant.owner_id !== req.authUser!.aweId && req.authUser!.role !== "founder")) {
      res.status(403).json({ error: "forbidden", message: "Only the merchant or Founder can issue a refund." });
      return;
    }
    try {
      const refundEntryId = executeRefund(intentId, req.authUser!.aweId, "ONECOIN refund");
      res.json({ ok: true, status: "refunded", refundEntryId });
    } catch (err) {
      if (err instanceof LedgerError) {
        res.status(409).json({ error: err.code, message: err.message });
        return;
      }
      throw err;
    }
  });

  // =========================================================================
  // 4. Disputes & Fair Admin Resolution
  // =========================================================================
  app.post("/api/payments/disputes", requireAuth, (req, res) => {
    const parsed = z
      .object({
        paymentIntentId: z.string().min(4).max(40),
        reason: z.string().trim().min(3).max(600),
        evidence: z.string().trim().max(1200).optional().default("")
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const intent = store.db.prepare("SELECT id, buyer_id, status FROM payment_intents WHERE id = ?").get(parsed.data.paymentIntentId) as
      | { id: string; buyer_id: string | null; status: string }
      | undefined;
    if (!intent || intent.buyer_id !== req.authUser!.aweId) {
      res.status(403).json({ error: "forbidden", message: "Only the buyer can open a dispute on this payment." });
      return;
    }
    if (intent.status !== "paid") {
      res.status(409).json({ error: "invalid_state", message: "Only paid payments can be disputed." });
      return;
    }
    const id = `dsp_${crypto.randomBytes(6).toString("hex")}`;
    store.db.prepare("UPDATE payment_intents SET status = 'disputed' WHERE id = ?").run(intent.id);
    store.db
      .prepare(
        "INSERT INTO payment_disputes(id, payment_intent_id, opened_by, reason, evidence, status, created_at) VALUES(?, ?, ?, ?, ?, 'open', ?)"
      )
      .run(id, intent.id, req.authUser!.aweId, parsed.data.reason, parsed.data.evidence, Date.now());
    store.audit(req.authUser!.aweId, "payments.dispute_opened", "payment_dispute", id, { paymentIntentId: intent.id });
    res.status(201).json({ ok: true, id });
  });

  app.get("/api/payments/disputes", requireAuth, (req, res) => {
    const isFounder = req.authUser!.role === "founder";
    const rows = isFounder
      ? (store.db.prepare("SELECT * FROM payment_disputes ORDER BY created_at DESC LIMIT 100").all() as Array<Record<string, unknown>>)
      : (store.db
          .prepare(
            `SELECT d.* FROM payment_disputes d
             JOIN payment_intents p ON p.id = d.payment_intent_id
             JOIN merchant_accounts m ON m.id = p.merchant_id
             WHERE d.opened_by = ? OR m.owner_id = ?
             ORDER BY d.created_at DESC LIMIT 100`
          )
          .all(req.authUser!.aweId, req.authUser!.aweId) as Array<Record<string, unknown>>);
    res.json({
      disputes: rows.map(d => ({
        id: String(d.id),
        paymentIntentId: String(d.payment_intent_id),
        openedBy: String(d.opened_by),
        reason: String(d.reason),
        evidence: String(d.evidence),
        status: String(d.status),
        resolutionNote: String(d.resolution_note || ""),
        resolvedBy: d.resolved_by ? String(d.resolved_by) : null,
        createdAt: Number(d.created_at),
        resolvedAt: d.resolved_at ? Number(d.resolved_at) : null
      }))
    });
  });

  app.post("/api/admin/payments/disputes/:id/resolve", requireAuth, requireFounder, (req, res) => {
    const id = String(req.params.id);
    const parsed = z
      .object({
        decision: z.enum(["resolved_refund", "resolved_release", "rejected"]),
        note: z.string().trim().max(600).optional().default("")
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const dispute = store.db.prepare("SELECT * FROM payment_disputes WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!dispute || String(dispute.status) !== "open") {
      res.status(404).json({ error: "dispute_not_open" });
      return;
    }
    let refundEntryId: string | null = null;
    if (parsed.data.decision === "resolved_refund") {
      refundEntryId = executeRefund(String(dispute.payment_intent_id), req.authUser!.aweId, "Dispute refund");
    } else {
      store.db.prepare("UPDATE payment_intents SET status = 'paid' WHERE id = ? AND status = 'disputed'").run(String(dispute.payment_intent_id));
    }
    store.db
      .prepare("UPDATE payment_disputes SET status = ?, resolution_note = ?, resolved_by = ?, resolved_at = ? WHERE id = ?")
      .run(parsed.data.decision, parsed.data.note, req.authUser!.aweId, Date.now(), id);
    store.audit(req.authUser!.aweId, "payments.dispute_resolved", "payment_dispute", id, { decision: parsed.data.decision });
    res.json({ ok: true, status: parsed.data.decision, refundEntryId });
  });

  // =========================================================================
  // 5. Subscriptions (Recurring Plans) & Signed Webhook Logs
  // =========================================================================
  app.post("/api/payments/subscriptions", requireAuth, (req, res) => {
    const parsed = z
      .object({
        merchantId: z.string().min(4).max(40),
        planName: z.string().trim().min(2).max(80),
        amount: z.number().positive().max(100000),
        intervalDays: z.number().int().min(1).max(365).default(30)
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_error" });
      return;
    }
    const merchant = store.db.prepare("SELECT id, status FROM merchant_accounts WHERE id = ?").get(parsed.data.merchantId) as
      | { id: string; status: string }
      | undefined;
    if (!merchant || merchant.status !== "active") {
      res.status(404).json({ error: "merchant_not_found" });
      return;
    }
    const id = `sub_${crypto.randomBytes(6).toString("hex")}`;
    const feeBps = getBpsForType(getFeeSchedule(), "subscription");
    const now = Date.now();
    store.db
      .prepare(
        `INSERT INTO payment_subscriptions(id, merchant_id, subscriber_id, plan_name, amount_minor, fee_bps, interval_days, status, next_charge_at, created_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`
      )
      .run(id, merchant.id, req.authUser!.aweId, parsed.data.planName, Math.round(parsed.data.amount * MINOR_PER_ONECOIN), feeBps, parsed.data.intervalDays, now + parsed.data.intervalDays * 86400000, now);
    res.status(201).json({ ok: true, id, feePercent: feeBps / 100 });
  });

  app.get("/api/payments/subscriptions", requireAuth, (req, res) => {
    const rows = store.db
      .prepare(
        `SELECT s.*, m.name AS merchant_name, m.environment FROM payment_subscriptions s
         JOIN merchant_accounts m ON m.id = s.merchant_id
         WHERE s.subscriber_id = ? OR m.owner_id = ? OR ? = 'founder'
         ORDER BY s.created_at DESC LIMIT 80`
      )
      .all(req.authUser!.aweId, req.authUser!.aweId, req.authUser!.role) as Array<Record<string, unknown>>;
    res.json({
      subscriptions: rows.map(s => ({
        id: String(s.id),
        merchantId: String(s.merchant_id),
        merchantName: String(s.merchant_name),
        environment: String(s.environment),
        subscriberId: String(s.subscriber_id),
        planName: String(s.plan_name),
        amount: Number(s.amount_minor) / MINOR_PER_ONECOIN,
        feePercent: Number(s.fee_bps) / 100,
        intervalDays: Number(s.interval_days),
        status: String(s.status),
        nextChargeAt: Number(s.next_charge_at),
        chargeCount: Number(s.charge_count),
        createdAt: Number(s.created_at)
      }))
    });
  });

  app.post("/api/payments/subscriptions/:id/cancel", requireAuth, (req, res) => {
    const id = String(req.params.id);
    const sub = store.db
      .prepare(
        `SELECT s.id, s.subscriber_id, m.owner_id FROM payment_subscriptions s
         JOIN merchant_accounts m ON m.id = s.merchant_id WHERE s.id = ?`
      )
      .get(id) as { id: string; subscriber_id: string; owner_id: string } | undefined;
    if (!sub) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (sub.subscriber_id !== req.authUser!.aweId && sub.owner_id !== req.authUser!.aweId && req.authUser!.role !== "founder") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    store.db.prepare("UPDATE payment_subscriptions SET status = 'cancelled' WHERE id = ?").run(id);
    res.json({ ok: true, status: "cancelled" });
  });

  app.get("/api/payments/webhooks", requireAuth, (req, res) => {
    const rows = store.db
      .prepare(
        `SELECT w.id, w.merchant_id, w.payment_intent_id, w.event_type, w.payload_json, w.signature_hmac, w.delivery_status, w.created_at
         FROM payment_webhooks w
         JOIN merchant_accounts m ON m.id = w.merchant_id
         WHERE m.owner_id = ? OR ? = 'founder'
         ORDER BY w.created_at DESC LIMIT 80`
      )
      .all(req.authUser!.aweId, req.authUser!.role) as Array<Record<string, unknown>>;
    res.json({
      webhooks: rows.map(w => ({
        id: String(w.id),
        merchantId: String(w.merchant_id),
        paymentIntentId: String(w.payment_intent_id),
        eventType: String(w.event_type),
        payload: JSON.parse(String(w.payload_json)),
        signatureHmac: String(w.signature_hmac),
        deliveryStatus: String(w.delivery_status),
        createdAt: Number(w.created_at)
      }))
    });
  });
}
