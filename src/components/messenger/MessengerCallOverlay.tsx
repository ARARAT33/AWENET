import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Copy,
  FlipHorizontal2,
  LayoutGrid,
  Maximize2,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  PhoneOff,
  Radio,
  Sparkles,
  Video,
  VideoOff
} from "lucide-react";
import {
  CALL_REACTIONS,
  VIDEO_FX_PRESETS,
  buildVideoFilterCss,
  computeAudioEnergyNormalized,
  getVideoFxPreset,
  sanitizeCallReaction,
  type VideoFxPresetId
} from "../../core/visualEffects";

export interface ActiveCallSession {
  id: string;
  channelId: string;
  channelName: string;
  joinCode: string;
  joinUrl: string;
  callType: "audio" | "video" | "room" | "screen";
  isCaller: boolean;
  remoteAweId?: string;
  remoteAlias?: string;
  incomingOffer?: RTCSessionDescriptionInit;
}

interface FloatingReaction {
  id: string;
  emoji: string;
  sender: string;
  leftPct: number;
}

interface MessengerCallOverlayProps {
  call: ActiveCallSession;
  myAlias: string;
  sendWsFrame: (payload: Record<string, unknown>) => boolean;
  onEnd: () => void;
  notify: (msg: string) => void;
}

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [];

