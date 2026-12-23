import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Bot, Check, Copy, FileText, Send, Trash2 } from "lucide-react";
import { apiRequest, ApiError } from "../../core/api";
import { useAwenet } from "../../context/AwenetContext";
import type { CommandCenterMetrics, FounderAiMessage } from "./AdminTypes";

type AiMode = "executive" | "security" | "economy" | "strategy";

interface AdminFounderChatbotProps {
  metrics: CommandCenterMetrics | null;
  notify: (msg: string) => void;
  lang?: "en" | "hy";
}

const QUICK_PROMPTS_EN: Array<{ label: string; prompt: string }> = [
  {
    label: "Network Pulse",
    prompt: "Give a concise analysis of AWENET's current status: users, nodes, ONEBANK, and potential risks."
  },
  {
    label: "Security Audit",
    prompt: "Review our current protocol settings, session activity, and node reputation risks. What immediate security hardening should I apply?"
  },
  {
    label: "ONEBANK Strategy",
    prompt: "Suggest 3 concrete steps to optimize ONEBANK fees, bounty tasks, and Cloud revenue."
  },
  {
    label: "Growth & Bounties",
    prompt: "Draft 3 high-impact ecosystem bounty ideas for AWENET builders with fair ONECOIN rewards."
  },
  {
    label: "New Year UI & Icon",
    prompt: "Switch the global AWENET theme and app icon to the bright New Year Holiday theme with snowflakes and festive gold stars."
  },
  {
    label: "Winter Snow Look",
    prompt: "Change the global AWENET interface and app icon to Arctic Winter Frost with drifting snowflakes."
  },
  {
    label: "Spring Blossom Look",
    prompt: "Change the global AWENET interface and app icon to bright Spring Blossom with sakura petals."
  }
];

const QUICK_PROMPTS_HY: Array<{ label: string; prompt: string }> = [
  {
    label: "Ցանցի վիճակ",
    prompt: "Տուր AWENET ցանցի ներկայիս վիճակի կարճ վերլուծություն՝ օգտատերեր, հանգույցներ, ONEBANK և հնարավոր ռիսկեր։"
  },
  {
    label: "Անվտանգության աուդիտ",
    prompt: "Վերլուծիր մեր ընթացիկ պրոտոկոլի կարգավորումները, սեսիաների ակտիվությունը և հանգույցների ռիսկերը։"
  },
  {
    label: "Ամանորյա UI և Իկոն",
    prompt: "Փոխիր AWENET-ի ընդհանուր տեսքն ու հավելվածի իկոնը դեպի բաց Ամանորյա տոնական թեմա՝ փաթիլներով և ոսկե աստղերով։"
  },
  {
    label: "Գարնանային Ծաղկունք",
    prompt: "Փոխիր AWENET-ի տեսքն ու իկոնը դեպի բաց Գարնանային ծաղկունք՝ ծաղիկների թերթիկներով։"
  }
];

