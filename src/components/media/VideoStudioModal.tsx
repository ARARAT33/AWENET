import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Camera,
  CheckCircle2,
  Circle,
  Download,
  Film,
  FlipHorizontal2,
  RotateCcw,
  Sparkles,
  Square,
  Upload,
  X
} from "lucide-react";
import { useAwenet } from "../../context/AwenetContext";
import {
  DEFAULT_VIDEO_ADJUSTMENTS,
  VIDEO_FX_PRESETS,
  buildVideoFilterCss,
  getVideoFxPreset,
  type VideoFxAdjustments,
  type VideoFxPresetId
} from "../../core/visualEffects";

interface VideoStudioModalProps {
  replicationTarget: number;
  onSavedToFiles: (fileId?: string) => void;
  onClose: () => void;
}

export function VideoStudioModal({
  replicationTarget,
  onSavedToFiles,
  onClose
}: VideoStudioModalProps) {
  const { uploadFiles, notify } = useAwenet();
  const [sourceMode, setSourceMode] = useState<"stage" | "camera">("stage");
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [presetId, setPresetId] = useState<VideoFxPresetId>("cinema_gold");
  const [adj, setAdj] = useState<VideoFxAdjustments>({ ...DEFAULT_VIDEO_ADJUSTMENTS });

  const [recording, setRecording] = useState(false);
  const [recordSec, setRecordSec] = useState(0);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedUrl, setRecordedUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cameraVideoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);

  const preset = useMemo(() => getVideoFxPreset(presetId), [presetId]);
  const filterCss = useMemo(() => buildVideoFilterCss(presetId, adj), [presetId, adj]);

  // Camera stream lifecycle when user picks Live Camera
  useEffect(() => {
    if (sourceMode !== "camera") {
      cameraStreamRef.current?.getTracks().forEach(t => t.stop());
      cameraStreamRef.current = null;
      setCameraReady(false);
      setCameraError("");
      return;
    }

    let cancelled = false;
    const openCam = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false
        });
        if (cancelled) {
          stream.getTracks().forEach(t => t.stop());
          return;
        }
        cameraStreamRef.current = stream;
        if (cameraVideoRef.current) {
          cameraVideoRef.current.srcObject = stream;
          await cameraVideoRef.current.play().catch(() => {});
        }
        setCameraReady(true);
        setCameraError("");
      } catch {
        if (!cancelled) {
          setCameraReady(false);
          setCameraError("Camera permission unavailable — using AWENET Visual Stage.");
          setSourceMode("stage");
        }
      }
    };
    void openCam();
    return () => {
      cancelled = true;
      cameraStreamRef.current?.getTracks().forEach(t => t.stop());
      cameraStreamRef.current = null;
    };
  }, [sourceMode]);

  // Real-time FX compositing loop onto output canvas (720p)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    const startMs = performance.now();

    const renderFrame = (now: number) => {
      const w = canvas.width;
      const h = canvas.height;
      const t = (now - startMs) * 0.001;

      ctx.save();
      ctx.clearRect(0, 0, w, h);

      if (filterCss !== "none") {
        ctx.filter = filterCss;
      }
      if (adj.mirror) {
        ctx.translate(w, 0);
        ctx.scale(-1, 1);
      }

      if (sourceMode === "camera" && cameraReady && cameraVideoRef.current && cameraVideoRef.current.readyState >= 2) {
        ctx.drawImage(cameraVideoRef.current, 0, 0, w, h);
      } else {
        // Procedural AWENET Ambient Cinema Stage
        const bgGrad = ctx.createLinearGradient(0, 0, w, h);
        bgGrad.addColorStop(0, "#080E17");
        bgGrad.addColorStop(0.55, "#0F1D2F");
        bgGrad.addColorStop(1, "#071018");
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, w, h);

        // Flowing liquid light ribbons
        const orbs = [
          { x: 0.3 + Math.sin(t * 0.7) * 0.18, y: 0.4 + Math.cos(t * 0.55) * 0.16, r: 260, c: "rgba(223,192,122,0.44)" },
          { x: 0.7 + Math.cos(t * 0.6) * 0.16, y: 0.6 + Math.sin(t * 0.48) * 0.18, r: 290, c: "rgba(78,196,159,0.36)" },
          { x: 0.5 + Math.sin(t * 0.9) * 0.12, y: 0.25 + Math.sin(t * 0.7) * 0.1, r: 210, c: "rgba(96,152,224,0.28)" }
        ];
        for (const o of orbs) {
          const rg = ctx.createRadialGradient(o.x * w, o.y * h, 10, o.x * w, o.y * h, o.r);
          rg.addColorStop(0, o.c);
          rg.addColorStop(1, "rgba(0,0,0,0)");
          ctx.fillStyle = rg;
          ctx.beginPath();
          ctx.arc(o.x * w, o.y * h, o.r, 0, Math.PI * 2);
          ctx.fill();
        }

        // Geometric orbital rings
        ctx.strokeStyle = "rgba(223,192,122,0.34)";
        ctx.lineWidth = 1.5;
        for (let i = 0; i < 3; i++) {
          ctx.beginPath();
          ctx.ellipse(
            w * 0.5,
            h * 0.5,
            135 + i * 52,
            78 + i * 32,
            t * (0.28 + i * 0.12) * (i % 2 === 0 ? 1 : -1),
            0,
            Math.PI * 2
          );
          ctx.stroke();
        }
      }

      ctx.restore();

      if (sourceMode === "stage") {
        ctx.fillStyle = "rgba(243,247,252,0.94)";
        ctx.font = "600 22px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("AWENET FX STUDIO", w * 0.5, h * 0.5 + 8);
      }

      if (preset.tintHex !== "transparent") {
        ctx.fillStyle = preset.tintHex;
        ctx.fillRect(0, 0, w, h);
      }

      if (adj.vignette && preset.vignetteAlpha > 0) {
        const vig = ctx.createRadialGradient(w / 2, h / 2, h * 0.25, w / 2, h / 2, w * 0.65);
        vig.addColorStop(0, "rgba(0,0,0,0)");
        vig.addColorStop(1, `rgba(0,0,0,${preset.vignetteAlpha})`);
        ctx.fillStyle = vig;
        ctx.fillRect(0, 0, w, h);
      }

      raf = requestAnimationFrame(renderFrame);
    };

    raf = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(raf);
  }, [sourceMode, cameraReady, filterCss, adj.mirror, adj.vignette, preset.tintHex, preset.vignetteAlpha]);

  useEffect(() => {
    if (!recording) return;
    const id = window.setInterval(() => setRecordSec(s => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [recording]);

  useEffect(() => {
    return () => {
      if (recordedUrl) URL.revokeObjectURL(recordedUrl);
      if (recorderRef.current && recorderRef.current.state === "recording") {
        recorderRef.current.stop();
      }
    };
  }, [recordedUrl]);

  const startRecording = () => {
    const canvas = canvasRef.current;
    if (!canvas || typeof MediaRecorder === "undefined") {
      notify("MediaRecorder is unavailable in this browser.");
      return;
    }
    if (recordedUrl) URL.revokeObjectURL(recordedUrl);
    setRecordedUrl(null);
    setRecordedBlob(null);
    setRecordSec(0);
    chunksRef.current = [];

    const stream = canvas.captureStream(30);
    const mimeCandidates = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];
    const mimeType = mimeCandidates.find(m => MediaRecorder.isTypeSupported(m)) || "video/webm";

    try {
      const rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 2_200_000 });
      rec.ondataavailable = ev => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: "video/webm" });
        setRecordedBlob(blob);
        setRecordedUrl(URL.createObjectURL(blob));
        setRecording(false);
      };
      recorderRef.current = rec;
      rec.start(250);
      setRecording(true);
    } catch {
      notify("Could not start WebM video recorder.");
    }
  };

  const stopRecording = () => {
    if (recorderRef.current && recorderRef.current.state === "recording") {
      recorderRef.current.stop();
    }
  };

  const handleSaveToFiles = async () => {
    if (!recordedBlob) return;
    setSaving(true);
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const fileName = `awenet-fx-${presetId}-${stamp}.webm`;
      const clipFile = new File([recordedBlob], fileName, { type: "video/webm" });
      const dt = new DataTransfer();
      dt.items.add(clipFile);
      const created = await uploadFiles(dt.files, replicationTarget);
      notify(`Saved "${fileName}" across ${replicationTarget} AWENET storage servers.`);
      onSavedToFiles(created[0]?.id);
      onClose();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not upload video clip.");
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadClip = () => {
    if (!recordedUrl) return;
    const a = document.createElement("a");
    a.href = recordedUrl;
    a.download = `awenet-fx-${presetId}.webm`;
    a.click();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-3 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="AWENET Video FX Studio"
    >
      <div className="w-full max-w-5xl rounded-2xl border border-[#2B3C52] bg-[#111924] shadow-2xl overflow-hidden my-auto">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#223042] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Film className="h-4 w-4 text-[#DFC07A]" />
            <div>
              <div className="font-display text-sm font-semibold text-[#F3F7FC]">AWENET Video FX Studio</div>
              <div className="text-[11px] text-[#8FA2B7]">
                Apply real-time cinema color grading, blur &amp; mirror effects, record WebM clips, and shard directly to AWENET Files.
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg border border-[#223042] bg-[#0D141D] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setSourceMode("stage")}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                  sourceMode === "stage" ? "bg-[#182433] text-[#4EC49F]" : "text-[#8FA2B7]"
                }`}
              >
                <Sparkles className="mr-1 inline h-3 w-3" />
                Visual Stage
              </button>
              <button
                type="button"
                onClick={() => setSourceMode("camera")}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                  sourceMode === "camera" ? "bg-[#182433] text-[#DFC07A]" : "text-[#8FA2B7]"
                }`}
              >
                <Camera className="mr-1 inline h-3 w-3" />
                Camera
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Video FX Studio"
              className="rounded-lg border border-[#223042] p-1.5 text-[#9EB0C3] hover:text-[#ECF1F7]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="grid lg:grid-cols-[1fr_290px]">
          <div className="flex flex-col items-center justify-center bg-[#080C12] p-4 sm:p-6 space-y-4">
            <video ref={cameraVideoRef} muted playsInline className="pointer-events-none absolute h-px w-px opacity-0" />
            <div className="relative w-full max-w-2xl overflow-hidden rounded-xl border border-white/10 bg-black shadow-2xl">
              <canvas
                ref={canvasRef}
                width={960}
                height={540}
                className="aspect-video w-full block"
              />
              {recording && (
                <div className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-md bg-rose-600/90 px-2.5 py-1 font-mono text-[11px] font-semibold text-white">
                  <span>REC</span>
                  <span className="tabular-nums">00:{String(recordSec).padStart(2, "0")}</span>
                </div>
              )}
            </div>

            {cameraError && (
              <p className="text-[11px] text-[#DFC07A]">{cameraError}</p>
            )}

            <div className="flex flex-wrap items-center justify-center gap-2.5">
              {!recording ? (
                <button
                  type="button"
                  onClick={startRecording}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#DFC07A] px-4 py-2 text-xs font-semibold text-[#0B1017] hover:bg-[#ECD294] whitespace-nowrap"
                >
                  <Circle className="h-3.5 w-3.5 fill-rose-600 text-rose-600" />
                  Record FX Clip
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopRecording}
                  className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 whitespace-nowrap"
                >
                  <Square className="h-3.5 w-3.5 fill-white" />
                  Stop Recording
                </button>
              )}

              {recordedBlob && (
                <>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveToFiles()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#4EC49F] px-4 py-2 text-xs font-semibold text-[#081216] hover:opacity-90 disabled:opacity-60 whitespace-nowrap"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    {saving ? "Uploading…" : "Save Clip to AWENET Files"}
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadClip}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#2B3C52] bg-[#111924] px-3.5 py-2 text-xs font-medium text-[#ECF1F7] hover:border-[#DFC07A]/60 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5 text-[#DFC07A]" />
                    Download WebM
                  </button>
                </>
              )}
            </div>

            {recordedUrl && (
              <div className="w-full max-w-2xl rounded-xl border border-[#223042] bg-[#111924] p-3 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-[#4EC49F]">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Recorded FX Clip Ready ({(recordedBlob!.size / 1024).toFixed(0)} KB)
                </div>
                <video src={recordedUrl} controls playsInline className="max-h-40 w-full rounded-lg bg-black" />
              </div>
            )}
          </div>

          <aside className="border-t lg:border-t-0 lg:border-l border-[#223042] bg-[#0D141D] p-4 space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#F3F7FC]">Studio Effects</span>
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
                  <span className="font-mono tabular-nums text-[#ECF1F7]">{adj.brightness}%</span>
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
                  <span className="font-mono tabular-nums text-[#ECF1F7]">{adj.contrast}%</span>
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
                  <span className="font-mono tabular-nums text-[#ECF1F7]">{adj.saturate}%</span>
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
              <div>
                <div className="flex justify-between text-[#8FA2B7]">
                  <span>Soft Diffusion Blur</span>
                  <span className="font-mono tabular-nums text-[#ECF1F7]">{adj.blurPx}px</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={12}
                  step={1}
                  value={adj.blurPx}
                  onChange={e => setAdj(a => ({ ...a, blurPx: Number(e.target.value) }))}
                  className="w-full accent-[#4EC49F]"
                />
              </div>
            </div>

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
          </aside>
        </div>
      </div>
    </div>
  );
}
