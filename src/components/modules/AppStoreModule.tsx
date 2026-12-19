import React, { useState } from "react";
import { Download, Flag, Heart, Star, Trash2 } from "lucide-react";
import { useAwenet } from "../../context/AwenetContext";
import { shortId } from "../../core/crypto";

export function AppStoreModule() {
  const {
    identity,
    apps,
    installApp,
    uninstallApp,
    rateApp,
    reportApp,
    transferOnecoin,
    openBrowserTarget,
    setActiveModule,
    notify
  } = useAwenet();

  const [category, setCategory] = useState("All");
  const [ratingTarget, setRatingTarget] = useState<string | null>(null);
  const [ratingVal, setRatingVal] = useState(5);
  const [ratingComment, setRatingComment] = useState("");
  const [reportTarget, setReportTarget] = useState<string | null>(null);
  const [reportReason, setReportReason] = useState("");

  const categories = ["All", ...Array.from(new Set(apps.map(a => a.category)))];
  const visible = category === "All" ? apps : apps.filter(a => a.category === category);

  const handleInstallToggle = async (id: string, installed: boolean) => {
    try {
      if (installed) await uninstallApp(id);
      else await installApp(id);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Install action failed.");
    }
  };

  const handleRateSubmit = async (appId: string) => {
    try {
      await rateApp(appId, ratingVal, ratingComment);
      setRatingTarget(null);
      setRatingComment("");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Rating failed.");
    }
  };

  const handleReportSubmit = async (appId: string) => {
    if (!reportReason.trim()) return;
    try {
      await reportApp(appId, reportReason.trim());
      setReportTarget(null);
      setReportReason("");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Report failed.");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F3F7FC]">AWENET App Store</h1>
          <p className="mt-1 text-sm text-[#8FA2B7]">
            Community-published apps stored in SQLite with real install records, ratings, moderation reports, and
            ONECOIN creator tipping.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setActiveModule("developer")}
          className="rounded-lg bg-[#DFC07A] px-4 py-2 text-xs font-semibold text-[#0B1017] hover:bg-[#ECD294]"
        >
          Publish an App
        </button>
      </div>

      {categories.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {categories.map(cat => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                category === cat
                  ? "border-[#DFC07A] bg-[#1A2636] text-[#DFC07A]"
                  : "border-[#223042] bg-[#111924] text-[#A7B7C8] hover:text-white"
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      )}

      {visible.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#2A3A4F] bg-[#111924]/50 p-10 text-center">
          <p className="text-sm font-medium text-[#ECF1F7]">No apps published in the catalog yet</p>
          <p className="mt-1 text-xs text-[#8FA2B7]">
            No hardcoded demo apps are shipped. Publish an `.awe` or external app from Developer Studio to list it here.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {visible.map(app => (
            <div key={app.id} className="flex flex-col justify-between rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-4">
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="font-display text-base font-semibold text-[#F3F7FC]">{app.name}</h2>
                    <div className="text-[11px] text-[#7E92A8]">
                      {app.category} · v{app.version} · {shortId(app.authorId, 6, 4)}
                    </div>
                  </div>
                  <span className="font-mono text-xs text-[#DFC07A]">
                    {app.priceMinor === 0 ? "Free" : `${(app.priceMinor / 1000).toFixed(2)} ONE`}
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-[#A7B7C8]">{app.description}</p>
                {app.permissions.length > 0 && (
                  <div className="text-[11px] text-[#7E92A8]">
                    Permissions: {app.permissions.join(", ")}
                  </div>
                )}
                <div className="flex items-center gap-4 text-[11px] text-[#8FA2B7] tabular-nums">
                  <span>{app.installCount} installs</span>
                  <span className="inline-flex items-center gap-1">
                    <Star className="h-3 w-3 text-[#DFC07A]" />
                    {app.avgRating !== null ? `${app.avgRating.toFixed(1)} (${app.ratingCount})` : "Unrated"}
                  </span>
                </div>
              </div>

              <div className="space-y-2 border-t border-[#1E2C3D] pt-3">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleInstallToggle(app.id, app.installed)}
                    className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold ${
                      app.installed
                        ? "border border-[#2B3C52] bg-[#0E1520] text-[#ECF1F7]"
                        : "bg-[#DFC07A] text-[#0B1017] hover:bg-[#ECD294]"
                    }`}
                  >
                    {app.installed ? <Trash2 className="h-3.5 w-3.5" /> : <Download className="h-3.5 w-3.5" />}
                    {app.installed ? "Remove" : "Install"}
                  </button>
                  {app.launchType === "awe" && (
                    <button
                      type="button"
                      onClick={() => openBrowserTarget(app.launchTarget)}
                      className="rounded-lg border border-[#2B3C52] bg-[#0E1520] px-3 py-2 text-xs text-[#ECF1F7] hover:border-[#DFC07A]"
                    >
                      Open
                    </button>
                  )}
                </div>

                <div className="flex items-center justify-between text-[11px] text-[#8FA2B7]">
                  <button
                    type="button"
                    onClick={() => setRatingTarget(ratingTarget === app.id ? null : app.id)}
                    className="inline-flex items-center gap-1 hover:text-[#DFC07A]"
                  >
                    <Star className="h-3 w-3" /> Rate
                  </button>
                  {app.authorId !== identity?.aweId && (
                    <button
                      type="button"
                      onClick={() =>
                        void transferOnecoin(app.authorId, 1, `Creator tip for ${app.name}`).catch(e =>
                          notify(e instanceof Error ? e.message : "Tip failed.")
                        )
                      }
                      className="inline-flex items-center gap-1 hover:text-[#4EC49F]"
                    >
                      <Heart className="h-3 w-3" /> Tip 1 ONE
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setReportTarget(reportTarget === app.id ? null : app.id)}
                    className="inline-flex items-center gap-1 hover:text-rose-400"
                  >
                    <Flag className="h-3 w-3" /> Report
                  </button>
                </div>

                {ratingTarget === app.id && (
                  <div className="space-y-2 rounded-lg border border-[#223042] bg-[#0E1520] p-2.5">
                    <select
                      value={ratingVal}
                      onChange={e => setRatingVal(Number(e.target.value))}
                      className="w-full rounded border border-[#223042] bg-[#0A0F16] px-2 py-1 text-xs text-[#ECF1F7]"
                    >
                      {[5, 4, 3, 2, 1].map(n => (
                        <option key={n} value={n}>
                          {n} stars
                        </option>
                      ))}
                    </select>
                    <input
                      value={ratingComment}
                      onChange={e => setRatingComment(e.target.value)}
                      placeholder="Short review (optional)"
                      className="w-full rounded border border-[#223042] bg-[#0A0F16] px-2 py-1 text-xs text-[#ECF1F7]"
                    />
                    <button
                      type="button"
                      onClick={() => void handleRateSubmit(app.id)}
                      className="w-full rounded bg-[#DFC07A] py-1 text-xs font-semibold text-[#0B1017]"
                    >
                      Submit Rating
                    </button>
                  </div>
                )}

                {reportTarget === app.id && (
                  <div className="space-y-2 rounded-lg border border-[#223042] bg-[#0E1520] p-2.5">
                    <input
                      value={reportReason}
                      onChange={e => setReportReason(e.target.value)}
                      placeholder="Reason for Founder review…"
                      className="w-full rounded border border-[#223042] bg-[#0A0F16] px-2 py-1 text-xs text-[#ECF1F7]"
                    />
                    <button
                      type="button"
                      onClick={() => void handleReportSubmit(app.id)}
                      className="w-full rounded bg-rose-500/80 py-1 text-xs font-semibold text-white"
                    >
                      Submit Report
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
