import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Camera,
  Download,
  FlipHorizontal2,
  Music,
  PictureInPicture2,
  Repeat,
  RotateCcw,
  Sliders,
  Sparkles,
  X
} from "lucide-react";
import { useAwenet, type ServerFile } from "../../context/AwenetContext";
import { getSessionToken } from "../../core/api";
import {
  DEFAULT_VIDEO_ADJUSTMENTS,
  VIDEO_FX_PRESETS,
  buildVideoFilterCss,
  classifyMediaFile,
  getVideoFxPreset,
  type VideoFxAdjustments,
  type VideoFxPresetId
} from "../../core/visualEffects";

interface MediaEffectsModalProps {
  file: ServerFile;
  onClose: () => void;
}

export function MediaEffectsModal({ file, onClose }: MediaEffectsModalProps) {
  const { comfortEffects, notify, downloadFile } = useAwenet();
  const kind = useMemo(() => classifyMediaFile(file.name, file.mimeType), [file.name, file.mimeType]);

  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string>("");
  const [loading, setLoading] = useState(true);

  const [presetId, setPresetId] = useState<VideoFxPresetId>("cinema_gold");
  const [adj, setAdj] = useState<VideoFxAdjustments>({ ...DEFAULT_VIDEO_ADJUSTMENTS });
  const [playbackRate, setPlaybackRate] = useState(1);
  const [loop, setLoop] = useState(true);
  const [ambientRgb, setAmbientRgb] = useState<[number, number, number]>([78, 196, 159]);
  const [audioBars, setAudioBars] = useState<number[]>(() => new Array(20).fill(0.16));

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const glowCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    const ctrl = new AbortController();

    const load = async () => {
      setLoading(true);
      setLoadError("");
      try {
        const headers: Record<string, string> = {};
        const token = getSessionToken();
        if (token) headers.Authorization = `Bearer ${token}`;
        const res = await fetch(`/api/files/${encodeURIComponent(file.id)}/download`, {
          headers,
          signal: ctrl.signal
        });
        if (!res.ok) throw new Error(`Could not load media (${res.status})`);
        const blob = await res.blob();
        if (!active) return;
        createdUrl = URL.createObjectURL(blob);
        setBlobUrl(createdUrl);
      } catch (err) {
        if (active && !(err instanceof DOMException && err.name === "AbortError")) {
          setLoadError(err instanceof Error ? err.message : "Failed to load media preview.");
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    void load();
    return () => {
      active = false;
      ctrl.abort();
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [file.id]);

  // Ambient Cinema Edge Glow sampler (throttled ~4fps, GPU-safe)
  useEffect(() => {
    if (!comfortEffects.cinemaGlow || !blobUrl || (kind !== "video" && kind !== "image")) {
      return;
    }
    const sample = () => {
      if (document.hidden) return;
      const src = kind === "video" ? videoRef.current : imageRef.current;
      if (!src) return;
      if (kind === "video") {
        const v = src as HTMLVideoElement;
        if (v.readyState < 2) return;
      } else {
        const img = src as HTMLImageElement;
        if (!img.complete || img.naturalWidth === 0) return;
      }
      let c = glowCanvasRef.current;
      if (!c) {
        c = document.createElement("canvas");
        c.width = 16;
        c.height = 9;
        glowCanvasRef.current = c;
      }
      const ctx = c.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;
      try {
        ctx.drawImage(src, 0, 0, 16, 9);
        const data = ctx.getImageData(0, 0, 16, 9).data;
        let r = 0;
        let g = 0;
        let b = 0;
        const pixels = data.length / 4;
        for (let i = 0; i < data.length; i += 4) {
          r += data[i];
          g += data[i + 1];
          b += data[i + 2];
        }
        if (pixels > 0) {
          setAmbientRgb([Math.round(r / pixels), Math.round(g / pixels), Math.round(b / pixels)]);
        }
      } catch {
        // Ignore cross-origin or decode readiness frames
      }
    };

    const timer = window.setInterval(sample, 260);
    sample();
    return () => window.clearInterval(timer);
  }, [blobUrl, comfortEffects.cinemaGlow, kind]);

  // Apply playbackRate to video/audio elements
  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = playbackRate;
    if (audioRef.current) audioRef.current.playbackRate = playbackRate;
  }, [playbackRate, blobUrl]);

  // Real Web Audio bars when playing audio files
  useEffect(() => {
    if (kind !== "audio" || !blobUrl || !audioRef.current) return;
    const el = audioRef.current;
    let raf = 0;
    let ctx: AudioContext | null = null;
    let analyser: AnalyserNode | null = null;
    let bins: Uint8Array<ArrayBuffer> | null = null;

    const startAnalyser = () => {
      if (ctx) return;
      try {
        const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        ctx = new AC();
        const source = ctx.createMediaElementSource(el);
        analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        source.connect(analyser);
        analyser.connect(ctx.destination);
        bins = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      } catch {
        ctx = null;
      }
    };

    const tick = () => {
      if (analyser && bins && !el.paused) {
        analyser.getByteFrequencyData(bins);
        const next: number[] = [];
        for (let i = 0; i < 20; i++) {
          const val = bins[i % bins.length] / 255;
          next.push(Math.max(0.14, Math.min(1, val * 1.15)));
        }
        setAudioBars(next);
      }
      raf = requestAnimationFrame(tick);
    };

    const onPlay = () => {
      startAnalyser();
      if (ctx?.state === "suspended") void ctx.resume();
    };
    el.addEventListener("play", onPlay);
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener("play", onPlay);
      if (ctx) void ctx.close().catch(() => {});
    };
  }, [blobUrl, kind]);

  const activePreset = useMemo(() => getVideoFxPreset(presetId), [presetId]);
  const filterCss = useMemo(() => buildVideoFilterCss(presetId, adj), [presetId, adj]);

  const handleSnapshot = () => {
    const src = kind === "video" ? videoRef.current : kind === "image" ? imageRef.current : null;
    if (!src) return;
    const width =
      kind === "video"
        ? (src as HTMLVideoElement).videoWidth || 1280
        : (src as HTMLImageElement).naturalWidth || 1280;
    const height =
      kind === "video"
        ? (src as HTMLVideoElement).videoHeight || 720
        : (src as HTMLImageElement).naturalHeight || 720;

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.save();
    if (filterCss !== "none") ctx.filter = filterCss;
    if (adj.mirror) {
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(src, 0, 0, width, height);
    ctx.restore();

    if (activePreset.tintHex !== "transparent") {
      ctx.fillStyle = activePreset.tintHex;
      ctx.fillRect(0, 0, width, height);
    }
    if (adj.vignette && activePreset.vignetteAlpha > 0) {
      const grad = ctx.createRadialGradient(
        width / 2,
        height / 2,
        Math.min(width, height) * 0.28,
        width / 2,
        height / 2,
        Math.max(width, height) * 0.72
      );
      grad.addColorStop(0, "rgba(0,0,0,0)");
      grad.addColorStop(1, `rgba(0,0,0,${activePreset.vignetteAlpha})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
    }

    canvas.toBlob(pngBlob => {
      if (!pngBlob) return;
      const url = URL.createObjectURL(pngBlob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${file.name.replace(/\.[^.]+$/, "")}-${presetId}-fx.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify("Filtered frame saved as PNG.");
    }, "image/png");
  };

  const handlePip = async () => {
    const v = videoRef.current;
    if (!v || !document.pictureInPictureEnabled) {
      notify("Picture-in-Picture is not supported in this browser.");
      return;
    }
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await v.requestPictureInPicture();
      }
    } catch {
      notify("Could not toggle Picture-in-Picture.");
    }
  };

  const glowStyle: React.CSSProperties = comfortEffects.cinemaGlow
    ? {
        boxShadow: `0 0 84px rgba(${ambientRgb[0]}, ${ambientRgb[1]}, ${ambientRgb[2]}, 0.34)`
      }
    : {};

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-3 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={`Theater effects player for ${file.name}`}
    >
      <div className="w-full max-w-5xl rounded-2xl border border-[#2B3C52] bg-[#111924] shadow-2xl overflow-hidden my-auto">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#223042] px-5 py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <Sparkles className="h-4 w-4 shrink-0 text-[#DFC07A]" />
            <div className="min-w-0">
              <div className="truncate font-display text-sm font-semibold text-[#F3F7FC]">{file.name}</div>
              <div className="text-[11px] text-[#8FA2B7]">
                Theater FX · {activePreset.label}
                {comfortEffects.cinemaGlow ? " · Ambient Edge Glow Active" : ""}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {(kind === "video" || kind === "image") && blobUrl && (
              <button
                type="button"
                onClick={handleSnapshot}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#2B3C52] bg-[#0D141D] px-3 py-1.5 text-xs font-medium text-[#DFC07A] hover:border-[#DFC07A]/60 whitespace-nowrap"
              >
                <Camera className="h-3.5 w-3.5" />
                Save FX Frame
              </button>
            )}
            <button
              type="button"
              onClick={() => void downloadFile(file.id, file.name).catch(e => notify(String(e)))}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#2B3C52] bg-[#0D141D] px-3 py-1.5 text-xs font-medium text-[#ECF1F7] hover:border-[#4EC49F]/60 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5 text-[#4EC49F]" />
              Download
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Theater Player"
              className="rounded-lg border border-[#223042] p-1.5 text-[#9EB0C3] hover:text-[#ECF1F7]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Main Split: Stage + Live FX Controls */}
        <div className="grid lg:grid-cols-[1fr_290px]">
          {/* Stage */}
          <div className="relative flex min-h-[300px] sm:min-h-[420px] items-center justify-center bg-[#080C12] p-4 sm:p-6">
            {loading ? (
              <div className="text-xs text-[#8FA2B7]">Decrypting &amp; streaming shards from AWENET servers…</div>
            ) : loadError ? (
              <div className="rounded-xl border border-rose-500/30 bg-rose-950/20 px-4 py-3 text-xs text-rose-300">
                {loadError}
              </div>
            ) : blobUrl && kind === "video" ? (
              <div
                style={glowStyle}
                className="relative w-full max-w-3xl overflow-hidden rounded-xl border border-white/10 bg-black transition-shadow duration-300"
              >
                <video
                  ref={videoRef}
                  src={blobUrl}
                  controls
                  autoPlay
                  loop={loop}
                  playsInline
                  style={{
                    filter: filterCss,
                    transform: adj.mirror ? "scaleX(-1)" : undefined
                  }}
                  className="max-h-[60vh] w-full object-contain transition-[filter] duration-150"
                />
                {activePreset.tintHex !== "transparent" && (
                  <div
                    className="pointer-events-none absolute inset-0"
                    style={{ backgroundColor: activePreset.tintHex }}
                  />
                )}
                {adj.vignette && activePreset.vignetteAlpha > 0 && (
                  <div
                    className="pointer-events-none absolute inset-0"
                    style={{
                      background: `radial-gradient(circle, transparent 48%, rgba(0,0,0,${activePreset.vignetteAlpha}) 100%)`
                    }}
                  />
                )}
              </div>
            ) : blobUrl && kind === "image" ? (
              <div
                style={glowStyle}
                className="relative max-w-full overflow-hidden rounded-xl border border-white/10 bg-black transition-shadow duration-300"
              >
                <img
                  ref={imageRef}
                  src={blobUrl}
                  alt={file.name}
                  style={{
                    filter: filterCss,
                    transform: adj.mirror ? "scaleX(-1)" : undefined
                  }}
                  className="max-h-[60vh] w-auto object-contain transition-[filter] duration-150"
                />
                {activePreset.tintHex !== "transparent" && (
                  <div
                    className="pointer-events-none absolute inset-0"
                    style={{ backgroundColor: activePreset.tintHex }}
                  />
                )}
                {adj.vignette && activePreset.vignetteAlpha > 0 && (
                  <div
                    className="pointer-events-none absolute inset-0"
                    style={{
                      background: `radial-gradient(circle, transparent 48%, rgba(0,0,0,${activePreset.vignetteAlpha}) 100%)`
                    }}
                  />
                )}
              </div>
            ) : blobUrl && kind === "audio" ? (
              <div className="w-full max-w-md rounded-2xl border border-[#223042] bg-[#111924] p-6 text-center space-y-5">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-[#DFC07A]/40 bg-[#DFC07A]/10 text-[#DFC07A]">
                  <Music className="h-6 w-6" />
                </div>
                <div className="flex h-20 items-end justify-center gap-1.5 px-2">
                  {audioBars.map((level, idx) => (
                    <span
                      key={idx}
                      style={{
                        transform: `scaleY(${level})`,
                        transformOrigin: "bottom"
                      }}
                      className="h-16 w-2 rounded-full bg-gradient-to-t from-[#4EC49F] to-[#DFC07A] transition-transform duration-75"
                    />
                  ))}
                </div>
                <audio ref={audioRef} src={blobUrl} controls loop={loop} className="w-full" />
              </div>
            ) : null}
          </div>

          {/* Live Effect Sidebar */}
          <aside className="border-t lg:border-t-0 lg:border-l border-[#223042] bg-[#0D141D] p-4 space-y-4">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F3F7FC]">
                <Sliders className="h-3.5 w-3.5 text-[#DFC07A]" />
                Visual FX Presets
              </span>
              <button
                type="button"
                onClick={() => {
                  setPresetId("original");
                  setAdj({ ...DEFAULT_VIDEO_ADJUSTMENTS });
                }}
                className="inline-flex items-center gap-1 text-[11px] text-[#8FA2B7] hover:text-[#DFC07A]"
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              {VIDEO_FX_PRESETS.map(p => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPresetId(p.id)}
                  className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-[11.5px] font-medium transition-colors ${
                    presetId === p.id
                      ? "border-[#DFC07A] bg-[#182433] text-[#F3F7FC]"
                      : "border-[#223042] bg-[#111924] text-[#9EB0C3] hover:border-[#32455D]"
                  }`}
                >
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: p.accentSwatch }}
                  />
                  <span className="truncate">{p.label}</span>
                </button>
              ))}
            </div>

            <div className="space-y-2.5 border-t border-[#1E2C3D] pt-3 text-[11.5px]">
              <div>
                <div className="flex justify-between text-[#8FA2B7]">
                  <span>Brightness</span>
                  <span className="font-mono tabular-nums text-[#ECF1F7]">
                    {adj.brightness > 0 ? `+${adj.brightness}` : adj.brightness}%
                  </span>
                </div>
                <input
                  type="range"
                  min={-40}
                  max={40}
                  step={2}
                  value={adj.brightness}
                  onChange={e => setAdj(a => ({ ...a, brightness: Number(e.target.value) }))}
                  className="w-full accent-[#DFC07A]"
                />
              </div>

              <div>
                <div className="flex justify-between text-[#8FA2B7]">
                  <span>Contrast</span>
                  <span className="font-mono tabular-nums text-[#ECF1F7]">
                    {adj.contrast > 0 ? `+${adj.contrast}` : adj.contrast}%
                  </span>
                </div>
                <input
                  type="range"
                  min={-40}
                  max={40}
                  step={2}
                  value={adj.contrast}
                  onChange={e => setAdj(a => ({ ...a, contrast: Number(e.target.value) }))}
                  className="w-full accent-[#DFC07A]"
                />
              </div>

              <div>
                <div className="flex justify-between text-[#8FA2B7]">
                  <span>Saturation</span>
                  <span className="font-mono tabular-nums text-[#ECF1F7]">
                    {adj.saturate > 0 ? `+${adj.saturate}` : adj.saturate}%
                  </span>
                </div>
                <input
                  type="range"
                  min={-50}
                  max={50}
                  step={2}
                  value={adj.saturate}
                  onChange={e => setAdj(a => ({ ...a, saturate: Number(e.target.value) }))}
                  className="w-full accent-[#4EC49F]"
                />
              </div>
            </div>

            {(kind === "video" || kind === "image") && (
              <div className="flex flex-wrap gap-2 border-t border-[#1E2C3D] pt-3">
                <button
                  type="button"
                  onClick={() => setAdj(a => ({ ...a, mirror: !a.mirror }))}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium ${
                    adj.mirror
                      ? "border-[#4EC49F]/60 bg-[#4EC49F]/15 text-[#4EC49F]"
                      : "border-[#223042] bg-[#111924] text-[#9EB0C3]"
                  }`}
                >
                  <FlipHorizontal2 className="h-3.5 w-3.5" />
                  Mirror
                </button>
                <button
                  type="button"
                  onClick={() => setAdj(a => ({ ...a, vignette: !a.vignette }))}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium ${
                    adj.vignette
                      ? "border-[#DFC07A]/60 bg-[#DFC07A]/15 text-[#DFC07A]"
                      : "border-[#223042] bg-[#111924] text-[#9EB0C3]"
                  }`}
                >
                  Cinema Vignette
                </button>
              </div>
            )}

            {(kind === "video" || kind === "audio") && (
              <div className="space-y-2 border-t border-[#1E2C3D] pt-3">
                <div className="text-[11px] font-medium text-[#8FA2B7]">Playback</div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {[0.5, 1, 1.5, 2].map(rate => (
                    <button
                      key={rate}
                      type="button"
                      onClick={() => setPlaybackRate(rate)}
                      className={`rounded-md border px-2 py-1 font-mono text-[11px] ${
                        playbackRate === rate
                          ? "border-[#DFC07A] bg-[#182433] text-[#DFC07A]"
                          : "border-[#223042] bg-[#111924] text-[#9EB0C3]"
                      }`}
                    >
                      {rate}x
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setLoop(v => !v)}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] ${
                      loop
                        ? "border-[#4EC49F]/60 bg-[#4EC49F]/15 text-[#4EC49F]"
                        : "border-[#223042] bg-[#111924] text-[#9EB0C3]"
                    }`}
                  >
                    <Repeat className="h-3 w-3" />
                    Loop
                  </button>
                  {kind === "video" && (
                    <button
                      type="button"
                      onClick={() => void handlePip()}
                      className="inline-flex items-center gap-1 rounded-md border border-[#223042] bg-[#111924] px-2 py-1 text-[11px] text-[#ECF1F7] hover:border-[#DFC07A]/60"
                    >
                      <PictureInPicture2 className="h-3 w-3" />
                      PiP
                    </button>
                  )}
                </div>
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}
