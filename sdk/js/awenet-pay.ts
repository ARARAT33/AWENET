import crypto from "node:crypto";

/**
 * AWENET ONECOIN Payment Module — External Website Integration Helper (Node 20+)
 * Keeps merchant API keys and webhook HMAC secrets strictly server-side.
 */

export interface CreateCheckoutParams {
  nodeUrl: string;
  merchantApiKey: string;
  amount: number;
  paymentType?: "checkout" | "subscription" | "invoice" | "qr";
  description?: string;
  idempotencyKey?: string;
  metadata?: Record<string, unknown>;
}

export async function createOnecoinCheckout(params: CreateCheckoutParams) {
  const base = params.nodeUrl.replace(/\/$/, "");
  const res = await fetch(`${base}/api/payments/intents`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-AWENET-API-KEY": params.merchantApiKey
    },
    body: JSON.stringify({
      amount: params.amount,
      paymentType: params.paymentType || "checkout",
      description: params.description || "",
      idempotencyKey: params.idempotencyKey,
      metadata: params.metadata || {}
    })
  });
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(`AWENET checkout error (${res.status}): ${String(data.message || data.error || "failed")}`);
  }
  return data;
}

export async function verifyOnecoinPayment(nodeUrl: string, paymentIntentId: string) {
  const base = nodeUrl.replace(/\/$/, "");
  const res = await fetch(`${base}/api/payments/intents/${encodeURIComponent(paymentIntentId)}/verify`, {
    method: "POST"
  });
  const data = (await res.json()) as {
    verified: boolean;
    status: string;
    finalityStatus: string;
    environment: string;
    amount: number;
    fee: number;
    net: number;
    ledgerEntryId: string | null;
  };
  if (!res.ok) {
    throw new Error(`AWENET verification error (${res.status})`);
  }
  return data;
}

/**
 * Constant-time HMAC-SHA256 webhook signature verifier.
 * Rejects tampered bodies or forged timestamps.
 */
export function verifyOnecoinWebhookSignature(params: {
  webhookSecret: string;
  timestampSec: number;
  rawPayloadJson: string;
  signatureHeaderHex: string;
  maxSkewSec?: number;
}): boolean {
  const maxSkew = params.maxSkewSec ?? 300;
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - params.timestampSec) > maxSkew) return false;

  const expected = crypto
    .createHmac("sha256", params.webhookSecret)
    .update(`${params.timestampSec}.${params.rawPayloadJson}`)
    .digest("hex");

  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(params.signatureHeaderHex, "hex");
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}
