import React, { useCallback, useEffect, useState } from "react";
import { PackagePlus, Receipt, RefreshCw, Search, ShoppingCart, Store, Trash2 } from "lucide-react";
import { useAwenet } from "../../context/AwenetContext";
import { apiRequest } from "../../core/api";

interface MarketListing {
  id: string;
  sellerId: string;
  sellerAlias: string;
  title: string;
  description: string;
  category: string;
  itemType: "digital" | "service" | "physical" | "compute";
  priceMinor: number;
  price: number;
  stock: number;
  status: string;
  isMine: boolean;
  createdAt: number;
}

interface MarketOrder {
  id: string;
  listingId: string;
  listingTitle: string;
  buyerId: string;
  buyerAlias: string;
  sellerId: string;
  sellerAlias: string;
  quantity: number;
  gross: number;
  fee: number;
  net: number;
  status: string;
  createdAt: number;
}

export function MarketplaceModule() {
  const { balance, refreshWallet, notify, identity } = useAwenet();
  const [tab, setTab] = useState<"browse" | "sell" | "orders">("browse");
  const [listings, setListings] = useState<MarketListing[]>([]);
  const [orders, setOrders] = useState<MarketOrder[]>([]);
  const [feePercent, setFeePercent] = useState(1.5);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<"all" | MarketListing["itemType"]>("all");
  const [loading, setLoading] = useState(false);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("Digital");
  const [itemType, setItemType] = useState<MarketListing["itemType"]>("digital");
  const [price, setPrice] = useState("2.5");
  const [stock, setStock] = useState("5");

  const loadListings = useCallback(async (q = "") => {
    setLoading(true);
    try {
      const qs = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : "";
      const res = await apiRequest<{ feePercent: number; listings: MarketListing[] }>("GET", `/api/market/listings${qs}`);
      setFeePercent(res.feePercent);
      setListings(res.listings);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to load Store.");
    } finally {
      setLoading(false);
    }
  }, [notify]);

  const loadOrders = useCallback(async () => {
    try {
      const res = await apiRequest<{ orders: MarketOrder[] }>("GET", "/api/market/orders");
      setOrders(res.orders);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadListings();
    void loadOrders();
  }, [loadListings, loadOrders]);

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericPrice = Number(price);
    const numericStock = Math.max(1, Math.floor(Number(stock) || 1));
    if (!title.trim() || numericPrice <= 0) {
      notify("Enter a valid title and positive price.");
      return;
    }
    try {
      await apiRequest("POST", "/api/market/listings", {
        title: title.trim(),
        description: description.trim(),
        category: category.trim() || "General",
        itemType,
        price: numericPrice,
        stock: numericStock
      });
      setTitle("");
      setDescription("");
      setTab("browse");
      await loadListings();
      notify("Item published to AWENET Store.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not publish listing.");
    }
  };

  const handleBuy = async (item: MarketListing) => {
    try {
      const res = await apiRequest<{ gross: number; fee: number; net: number }>(
        "POST",
        `/api/market/listings/${encodeURIComponent(item.id)}/buy`,
        { quantity: 1 }
      );
      await Promise.all([loadListings(search), loadOrders(), refreshWallet()]);
      notify(`Purchased "${item.title}" for ${res.gross.toFixed(3)} ONE (ONEBANK fee: ${res.fee.toFixed(3)} ONE).`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Purchase failed.");
    }
  };

  const handleRemove = async (id: string) => {
    try {
      await apiRequest("DELETE", `/api/market/listings/${encodeURIComponent(id)}`);
      await loadListings(search);
      notify("Listing removed.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not remove listing.");
    }
  };

  const filtered = listings.filter(item => (typeFilter === "all" ? true : item.itemType === typeFilter));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F3F7FC]">AWENET Store</h1>
          <p className="mt-1 text-sm text-[#8FA2B7]">
            Buy and sell digital goods, services, physical items, or compute directly with ONECOIN. Every sale routes a transparent{" "}
            <span className="font-mono text-[#DFC07A]">{feePercent}%</span> fee to ONEBANK.
          </p>
        </div>
        <div className="rounded-xl border border-[#223042] bg-[#111924] px-4 py-2 text-right">
          <div className="text-[10px] uppercase tracking-wider text-[#7E92A8]">Wallet Balance</div>
          <div className="font-mono text-sm font-bold tabular-nums text-[#DFC07A]">{balance.toFixed(3)} ONE</div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-[#223042] bg-[#0D141D] p-1">
          {(
            [
              { id: "browse", label: "Browse Store", icon: Store },
              { id: "sell", label: "Sell Item", icon: PackagePlus },
              { id: "orders", label: `My Orders (${orders.length})`, icon: Receipt }
            ] as const
          ).map(t => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors ${
                  tab === t.id ? "bg-[#1A2636] text-[#DFC07A]" : "text-[#9EB0C3] hover:text-[#ECF1F7]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        {tab === "browse" && (
          <div className="flex flex-wrap items-center gap-2">
            <form
              onSubmit={e => {
                e.preventDefault();
                void loadListings(search);
              }}
              className="flex items-center gap-2 rounded-lg border border-[#223042] bg-[#111924] px-3 py-1.5"
            >
              <Search className="h-3.5 w-3.5 text-[#7E92A8]" />
              <input
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search listings…"
                className="w-40 bg-transparent text-xs text-[#ECF1F7] focus:outline-none"
              />
            </form>
            <select
              value={typeFilter}
              onChange={e => setTypeFilter(e.target.value as typeof typeFilter)}
              className="rounded-lg border border-[#223042] bg-[#111924] px-3 py-1.5 text-xs text-[#ECF1F7]"
            >
              <option value="all">All Types</option>
              <option value="digital">Digital</option>
              <option value="service">Service</option>
              <option value="physical">Physical</option>
              <option value="compute">Compute</option>
            </select>
            <button
              type="button"
              onClick={() => void loadListings(search)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#223042] bg-[#111924] text-[#8FA2B7] hover:text-[#DFC07A]"
              aria-label="Refresh Store"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        )}
      </div>

      {tab === "browse" && (
        filtered.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#243347] bg-[#111924] p-12 text-center">
            <Store className="mx-auto h-8 w-8 text-[#4B5F77]" />
            <p className="mt-3 text-sm text-[#A7B7C8]">No items listed in the Store yet.</p>
            <button
              type="button"
              onClick={() => setTab("sell")}
              className="mt-4 rounded-lg bg-[#DFC07A] px-4 py-2 text-xs font-semibold text-[#0B1017]"
            >
              List the First Item
            </button>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map(item => {
              const estFee = (item.price * feePercent) / 100;
              return (
                <article
                  key={item.id}
                  className="flex flex-col justify-between rounded-2xl border border-[#223042] bg-[#111924] p-5 space-y-4"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-[#7E92A8]">
                      <span>{item.itemType}</span>
                      <span>{item.category}</span>
                    </div>
                    <h2 className="font-display text-base font-semibold text-[#F3F7FC]">{item.title}</h2>
                    {item.description && <p className="text-xs leading-relaxed text-[#9EB0C3] line-clamp-3">{item.description}</p>}
                  </div>

                  <div className="space-y-3 border-t border-[#1E2C3D] pt-3">
                    <div className="flex items-end justify-between">
                      <div>
                        <div className="font-mono text-lg font-bold tabular-nums text-[#DFC07A]">{item.price.toFixed(3)} ONE</div>
                        <div className="text-[10px] text-[#7E92A8]">
                          Seller: {item.sellerAlias} · Fee incl. {estFee.toFixed(3)} ONE
                        </div>
                      </div>
                      <span className="font-mono text-[11px] text-[#8FA2B7]">
                        {item.status === "sold_out" ? "Sold out" : `${item.stock} left`}
                      </span>
                    </div>

                    {item.isMine ? (
                      <button
                        type="button"
                        onClick={() => void handleRemove(item.id)}
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-rose-500/35 bg-[#0D141D] py-2 text-xs font-medium text-rose-300 hover:bg-rose-500/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Remove Listing
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={item.status !== "active" || item.stock <= 0}
                        onClick={() => void handleBuy(item)}
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#DFC07A] py-2 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296] disabled:opacity-40"
                      >
                        <ShoppingCart className="h-3.5 w-3.5" />
                        {item.status === "sold_out" ? "Sold Out" : "Buy with ONECOIN"}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )
      )}

      {tab === "sell" && (
        <form onSubmit={handlePublish} className="max-w-xl rounded-2xl border border-[#223042] bg-[#111924] p-6 space-y-4">
          <h2 className="font-display text-base font-semibold text-[#F3F7FC]">Publish New Store Listing</h2>
          <div>
            <label className="mb-1 block text-xs text-[#92A5B9]">Title *</label>
            <input
              value={title}
              onChange={e => setTitle(e.target.value)}
              required
              placeholder="e.g. Custom .awe Landing Page"
              className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3.5 py-2 text-sm text-[#ECF1F7]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-[#92A5B9]">Description</label>
            <textarea
              value={description}
              onChange={e => setDescription(e.target.value)}
              rows={3}
              placeholder="Describe what buyers receive…"
              className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] p-3 text-sm text-[#ECF1F7]"
            />
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs text-[#92A5B9]">Type</label>
              <select
                value={itemType}
                onChange={e => setItemType(e.target.value as MarketListing["itemType"])}
                className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-2 text-xs text-[#ECF1F7]"
              >
                <option value="digital">Digital</option>
                <option value="service">Service</option>
                <option value="physical">Physical</option>
                <option value="compute">Compute</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-[#92A5B9]">Category</label>
              <input
                value={category}
                onChange={e => setCategory(e.target.value)}
                className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-2 text-xs text-[#ECF1F7]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[#92A5B9]">Price (ONE)</label>
              <input
                type="number"
                step="0.001"
                min="0.001"
                value={price}
                onChange={e => setPrice(e.target.value)}
                className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-2 font-mono text-xs text-[#ECF1F7]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[#92A5B9]">Stock</label>
              <input
                type="number"
                min="1"
                value={stock}
                onChange={e => setStock(e.target.value)}
                className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-2 font-mono text-xs text-[#ECF1F7]"
              />
            </div>
          </div>
          <p className="text-[11px] text-[#7E92A8]">
            You receive {(Number(price || 0) * (1 - feePercent / 100)).toFixed(3)} ONE per sale after the {feePercent}% ONEBANK fee.
          </p>
          <button
            type="submit"
            className="w-full rounded-lg bg-[#DFC07A] py-2.5 text-sm font-semibold text-[#0B1017] hover:bg-[#EBD296]"
          >
            Publish to Store
          </button>
        </form>
      )}

      {tab === "orders" && (
        orders.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#243347] bg-[#111924] p-10 text-center text-sm text-[#8FA2B7]">
            No completed orders yet.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-[#223042] bg-[#111924]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#1E2C3D] text-[11px] uppercase tracking-wider text-[#7E92A8]">
                <tr>
                  <th className="px-4 py-3">Item</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Gross</th>
                  <th className="px-4 py-3">ONEBANK Fee</th>
                  <th className="px-4 py-3">Net</th>
                  <th className="px-4 py-3">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2C3D]">
                {orders.map(o => {
                  const isBuyer = o.buyerId === identity?.aweId;
                  return (
                    <tr key={o.id}>
                      <td className="px-4 py-3 font-medium text-[#ECF1F7]">{o.listingTitle}</td>
                      <td className="px-4 py-3 text-[#9EB0C3]">{isBuyer ? `Bought from ${o.sellerAlias}` : `Sold to ${o.buyerAlias}`}</td>
                      <td className="px-4 py-3 font-mono tabular-nums text-[#ECF1F7]">{o.gross.toFixed(3)} ONE</td>
                      <td className="px-4 py-3 font-mono tabular-nums text-[#DFC07A]">{o.fee.toFixed(3)} ONE</td>
                      <td className="px-4 py-3 font-mono tabular-nums text-[#4EC49F]">{o.net.toFixed(3)} ONE</td>
                      <td className="px-4 py-3 text-[#7E92A8]">{new Date(o.createdAt).toLocaleDateString()}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      )}
    </div>
  );
}
