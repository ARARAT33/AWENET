import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Code2, CreditCard, RefreshCw, RotateCcw, Store } from "lucide-react";
import { apiRequest } from "../../core/api";
import { useAwenet } from "../../context/AwenetContext";
import { PAYMENT_STRINGS, type UiLang } from "../../i18n/strings";

interface FeeSchedule {
  checkoutBps: number;
  subscriptionBps: number;
  invoiceBps: number;
  qrBps: number;
}

interface Merchant {
  id: string;
  name: string;
  domain: string;
  environment: "sandbox" | "production";
  apiKeyPrefix: string;
  webhookUrl: string;
  status: string;
}

interface PaymentIntent {
  id: string;
  merchantId: string;
  buyerId: string | null;
  environment: string;
  paymentType: string;
  description: string;
  amount: number;
  feePercent: number;
  fee: number;
  net: number;
  status: string;
  finalityStatus: string;
  qrPayload: string;
  ledgerEntryId: string | null;
}

interface Dispute {
  id: string;
  paymentIntentId: string;
  reason: string;
  status: string;
  resolutionNote: string;
}

interface Subscription {
  id: string;
  merchantName: string;
  planName: string;
  amount: number;
  feePercent: number;
  intervalDays: number;
  status: string;
}

interface WebhookLog {
  id: string;
  paymentIntentId: string;
  eventType: string;
  signatureHmac: string;
  deliveryStatus: string;
}