export function MessengerCallOverlay({
  call,
  myAlias,
  sendWsFrame,
  onEnd,
  notify
}: MessengerCallOverlayProps) {
  const [connState, setConnState] = useState<string>("initializing");
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(call.callType === "video");
  const [screenOn, setScreenOn] = useState(false);
  const [hasRemoteVideo, setHasRemoteVideo] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [mediaNotice, setMediaNotice] = useState("");
  const [iceMode, setIceMode] = useState<"turn_relay" | "stun_assisted" | "local_lan_only" | null>(null);

  // Interactive Video FX, Layout, Voice Activity & Reactions
  const [fxOpen, setFxOpen] = useState(false);
  const [fxPreset, setFxPreset] = useState<VideoFxPresetId>("original");
  const [fxMirror, setFxMirror] = useState(false);
  const [fxSoftBlur, setFxSoftBlur] = useState(false);
  const [fxVignette, setFxVignette] = useState(true);
  const [layoutMode, setLayoutMode] = useState<"grid" | "spotlight">("grid");
  const [voiceEnergy, setVoiceEnergy] = useState(0);
  const [reactions, setReactions] = useState<FloatingReaction[]>([]);
  const [remotePresetLabel, setRemotePresetLabel] = useState("");

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const fxStreamRef = useRef<MediaStream | null>(null);
  const fxCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fxSourceVideoRef = useRef<HTMLVideoElement | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const onEndRef = useRef(onEnd);
  onEndRef.current = onEnd;

  const spawnReaction = useCallback((emoji: string, sender: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const leftPct = 14 + Math.floor(Math.random() * 72);
    setReactions(prev => [...prev.slice(-10), { id, emoji, sender, leftPct }]);
    window.setTimeout(() => {
      setReactions(prev => prev.filter(r => r.id !== id));
    }, 2300);
  }, []);

  const cleanupMedia = useCallback(() => {
    fxStreamRef.current?.getTracks().forEach(t => t.stop());
    fxStreamRef.current = null;
    screenStreamRef.current?.getTracks().forEach(t => t.stop());
    screenStreamRef.current = null;
    localStreamRef.current?.getTracks().forEach(t => t.stop());
    localStreamRef.current = null;
    pcRef.current?.close();
    pcRef.current = null;
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setElapsedSec(s => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Outgoing WebRTC FX canvas pipeline whenever user activates camera FX
  const activePreset = useMemo(() => getVideoFxPreset(fxPreset), [fxPreset]);
  const filterCss = useMemo(
    () =>
      buildVideoFilterCss(fxPreset, {
        blurPx: fxSoftBlur ? 4 : 0,
        mirror: fxMirror,
        vignette: fxVignette
      }),
    [fxPreset, fxSoftBlur, fxMirror, fxVignette]
  );

  useEffect(() => {
    const pc = pcRef.current;
    const rawStream = localStreamRef.current;
    const rawTrack = rawStream?.getVideoTracks()[0];
    const fxNeeded = fxPreset !== "original" || fxMirror || fxSoftBlur;

    if (!pc || !rawStream || !rawTrack || screenOn || !camOn || !fxNeeded) {
      if (fxStreamRef.current) {
        fxStreamRef.current.getTracks().forEach(t => t.stop());
        fxStreamRef.current = null;
        if (pc && rawTrack && !screenOn) {
          const sender = pc.getSenders().find(s => s.track?.kind === "video");
          if (sender) void sender.replaceTrack(rawTrack).catch(() => {});
        }
      }
      return;
    }

    const srcVideo = fxSourceVideoRef.current;
    const canvas = fxCanvasRef.current;
    if (!srcVideo || !canvas) return;

    srcVideo.srcObject = rawStream;
    void srcVideo.play().catch(() => {});

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    const draw = () => {
      if (srcVideo.readyState >= 2) {
        const w = canvas.width;
        const h = canvas.height;
        ctx.save();
        ctx.clearRect(0, 0, w, h);
        if (filterCss !== "none") ctx.filter = filterCss;
        if (fxMirror) {
          ctx.translate(w, 0);
          ctx.scale(-1, 1);
        }
        ctx.drawImage(srcVideo, 0, 0, w, h);
        ctx.restore();
        if (activePreset.tintHex !== "transparent") {
          ctx.fillStyle = activePreset.tintHex;
          ctx.fillRect(0, 0, w, h);
        }
        if (fxVignette && activePreset.vignetteAlpha > 0) {
          const vig = ctx.createRadialGradient(w / 2, h / 2, h * 0.25, w / 2, h / 2, w * 0.65);
          vig.addColorStop(0, "rgba(0,0,0,0)");
          vig.addColorStop(1, `rgba(0,0,0,${activePreset.vignetteAlpha})`);
          ctx.fillStyle = vig;
          ctx.fillRect(0, 0, w, h);
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);

    const processedStream = canvas.captureStream(24);
    fxStreamRef.current = processedStream;
    const fxTrack = processedStream.getVideoTracks()[0];
    if (fxTrack) {
      const sender = pc.getSenders().find(s => s.track?.kind === "video");
      if (sender) void sender.replaceTrack(fxTrack).catch(() => {});
    }

    return () => {
      cancelAnimationFrame(raf);
      processedStream.getTracks().forEach(t => t.stop());
    };
  }, [fxPreset, fxMirror, fxSoftBlur, fxVignette, filterCss, activePreset, camOn, screenOn, connState]);

  useEffect(() => {
    let cancelled = false;
    let activePc: RTCPeerConnection | null = null;
    let onWsHandler: ((ev: Event) => void) | null = null;
    let audioCtx: AudioContext | null = null;
    let voiceTimer = 0;

    const init = async () => {
      let iceServers: RTCIceServer[] = DEFAULT_ICE_SERVERS;
      try {
        const res = await fetch("/api/webrtc/ice-servers");
        if (res.ok) {
          const data = (await res.json()) as {
            iceServers?: RTCIceServer[];
            mode?: "turn_relay" | "stun_assisted" | "local_lan_only";
            turnConfigured?: boolean;
            stunConfigured?: boolean;
          };
          if (Array.isArray(data.iceServers)) {
            iceServers = data.iceServers;
          }
          if (!cancelled) {
            setIceMode(
              data.mode ??
                (data.turnConfigured ? "turn_relay" : data.stunConfigured ? "stun_assisted" : "local_lan_only")
            );
          }
        }
      } catch {
        if (!cancelled) setIceMode("local_lan_only");
      }
      if (cancelled) return;

      const pc = new RTCPeerConnection({ iceServers });
      activePc = pc;
      pcRef.current = pc;

      pc.onicecandidate = ev => {
        if (ev.candidate) {
          sendWsFrame({
            type: "webrtc:ice",
            callId: call.id,
            channelId: call.channelId,
            targetAweId: call.remoteAweId,
            candidate: ev.candidate.toJSON()
          });
        }
      };

      pc.onconnectionstatechange = () => {
        if (!cancelled) setConnState(pc.connectionState || "connecting");
      };

      pc.ontrack = ev => {
        const [stream] = ev.streams;
        if (remoteVideoRef.current && stream) {
          remoteVideoRef.current.srcObject = stream;
          setHasRemoteVideo(stream.getVideoTracks().length > 0);
        }
      };

      onWsHandler = (ev: Event) => {
        const detail = (ev as CustomEvent<{ event: string; data: Record<string, unknown> }>).detail;
        if (!detail || !detail.data) return;
        if (detail.data.callId && detail.data.callId !== call.id) return;

        if (detail.event === "webrtc:answer" && detail.data.sdp && pc.signalingState === "have-local-offer") {
          void pc.setRemoteDescription(new RTCSessionDescription(detail.data.sdp as RTCSessionDescriptionInit)).catch(() => {});
        } else if (detail.event === "webrtc:offer" && detail.data.sdp && !call.isCaller) {
          void (async () => {
            await pc.setRemoteDescription(new RTCSessionDescription(detail.data.sdp as RTCSessionDescriptionInit));
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            sendWsFrame({
              type: "webrtc:answer",
              callId: call.id,
              channelId: call.channelId,
              targetAweId: typeof detail.data.fromAweId === "string" ? detail.data.fromAweId : undefined,
              alias: myAlias,
              sdp: answer
            });
          })().catch(() => {});
        } else if (detail.event === "webrtc:ice" && detail.data.candidate) {
          void pc.addIceCandidate(new RTCIceCandidate(detail.data.candidate as RTCIceCandidateInit)).catch(() => {});
        } else if (detail.event === "webrtc:media-state") {
          const rx = sanitizeCallReaction(detail.data.reaction);
          if (rx) {
            const who = typeof detail.data.alias === "string" && detail.data.alias ? detail.data.alias : "Peer";
            spawnReaction(rx, who);
          }
          if (typeof detail.data.effectPreset === "string") {
            setRemotePresetLabel(detail.data.effectPreset);
          }
        } else if (detail.event === "webrtc:end" || detail.event === "call:ended") {
          cleanupMedia();
          onEndRef.current();
        }
      };
      window.addEventListener("awenet:ws", onWsHandler);

      try {
        const wantVideo = call.callType === "video";
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: wantVideo });
        if (cancelled) {
          stream.getTracks().forEach(t => t.stop());
          return;
        }
        localStreamRef.current = stream;
        stream.getTracks().forEach(track => pc.addTrack(track, stream));
        if (localVideoRef.current && wantVideo) {
          localVideoRef.current.srcObject = stream;
        }

        // Real microphone energy ring via Web Audio AnalyserNode
        if (stream.getAudioTracks().length > 0) {
          try {
            const AC =
              window.AudioContext ||
              (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
            audioCtx = new AC();
            const src = audioCtx.createMediaStreamSource(stream);
            const analyser = audioCtx.createAnalyser();
            analyser.fftSize = 64;
            src.connect(analyser);
            const bins = new Uint8Array(analyser.frequencyBinCount);
            voiceTimer = window.setInterval(() => {
              analyser.getByteFrequencyData(bins);
              setVoiceEnergy(computeAudioEnergyNormalized(bins));
            }, 140);
          } catch {
            // AudioContext unavailable — keep static mic ring
          }
        }
      } catch {
        if (!cancelled) {
          setCamOn(false);
          setMediaNotice("Microphone/camera permission unavailable — interactive call room & reactions remain active.");
        }
      }

      if (cancelled) return;

      if (call.isCaller) {
        sendWsFrame({
          type: "webrtc:invite",
          callId: call.id,
          channelId: call.channelId,
          callType: call.callType,
          alias: myAlias
        });
        try {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          sendWsFrame({
            type: "webrtc:offer",
            callId: call.id,
            channelId: call.channelId,
            callType: call.callType,
            alias: myAlias,
            sdp: offer
          });
          if (!cancelled) setConnState("ringing");
        } catch {
          if (!cancelled) setConnState("signaling");
        }
      } else if (call.incomingOffer) {
        try {
          await pc.setRemoteDescription(new RTCSessionDescription(call.incomingOffer));
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          sendWsFrame({
            type: "webrtc:answer",
            callId: call.id,
            channelId: call.channelId,
            targetAweId: call.remoteAweId,
            alias: myAlias,
            sdp: answer
          });
          if (!cancelled) setConnState("connecting");
        } catch {
          if (!cancelled) setConnState("failed");
        }
      } else {
        setConnState("waiting");
      }
    };

    void init();

    return () => {
      cancelled = true;
      if (voiceTimer) window.clearInterval(voiceTimer);
      if (audioCtx) void audioCtx.close().catch(() => {});
      if (onWsHandler) window.removeEventListener("awenet:ws", onWsHandler);
      if (activePc) activePc.close();
      cleanupMedia();
    };
  }, [call, myAlias, sendWsFrame, cleanupMedia, spawnReaction]);

  const toggleMic = () => {
    const next = !micOn;
    setMicOn(next);
    if (!next) setVoiceEnergy(0);
    localStreamRef.current?.getAudioTracks().forEach(t => {
      t.enabled = next;
    });
    sendWsFrame({ type: "webrtc:media-state", callId: call.id, channelId: call.channelId, audioEnabled: next });
  };

  const toggleCam = () => {
    const next = !camOn;
    setCamOn(next);
    localStreamRef.current?.getVideoTracks().forEach(t => {
      t.enabled = next;
    });
    sendWsFrame({ type: "webrtc:media-state", callId: call.id, channelId: call.channelId, videoEnabled: next });
  };

  const toggleScreenShare = async () => {
    const pc = pcRef.current;
    if (!pc) return;
    if (screenOn) {
      screenStreamRef.current?.getTracks().forEach(t => t.stop());
      screenStreamRef.current = null;
      setScreenOn(false);
      sendWsFrame({ type: "webrtc:media-state", callId: call.id, channelId: call.channelId, screenSharing: false });
      return;
    }
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({ video: true });
      screenStreamRef.current = display;
      const track = display.getVideoTracks()[0];
      if (track) {
        const sender = pc.getSenders().find(s => s.track?.kind === "video");
        if (sender) {
          await sender.replaceTrack(track);
        } else {
          pc.addTrack(track, display);
        }
        if (localVideoRef.current) localVideoRef.current.srcObject = display;
        track.onended = () => {
          setScreenOn(false);
          sendWsFrame({ type: "webrtc:media-state", callId: call.id, channelId: call.channelId, screenSharing: false });
        };
      }
      setScreenOn(true);
      sendWsFrame({ type: "webrtc:media-state", callId: call.id, channelId: call.channelId, screenSharing: true });
    } catch {
      notify("Screen sharing cancelled or unavailable.");
    }
  };

  const handleSelectPreset = (id: VideoFxPresetId) => {
    setFxPreset(id);
    const label = getVideoFxPreset(id).label;
    sendWsFrame({
      type: "webrtc:media-state",
      callId: call.id,
      channelId: call.channelId,
      alias: myAlias,
      effectPreset: id === "original" ? "" : label
    });
  };

  const handleSendReaction = (emoji: string) => {
    spawnReaction(emoji, myAlias || "You");
    sendWsFrame({
      type: "webrtc:media-state",
      callId: call.id,
      channelId: call.channelId,
      alias: myAlias,
      reaction: emoji
    });
  };

  const handleHangup = () => {
    sendWsFrame({ type: "webrtc:end", callId: call.id, channelId: call.channelId });
    cleanupMedia();
    onEnd();
  };

  const mm = String(Math.floor(elapsedSec / 60)).padStart(2, "0");
  const ss = String(elapsedSec % 60).padStart(2, "0");

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto">
      {/* Offscreen compositing elements for outgoing WebRTC track FX */}
      <video ref={fxSourceVideoRef} muted playsInline className="pointer-events-none absolute h-px w-px opacity-0" />
      <canvas ref={fxCanvasRef} width={640} height={360} className="pointer-events-none absolute h-px w-px opacity-0" />

      <div className="w-full max-w-3xl rounded-2xl border border-[#2A3A4F] bg-[#111924] p-4 sm:p-5 shadow-2xl space-y-4 my-auto">
        {/* Call Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#223042] pb-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
              <Radio className="h-4 w-4 text-[#4EC49F]" />
              <span className="truncate">{call.channelName}</span>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-[#8FA2B7]">
              <span className="capitalize">{call.callType} call</span>
              <span>·</span>
              <span className="font-mono tabular-nums">{mm}:{ss}</span>
              <span>·</span>
              <span className="capitalize text-[#4EC49F]">{connState}</span>
              {fxPreset !== "original" && (
                <>
                  <span>·</span>
                  <span className="text-[#DFC07A]">FX: {activePreset.label}</span>
                </>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setLayoutMode(m => (m === "grid" ? "spotlight" : "grid"))}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#2A3A4F] bg-[#0D141D] px-2.5 py-1.5 text-[11px] font-medium text-[#ECF1F7] hover:border-[#4EC49F]/50 whitespace-nowrap"
            >
              {layoutMode === "grid" ? <Maximize2 className="h-3.5 w-3.5 text-[#4EC49F]" /> : <LayoutGrid className="h-3.5 w-3.5 text-[#DFC07A]" />}
              {layoutMode === "grid" ? "Spotlight" : "Grid View"}
            </button>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(call.joinUrl);
                notify("Call join link copied.");
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#2A3A4F] bg-[#0D141D] px-2.5 py-1.5 text-[11px] font-medium text-[#DFC07A] whitespace-nowrap"
            >
              <Copy className="h-3.5 w-3.5" />
              Copy Link
            </button>
          </div>
        </div>

        {/* Video Stage + Floating Reactions */}
        <div
          className={`relative ${
            layoutMode === "spotlight" ? "block" : "grid gap-3 sm:grid-cols-2"
          }`}
        >
          {/* Floating Live Reactions Overlay */}
          <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
            {reactions.map(rx => (
              <div
                key={rx.id}
                style={{ left: `${rx.leftPct}%` }}
                className="aw-reaction-float absolute bottom-4 flex flex-col items-center gap-0.5"
              >
                <span className="text-2xl drop-shadow">{rx.emoji}</span>
                <span className="rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white">
                  {rx.sender}
                </span>
              </div>
            ))}
          </div>

          {/* Remote Tile */}
          <div
            className={`relative flex aspect-video items-center justify-center overflow-hidden rounded-xl border border-[#223042] bg-[#0D141D] ${
              layoutMode === "spotlight" ? "w-full min-h-[260px]" : ""
            }`}
          >
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              className={`h-full w-full object-cover ${hasRemoteVideo ? "block" : "hidden"}`}
            />
            {!hasRemoteVideo && (
              <div className="text-center px-4">
                <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-[#182433] text-sm font-bold text-[#DFC07A]">
                  {(call.remoteAlias || call.channelName).slice(0, 1).toUpperCase()}
                </div>
                <p className="text-xs font-medium text-[#ECF1F7]">
                  {connState === "connected" ? "Audio connected" : "Waiting for peer to join…"}
                </p>
                <p className="mt-0.5 font-mono text-[10px] text-[#7E92A8]">{call.joinCode}</p>
                {remotePresetLabel && (
                  <p className="mt-1 text-[10px] text-[#4EC49F]">Remote FX: {remotePresetLabel}</p>
                )}
              </div>
            )}
          </div>

          {/* Local Tile (Side-by-side or Floating PiP in Spotlight) */}
          <div
            style={
              micOn && voiceEnergy > 0.08
                ? { boxShadow: `0 0 0 2px rgba(78, 196, 159, ${0.35 + voiceEnergy * 0.55})` }
                : undefined
            }
            className={`relative flex aspect-video items-center justify-center overflow-hidden rounded-xl border border-[#223042] bg-[#0D141D] transition-shadow duration-150 ${
              layoutMode === "spotlight" ? "sm:absolute sm:bottom-3 sm:right-3 sm:z-10 sm:w-44 mt-3 sm:mt-0 shadow-xl" : ""
            }`}
          >
            <video
              ref={localVideoRef}
              autoPlay
              muted
              playsInline
              style={{
                filter: screenOn ? undefined : filterCss,
                transform: !screenOn && fxMirror ? "scaleX(-1)" : undefined
              }}
              className={`h-full w-full object-cover ${camOn || screenOn ? "block" : "hidden"}`}
            />
            {(camOn || screenOn) && !screenOn && activePreset.tintHex !== "transparent" && (
              <div
                className="pointer-events-none absolute inset-0"
                style={{ backgroundColor: activePreset.tintHex }}
              />
            )}
            {(camOn || screenOn) && !screenOn && fxVignette && activePreset.vignetteAlpha > 0 && (
              <div
                className="pointer-events-none absolute inset-0"
                style={{
                  background: `radial-gradient(circle, transparent 48%, rgba(0,0,0,${activePreset.vignetteAlpha}) 100%)`
                }}
              />
            )}
            {!(camOn || screenOn) && (
              <div className="text-center px-4">
                <div
                  style={{
                    transform: micOn ? `scale(${1 + voiceEnergy * 0.16})` : undefined
                  }}
                  className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full border border-[#4EC49F]/40 bg-[#182433] text-sm font-bold text-[#4EC49F] transition-transform duration-100"
                >
                  {myAlias.slice(0, 1).toUpperCase() || "Y"}
                </div>
                <p className="text-xs font-medium text-[#ECF1F7]">You ({micOn ? "Mic On" : "Muted"})</p>
              </div>
            )}
          </div>
        </div>

        {/* Toggleable Live Video Effects Drawer */}
        {fxOpen && (
          <div className="rounded-xl border border-[#223042] bg-[#0D141D] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F3F7FC]">
                <Sparkles className="h-3.5 w-3.5 text-[#DFC07A]" />
                Live Call Video Effects
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setFxMirror(v => !v)}
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium ${
                    fxMirror
                      ? "border-[#4EC49F]/60 bg-[#4EC49F]/15 text-[#4EC49F]"
                      : "border-[#223042] bg-[#111924] text-[#9EB0C3]"
                  }`}
                >
                  <FlipHorizontal2 className="h-3 w-3" />
                  Mirror
                </button>
                <button
                  type="button"
                  onClick={() => setFxSoftBlur(v => !v)}
                  className={`rounded-md border px-2 py-1 text-[11px] font-medium ${
                    fxSoftBlur
                      ? "border-[#4EC49F]/60 bg-[#4EC49F]/15 text-[#4EC49F]"
                      : "border-[#223042] bg-[#111924] text-[#9EB0C3]"
                  }`}
                >
                  Soft Focus Blur
                </button>
                <button
                  type="button"
                  onClick={() => setFxVignette(v => !v)}
                  className={`rounded-md border px-2 py-1 text-[11px] font-medium ${
                    fxVignette
                      ? "border-[#DFC07A]/60 bg-[#DFC07A]/15 text-[#DFC07A]"
                      : "border-[#223042] bg-[#111924] text-[#9EB0C3]"
                  }`}
                >
                  Cinema Vignette
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-1.5">
              {VIDEO_FX_PRESETS.map(p => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleSelectPreset(p.id)}
                  className={`flex items-center gap-1.5 rounded-lg border px-2 py-1.5 text-left text-[11px] font-medium transition-colors ${
                    fxPreset === p.id
                      ? "border-[#DFC07A] bg-[#182433] text-[#F3F7FC]"
                      : "border-[#223042] bg-[#111924] text-[#9EB0C3] hover:border-[#32455D]"
                  }`}
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: p.accentSwatch }}
                  />
                  <span className="truncate">{p.label}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {mediaNotice && (
          <p className="rounded-lg border border-[#DFC07A]/35 bg-[#0D141D] px-3 py-2 text-[11px] text-[#DFC07A]">
            {mediaNotice}
          </p>
        )}

        {/* Quick Floating Call Reactions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1E2C3D] pt-2.5">
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-[#8FA2B7] mr-1">Reactions:</span>
            {CALL_REACTIONS.map(emoji => (
              <button
                key={emoji}
                type="button"
                onClick={() => handleSendReaction(emoji)}
                aria-label={`Send reaction ${emoji}`}
                className="rounded-lg border border-[#223042] bg-[#0D141D] px-2.5 py-1 text-sm hover:border-[#DFC07A]/60 hover:bg-[#16202E] transition-colors"
              >
                {emoji}
              </button>
            ))}
          </div>
          <p className="text-[10.5px] text-[#7E92A8]">
            {iceMode === "turn_relay"
              ? "Authenticated /ws + TURN relay"
              : iceMode === "stun_assisted"
              ? "Authenticated /ws + operator STUN"
              : "Authenticated /ws (zero external STUN)"}
          </p>
        </div>

        {/* Main Call Controls */}
        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          <button
            type="button"
            onClick={toggleMic}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium whitespace-nowrap ${
              micOn ? "border border-[#2A3A4F] bg-[#182433] text-[#ECF1F7]" : "bg-[#DFC07A] text-[#0D141D]"
            }`}
          >
            {micOn ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
            {micOn ? "Mute" : "Unmute"}
          </button>
          <button
            type="button"
            onClick={toggleCam}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium whitespace-nowrap ${
              camOn ? "border border-[#2A3A4F] bg-[#182433] text-[#ECF1F7]" : "bg-[#182433] text-[#8FA2B7]"
            }`}
          >
            {camOn ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
            {camOn ? "Camera Off" : "Camera On"}
          </button>
          <button
            type="button"
            onClick={() => setFxOpen(v => !v)}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium whitespace-nowrap ${
              fxOpen || fxPreset !== "original"
                ? "border border-[#DFC07A]/60 bg-[#182433] text-[#DFC07A]"
                : "border border-[#2A3A4F] bg-[#182433] text-[#ECF1F7]"
            }`}
          >
            <Sparkles className="h-4 w-4" />
            Video FX
          </button>
          <button
            type="button"
            onClick={() => void toggleScreenShare()}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium whitespace-nowrap ${
              screenOn ? "bg-[#4EC49F] text-[#0D141D]" : "border border-[#2A3A4F] bg-[#182433] text-[#ECF1F7]"
            }`}
          >
            {screenOn ? <MonitorOff className="h-4 w-4" /> : <Monitor className="h-4 w-4" />}
            {screenOn ? "Stop Share" : "Share Screen"}
          </button>
          <button
            type="button"
            onClick={handleHangup}
            className="inline-flex items-center gap-1.5 rounded-full bg-rose-600 px-5 py-2 text-xs font-semibold text-white hover:bg-rose-500 whitespace-nowrap"
          >
            <PhoneOff className="h-4 w-4" />
            End Call
          </button>
        </div>
      </div>
    </div>
  );
}