export function AdminFounderChatbot({ metrics, notify, lang = "en" }: AdminFounderChatbotProps) {
  const { refreshAppearance, refreshGeoPolicy } = useAwenet();
  const quickPrompts = lang === "hy" ? QUICK_PROMPTS_HY : QUICK_PROMPTS_EN;
  const [messages, setMessages] = useState<FounderAiMessage[]>([]);
  const [mode, setMode] = useState<AiMode>("executive");
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [aiNotConfigured, setAiNotConfigured] = useState(false);
  const [aiError, setAiError] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [localDigest, setLocalDigest] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const res = await apiRequest<{ messages: FounderAiMessage[] }>("GET", "/api/admin/ai/history");
      setMessages(res.messages || []);
    } catch {
      // ignore if unavailable
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages, localDigest]);

  const sendPrompt = async (textToSend: string) => {
    const clean = textToSend.trim();
    if (!clean || busy) return;
    const optimisticId = `tmp_${Date.now()}`;
    setMessages(prev => [
      ...prev,
      { id: optimisticId, role: "founder", content: clean, model: "gemini-helium", createdAt: Date.now() }
    ]);
    setPrompt("");
    setAiError("");
    setBusy(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        reply: string;
        appliedActions?: string[];
        userMessage: FounderAiMessage;
        aiMessage: FounderAiMessage;
      }>("POST", "/api/admin/ai", { prompt: clean, mode });
      setAiNotConfigured(false);
      setAiError("");
      setMessages(prev => [
        ...prev.filter(m => m.id !== optimisticId),
        res.userMessage,
        res.aiMessage
      ]);
      if (res.appliedActions && res.appliedActions.length > 0) {
        await Promise.all([refreshAppearance(), refreshGeoPolicy()]);
        notify(`AI applied: ${res.appliedActions.join(" · ")}`);
      }
    } catch (err) {
      setMessages(prev => prev.filter(m => m.id !== optimisticId));
      if (err instanceof ApiError && err.code === "ai_not_configured") {
        setAiNotConfigured(true);
        notify("GEMINI_API_KEY is not configured in Settings > Secrets.");
      } else {
        const msg = err instanceof Error ? err.message : "Founder AI request failed.";
        setAiError(msg);
        notify(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleClearHistory = async () => {
    try {
      await apiRequest("DELETE", "/api/admin/ai/history");
      setMessages([]);
      setLocalDigest(null);
      notify("Founder AI conversation history cleared.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to clear history.");
    }
  };

  const generateLocalDigest = () => {
    if (!metrics) {
      notify("Live telemetry metrics are still loading.");
      return;
    }
    const digest = [
      `AWENET Live SQLite Telemetry Digest (${new Date().toLocaleTimeString()})`,
      `• Identities: ${metrics.totalUsers} total (${metrics.activeUsers} active, ${metrics.suspendedUsers} suspended), ${metrics.activeSessions} active sessions, ${metrics.totalDevices} devices, ${metrics.wsConnections} live WS peers.`,
      `• Infrastructure: ${metrics.onlineNodes}/${metrics.totalNodes} nodes online (${metrics.totalCpu} CPU, ${metrics.totalRamGb} GB RAM, ${metrics.totalStorageGb} GB storage, ${metrics.totalClusters} infra clusters).`,
      `• Decontrol Cloud & Sites: ${metrics.runningCloudInstances}/${metrics.totalCloudInstances} running cloud instances (${metrics.cloudRevenueOnecoin.toFixed(3)} ONE revenue), ${metrics.totalSites} sites, ${metrics.totalApps} apps (${metrics.openReports} open reports).`,
      `• ONEBANK & Governance: ${metrics.circulatingSupply.toFixed(3)} ONE circulating, ${metrics.onebankFeeRevenue.toFixed(3)} ONE fee revenue, ${metrics.openBounties} open bounties (${metrics.pendingSubmissions} pending review), DB integrity ${metrics.integrityOk ? "VERIFIED OK" : "NEEDS CHECK"}.`
    ].join("\n");
    setLocalDigest(digest);
  };

  return (
    <section className="rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
            <Bot className="h-4 w-4 text-[#DFC07A]" />
            Founder Private AI Command Advisor
          </div>
          <p className="mt-0.5 text-[11px] text-[#8FA2B7]">
            Persistent multi-turn Gemini assistant grounded in live SQLite network telemetry (403 for non-founders).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="AI advisor focus mode"
            value={mode}
            onChange={e => setMode(e.target.value as AiMode)}
            className="rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-1.5 text-xs text-[#ECF1F7]"
          >
            <option value="executive">Executive Overview</option>
            <option value="security">Security &amp; Audit</option>
            <option value="economy">ONEBANK &amp; Economy</option>
            <option value="strategy">Ecosystem Strategy</option>
          </select>
          <button
            type="button"
            onClick={generateLocalDigest}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#2B3C52] bg-[#0D141D] px-3 py-1.5 text-xs text-[#4EC49F] hover:border-[#4EC49F]/60"
          >
            <FileText className="h-3.5 w-3.5" />
            Live DB Digest
          </button>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => void handleClearHistory()}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 px-2.5 py-1.5 text-xs text-rose-300 hover:bg-rose-500/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear
            </button>
          )}
        </div>
      </div>

      {aiNotConfigured && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-[#0D141D] px-4 py-3 text-xs text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
          <div>
            <strong>GEMINI_API_KEY</strong> is not configured on the server environment (`Settings &gt; Secrets`). Add `GEMINI_API_KEY` there to enable live Gemini responses; you can still use <strong>Live DB Digest</strong> above for verified local metrics.
          </div>
        </div>
      )}

      {!aiNotConfigured && aiError && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-[#0D141D] px-4 py-3 text-xs text-rose-300">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="min-w-0 break-words">{aiError}</div>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {quickPrompts.map(qp => (
          <button
            key={qp.label}
            type="button"
            disabled={busy}
            onClick={() => void sendPrompt(qp.prompt)}
            className="rounded-lg border border-[#223042] bg-[#0D141D] px-3 py-1.5 text-[11px] font-medium text-[#9EB0C3] hover:border-[#DFC07A]/60 hover:text-[#DFC07A] disabled:opacity-50"
          >
            {qp.label}
          </button>
        ))}
      </div>

      <div ref={listRef} className="h-96 overflow-y-auto rounded-xl border border-[#1E2C3D] bg-[#0D141D] p-4 space-y-3">
        {loadingHistory ? (
          <p className="text-xs text-[#7E92A8]">
            {lang === "hy" ? "Բեռնվում է հիմնադրի AI զրույցը…" : "Loading persisted Founder AI conversation…"}
          </p>
        ) : messages.length === 0 && !localDigest ? (
          <div className="space-y-2 text-xs text-[#8FA2B7]">
            <p>
              {lang === "hy"
                ? "Գրեք հարց կամ հրաման հայերենով կամ անգլերենով․ AI-ն ավտոմատ տեսնում է AWENET-ի իրական SQLite տվյալները (օգտատերեր, հանգույցներ, ONEBANK, Cloud, աուդիտ) և հիշում է նախորդ խոսակցությունը։"
                : "Write any executive question or command in English or Armenian. The AI reads live SQLite telemetry (users, nodes, ONEBANK, Cloud, audit logs) and saves your conversation privately."}
            </p>
          </div>
        ) : (
          <>
            {messages.map(m => (
              <div
                key={m.id}
                className={`max-w-[88%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                  m.role === "founder"
                    ? "ml-auto bg-[#DFC07A] text-[#0B1017] font-medium"
                    : "bg-[#16202E] text-[#ECF1F7] border border-[#223042]"
                }`}
              >
                <div className="flex items-center justify-between gap-3 mb-1 opacity-75 text-[10px]">
                  <span>{m.role === "founder" ? "Founder" : `Private AI (${m.model})`}</span>
                  <span className="flex items-center gap-2">
                    <span>{new Date(m.createdAt).toLocaleTimeString()}</span>
                    {m.role === "ai" && (
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(m.content);
                          setCopiedId(m.id);
                          setTimeout(() => setCopiedId(null), 1500);
                        }}
                        aria-label="Copy AI reply"
                        className="hover:text-[#DFC07A]"
                      >
                        {copiedId === m.id ? <Check className="h-3 w-3 text-[#4EC49F]" /> : <Copy className="h-3 w-3" />}
                      </button>
                    )}
                  </span>
                </div>
                <div>{m.content}</div>
              </div>
            ))}
            {localDigest && (
              <div className="rounded-xl border border-[#4EC49F]/40 bg-[#111924] p-3.5 text-xs leading-relaxed whitespace-pre-wrap text-[#ECF1F7] font-mono">
                {localDigest}
              </div>
            )}
          </>
        )}
      </div>

      <form
        onSubmit={e => {
          e.preventDefault();
          void sendPrompt(prompt);
        }}
        className="flex gap-2"
      >
        <input
          value={prompt}
          onChange={e => setPrompt(e.target.value)}
          placeholder="Write a command or strategic question in Armenian or English…"
          className="min-w-0 flex-1 rounded-xl border border-[#223042] bg-[#0A0F16] px-3.5 py-2.5 text-xs text-[#ECF1F7] focus:border-[#DFC07A] focus:outline-none"
        />
        <button
          type="submit"
          disabled={busy || !prompt.trim()}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#DFC07A] px-4 py-2.5 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296] disabled:opacity-50"
        >
          <Send className="h-3.5 w-3.5" />
          {busy ? "Thinking…" : "Send"}
        </button>
      </form>
    </section>
  );
}