export function PaymentsModule() {
  const { adminStatus, notify, refreshWallet } = useAwenet();
  const [lang, setLang] = useState<UiLang>("hy");
  const t = PAYMENT_STRINGS[lang];

  const [fees, setFees] = useState<FeeSchedule>({ checkoutBps: 200, subscriptionBps: 150, invoiceBps: 250, qrBps: 100 });
  const [merchants, setMerchants] = useState<Merchant[]>([]);
  const [intents, setIntents] = useState<PaymentIntent[]>([]);
  const [disputes, setDisputes] = useState<Dispute[]>([]);
  const [subs, setSubs] = useState<Subscription[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookLog[]>([]);
  const [newCreds, setNewCreds] = useState<{ apiKey: string; webhookSecret: string } | null>(null);

  const [mName, setMName] = useState("");
  const [mDomain, setMDomain] = useState("");
  const [mEnv, setMEnv] = useState<"sandbox" | "production">("sandbox");
  const [mWebhook, setMWebhook] = useState("");

  const [intentMerchantId, setIntentMerchantId] = useState("");
  const [intentAmount, setIntentAmount] = useState("10");
  const [intentType, setIntentType] = useState<"checkout" | "subscription" | "invoice" | "qr">("checkout");
  const [intentDesc, setIntentDesc] = useState("");

  const loadAll = useCallback(async () => {
    try {
      const [feeRes, mRes, iRes, dRes, sRes, wRes] = await Promise.all([
        apiRequest<{ schedule: FeeSchedule }>("GET", "/api/payments/fee-schedule"),
        apiRequest<{ merchants: Merchant[] }>("GET", "/api/payments/merchants"),
        apiRequest<{ intents: PaymentIntent[] }>("GET", "/api/payments/intents"),
        apiRequest<{ disputes: Dispute[] }>("GET", "/api/payments/disputes"),
        apiRequest<{ subscriptions: Subscription[] }>("GET", "/api/payments/subscriptions"),
        apiRequest<{ webhooks: WebhookLog[] }>("GET", "/api/payments/webhooks")
      ]);
      setFees(feeRes.schedule);
      setMerchants(mRes.merchants || []);
      if (!intentMerchantId && mRes.merchants?.length) {
        setIntentMerchantId(mRes.merchants[0].id);
      }
      setIntents(iRes.intents || []);
      setDisputes(dRes.disputes || []);
      setSubs(sRes.subscriptions || []);
      setWebhooks(wRes.webhooks || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to load payments");
    }
  }, [intentMerchantId, notify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const previewBps =
    intentType === "subscription"
      ? fees.subscriptionBps
      : intentType === "invoice"
        ? fees.invoiceBps
        : intentType === "qr"
          ? fees.qrBps
          : fees.checkoutBps;
  const previewAmt = Math.max(0, Number(intentAmount) || 0);
  const previewFee = (previewAmt * previewBps) / 10000;
  const previewNet = Math.max(0, previewAmt - previewFee);

  const handleSaveFees = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest("PUT", "/api/admin/payments/fee-schedule", fees);
      notify("ONEBANK 1–5% fee schedule saved");
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Fee update failed");
    }
  };

  const handleCreateMerchant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mName.trim()) return;
    try {
      const res = await apiRequest<{
        merchant: Merchant;
        oneTimeApiKey: string;
        oneTimeWebhookSecret: string;
      }>("POST", "/api/payments/merchants", {
        name: mName.trim(),
        domain: mDomain.trim(),
        environment: mEnv,
        webhookUrl: mWebhook.trim()
      });
      setNewCreds({ apiKey: res.oneTimeApiKey, webhookSecret: res.oneTimeWebhookSecret });
      setIntentMerchantId(res.merchant.id);
      setMName("");
      setMDomain("");
      setMWebhook("");
      notify("Merchant account created — save API key & webhook secret now");
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not create merchant");
    }
  };

  const handleCreateIntent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!intentMerchantId) return;
    try {
      await apiRequest("POST", "/api/payments/intents", {
        merchantId: intentMerchantId,
        amount: Number(intentAmount),
        paymentType: intentType,
        description: intentDesc.trim()
      });
      setIntentDesc("");
      notify("Payment intent created with transparent fee preview");
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Intent creation failed");
    }
  };

  const handlePayIntent = async (id: string) => {
    try {
      await apiRequest("POST", `/api/payments/intents/${encodeURIComponent(id)}/pay`);
      notify("Payment settled (locally_verified)");
      await loadAll();
      await refreshWallet();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Payment failed");
    }
  };

  const handleRefundIntent = async (id: string) => {
    try {
      await apiRequest("POST", `/api/payments/intents/${encodeURIComponent(id)}/refund`);
      notify("Refund executed atomically");
      await loadAll();
      await refreshWallet();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Refund failed");
    }
  };

  const handleResolveDispute = async (id: string, decision: "resolved_refund" | "resolved_release") => {
    try {
      await apiRequest("POST", `/api/admin/payments/disputes/${encodeURIComponent(id)}/resolve`, {
        decision,
        note: "Resolved via ONEBANK Payment Center"
      });
      notify(`Dispute ${decision}`);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Resolution failed");
    }
  };

  const snippet = `// External website server-side checkout creation
const res = await fetch("https://your-awenet-node/api/payments/intents", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "X-AWENET-API-KEY": process.env.AWENET_MERCHANT_KEY
  },
  body: JSON.stringify({
    amount: 25,
    paymentType: "checkout",
    description: "Order #1042"
  })
});`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#223042] pb-4">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold text-[#F3F7FC] flex items-center gap-2.5">
            <CreditCard className="h-6 w-6 text-[#DFC07A] shrink-0" />
            <span>{t.title}</span>
          </h1>
          <p className="mt-1 text-sm text-[#8FA2B7]">{t.subtitle}</p>
        </div>
        <div className="flex items-center gap-1.5 rounded-xl border border-[#223042] bg-[#111924] p-1">
          {(["hy", "en", "ru"] as UiLang[]).map(code => (
            <button
              key={code}
              type="button"
              onClick={() => setLang(code)}
              className={`rounded-lg px-2.5 py-1 text-xs font-semibold uppercase ${
                lang === code ? "bg-[#DFC07A] text-[#0D141D]" : "text-[#8FA2B7] hover:text-[#F3F7FC]"
              }`}
            >
              {code}
            </button>
          ))}
        </div>
      </div>

      {/* ONEBANK 1–5% Transparent Fee Schedule */}
      <section className="rounded-2xl border border-[#223042] bg-[#111924] p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-base font-bold text-[#F3F7FC]">{t.feesTitle}</h2>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1 rounded-lg border border-[#2A3A4F] px-2.5 py-1 text-xs text-[#8FA2B7] hover:text-[#F3F7FC]"
          >
            <RefreshCw className="h-3 w-3" /> Refresh
          </button>
        </div>
        <form
          onSubmit={handleSaveFees}
          className={`grid grid-cols-2 gap-3 ${adminStatus?.isFounder ? "lg:grid-cols-5" : "lg:grid-cols-4"}`}
        >
          {(
            [
              ["checkoutBps", "Checkout"],
              ["subscriptionBps", "Subscription"],
              ["invoiceBps", "Invoice"],
              ["qrBps", "QR Payment"]
            ] as const
          ).map(([field, label]) => (
            <label key={field} className="rounded-xl border border-[#223042] bg-[#0D141D] p-3 text-xs space-y-1">
              <span className="text-[#7E92A8]">{label} (%)</span>
              <input
                type="number"
                step={0.1}
                min={1}
                max={5}
                disabled={!adminStatus?.isFounder}
                value={Number((fees[field] / 100).toFixed(2))}
                onChange={e =>
                  setFees(prev => ({ ...prev, [field]: Math.round(Math.max(1, Math.min(5, Number(e.target.value) || 1)) * 100) }))
                }
                className="w-full rounded-lg border border-[#2A3A4F] bg-[#111924] px-2.5 py-1.5 font-mono text-sm text-[#DFC07A] disabled:opacity-70"
              />
            </label>
          ))}
          {adminStatus?.isFounder && (
            <div className="col-span-2 lg:col-span-1 flex items-end">
              <button
                type="submit"
                className="w-full rounded-xl bg-[#DFC07A] py-2.5 text-xs font-semibold text-[#0D141D] hover:opacity-90"
              >
                Save Fees
              </button>
            </div>
          )}
        </form>
      </section>

      {/* Merchant Creation & Checkout Intent Creator */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="rounded-2xl border border-[#223042] bg-[#111924] p-5 space-y-3">
          <h2 className="font-display text-base font-bold text-[#F3F7FC] flex items-center gap-2">
            <Store className="h-4 w-4 text-[#DFC07A]" />
            {t.merchantsTitle}
          </h2>
          <form onSubmit={handleCreateMerchant} className="space-y-2.5">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                value={mName}
                onChange={e => setMName(e.target.value)}
                placeholder="Merchant name"
                className="rounded-xl border border-[#2A3A4F] bg-[#0D141D] px-3 py-2 text-xs text-[#F3F7FC]"
              />
              <select
                value={mEnv}
                onChange={e => setMEnv(e.target.value as "sandbox" | "production")}
                className="rounded-xl border border-[#2A3A4F] bg-[#0D141D] px-3 py-2 text-xs text-[#F3F7FC]"
              >
                <option value="sandbox">Sandbox (test mode)</option>
                <option value="production">Production (real ONECOIN)</option>
              </select>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                value={mDomain}
                onChange={e => setMDomain(e.target.value)}
                placeholder="Site domain (e.g. shop.awe)"
                className="rounded-xl border border-[#2A3A4F] bg-[#0D141D] px-3 py-2 text-xs text-[#F3F7FC]"
              />
              <input
                value={mWebhook}
                onChange={e => setMWebhook(e.target.value)}
                placeholder="https:// webhook URL (optional)"
                className="rounded-xl border border-[#2A3A4F] bg-[#0D141D] px-3 py-2 text-xs text-[#F3F7FC]"
              />
            </div>
            <button type="submit" className="w-full rounded-xl bg-[#DFC07A] py-2 text-xs font-semibold text-[#0D141D]">
              {t.createMerchant}
            </button>
          </form>

          {newCreds && (
            <div className="rounded-xl border border-[#2A3A4F] bg-[#0D141D] p-3 text-xs space-y-1">
              <div className="text-[#4EC49F] font-semibold">One-time Merchant Credentials (save now):</div>
              <div className="font-mono text-[11px] break-all text-[#F3F7FC]">API Key: {newCreds.apiKey}</div>
              <div className="font-mono text-[11px] break-all text-[#8FA2B7]">Webhook Secret: {newCreds.webhookSecret}</div>
            </div>
          )}

          <div className="space-y-1.5 max-h-36 overflow-y-auto">
            {merchants.map(m => (
              <div key={m.id} className="flex items-center justify-between rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-2 text-xs">
                <div className="min-w-0">
                  <span className="font-medium text-[#F3F7FC]">{m.name}</span>
                  <span className="ml-2 font-mono text-[10px] text-[#7E92A8]">{m.apiKeyPrefix}…</span>
                </div>
                <span className={`font-mono text-[10px] uppercase ${m.environment === "production" ? "text-[#4EC49F]" : "text-[#DFC07A]"}`}>
                  {m.environment}
                </span>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-2xl border border-[#223042] bg-[#111924] p-5 space-y-3">
          <h2 className="font-display text-base font-bold text-[#F3F7FC]">{t.checkoutTitle}</h2>
          <form onSubmit={handleCreateIntent} className="space-y-2.5">
            <select
              value={intentMerchantId}
              onChange={e => setIntentMerchantId(e.target.value)}
              className="w-full rounded-xl border border-[#2A3A4F] bg-[#0D141D] px-3 py-2 text-xs text-[#F3F7FC]"
            >
              {merchants.length === 0 && <option value="">Create a merchant first…</option>}
              {merchants.map(m => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.environment})
                </option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                step={0.01}
                min={0.01}
                value={intentAmount}
                onChange={e => setIntentAmount(e.target.value)}
                placeholder="Amount (ONECOIN)"
                className="rounded-xl border border-[#2A3A4F] bg-[#0D141D] px-3 py-2 text-xs text-[#F3F7FC]"
              />
              <select
                value={intentType}
                onChange={e => setIntentType(e.target.value as "checkout" | "subscription" | "invoice" | "qr")}
                className="rounded-xl border border-[#2A3A4F] bg-[#0D141D] px-3 py-2 text-xs text-[#F3F7FC]"
              >
                <option value="checkout">Checkout</option>
                <option value="subscription">Subscription</option>
                <option value="invoice">Invoice</option>
                <option value="qr">QR Payment</option>
              </select>
            </div>
            <input
              value={intentDesc}
              onChange={e => setIntentDesc(e.target.value)}
              placeholder="Order description"
              className="w-full rounded-xl border border-[#2A3A4F] bg-[#0D141D] px-3 py-2 text-xs text-[#F3F7FC]"
            />
            <div className="rounded-xl border border-[#223042] bg-[#0D141D] px-3 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
              <span className="text-[#8FA2B7]">Transparent fee ({(previewBps / 100).toFixed(2)}%):</span>
              <span className="font-mono text-[#DFC07A]">{previewFee.toFixed(3)} ONE</span>
              <span className="text-[#8FA2B7]">Merchant receives:</span>
              <span className="font-mono text-[#4EC49F]">{previewNet.toFixed(3)} ONE</span>
            </div>
            <button
              type="submit"
              disabled={!intentMerchantId}
              className="w-full rounded-xl bg-[#4EC49F] py-2 text-xs font-semibold text-[#0D141D] disabled:opacity-50"
            >
              {t.createIntent}
            </button>
          </form>
        </section>
      </div>

      {/* Payment Intents Table */}
      <section className="rounded-2xl border border-[#223042] bg-[#111924] p-5 space-y-3">
        <h2 className="font-display text-base font-bold text-[#F3F7FC]">{t.intentsTitle}</h2>
        <div className="space-y-2">
          {intents.length === 0 ? (
            <p className="text-xs text-[#8FA2B7]">No payment intents created yet.</p>
          ) : (
            intents.map(pi => (
              <div
                key={pi.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#223042] bg-[#0D141D] px-4 py-3 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold text-[#F3F7FC]">{pi.id}</span>
                    <span className="font-mono text-[10px] uppercase text-[#DFC07A]">{pi.environment}</span>
                    <span className="font-mono text-[10px] uppercase text-[#4EC49F]">{pi.status}</span>
                    <span className="font-mono text-[10px] text-[#7E92A8]">finality: {pi.finalityStatus}</span>
                  </div>
                  <div className="text-[#8FA2B7]">
                    {pi.description || pi.paymentType} · Gross {pi.amount.toFixed(3)} ONE · Fee {pi.fee.toFixed(3)} ONE ({pi.feePercent.toFixed(2)}%) · Net {pi.net.toFixed(3)} ONE
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {pi.status === "pending" && (
                    <button
                      type="button"
                      onClick={() => handlePayIntent(pi.id)}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#4EC49F] px-3 py-1.5 font-semibold text-[#0D141D]"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" /> Pay Now
                    </button>
                  )}
                  {(pi.status === "paid" || pi.status === "disputed") && (
                    <button
                      type="button"
                      onClick={() => handleRefundIntent(pi.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#2A3A4F] bg-[#182433] px-3 py-1.5 text-[#ECF1F7]"
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> Refund
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Disputes, Webhooks & Integration Docs */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="rounded-2xl border border-[#223042] bg-[#111924] p-5 space-y-3">
          <h2 className="font-display text-base font-bold text-[#F3F7FC] flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-[#DFC07A]" />
            {t.disputesTitle} ({disputes.length}) · {t.subsTitle} ({subs.length})
          </h2>
          {disputes.length === 0 ? (
            <p className="text-xs text-[#8FA2B7]">No payment disputes open.</p>
          ) : (
            <div className="space-y-2">
              {disputes.map(d => (
                <div key={d.id} className="rounded-xl border border-[#223042] bg-[#0D141D] p-3 text-xs space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[#F3F7FC]">{d.paymentIntentId}</span>
                    <span className="font-mono text-[10px] uppercase text-[#DFC07A]">{d.status}</span>
                  </div>
                  <p className="text-[#8FA2B7]">{d.reason}</p>
                  {d.status === "open" && adminStatus?.isFounder && (
                    <div className="flex gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => handleResolveDispute(d.id, "resolved_refund")}
                        className="rounded-lg bg-[#DFC07A] px-2.5 py-1 text-[11px] font-semibold text-[#0D141D]"
                      >
                        Refund Buyer
                      </button>
                      <button
                        type="button"
                        onClick={() => handleResolveDispute(d.id, "resolved_release")}
                        className="rounded-lg border border-[#2A3A4F] px-2.5 py-1 text-[11px] text-[#ECF1F7]"
                      >
                        Release to Merchant
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="pt-2 border-t border-[#223042]">
            <h3 className="text-xs font-semibold text-[#ECF1F7] mb-2">{t.webhooksTitle} ({webhooks.length})</h3>
            <div className="space-y-1.5 max-h-36 overflow-y-auto">
              {webhooks.map(w => (
                <div key={w.id} className="rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-1.5 font-mono text-[10.5px] text-[#8FA2B7] truncate">
                  <span className="text-[#4EC49F]">{w.eventType}</span> · {w.deliveryStatus} · HMAC {w.signatureHmac.slice(0, 12)}…
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="rounded-2xl border border-[#223042] bg-[#111924] p-5 space-y-3">
          <h2 className="font-display text-base font-bold text-[#F3F7FC] flex items-center gap-2">
            <Code2 className="h-4 w-4 text-[#4EC49F]" />
            {t.integrateTitle}
          </h2>
          <pre className="overflow-x-auto rounded-xl border border-[#223042] bg-[#0D141D] p-3 font-mono text-[11px] leading-relaxed text-[#ECF1F7]">
            {snippet}
          </pre>
          <p className="text-xs text-[#8FA2B7]">
            Always verify settled payments server-side via <code className="font-mono text-[#DFC07A]">POST /api/payments/intents/:id/verify</code> before fulfilling orders.
          </p>
        </section>
      </div>
    </div>
  );
}
