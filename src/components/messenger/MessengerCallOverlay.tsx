import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Copy,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  PhoneOff,
  Radio,
  Video,
  VideoOff
} from "lucide-react";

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

interface MessengerCallOverlayProps {
  call: ActiveCallSession;
  myAlias: string;
  sendWsFrame: (payload: Record<string, unknown>) => boolean;
  onEnd: () => void;
  notify: (msg: string) => void;
}

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }
];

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
  const [turnConfigured, setTurnConfigured] = useState<boolean | null>(null);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);

  const cleanupMedia = useCallback(() => {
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

  useEffect(() => {
    let cancelled = false;
    let activePc: RTCPeerConnection | null = null;
    let onWsHandler: ((ev: Event) => void) | null = null;

    const init = async () => {
      let iceServers: RTCIceServer[] = DEFAULT_ICE_SERVERS;
      try {
        const res = await fetch("/api/webrtc/ice-servers");
        if (res.ok) {
          const data = (await res.json()) as { iceServers?: RTCIceServer[]; turnConfigured?: boolean };
          if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
            iceServers = data.iceServers;
          }
          if (!cancelled) setTurnConfigured(Boolean(data.turnConfigured));
        }
      } catch {
        if (!cancelled) setTurnConfigured(false);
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
        } else if (detail.event === "webrtc:end" || detail.event === "call:ended") {
          cleanupMedia();
          onEnd();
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
      } catch {
        if (!cancelled) {
          setMediaNotice("Microphone/camera permission unavailable — signaling room remains active.");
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
      if (onWsHandler) window.removeEventListener("awenet:ws", onWsHandler);
      if (activePc) activePc.close();
      cleanupMedia();
    };
  }, [call, myAlias, sendWsFrame, cleanupMedia, onEnd]);

  const toggleMic = () => {
    const next = !micOn;
    setMicOn(next);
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

  const handleHangup = () => {
    sendWsFrame({ type: "webrtc:end", callId: call.id, channelId: call.channelId });
    cleanupMedia();
    onEnd();
  };

  const mm = String(Math.floor(elapsedSec / 60)).padStart(2, "0");
  const ss = String(elapsedSec % 60).padStart(2, "0");

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="w-full max-w-2xl rounded-2xl border border-[#2A3A4F] bg-[#111924] p-5 shadow-2xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#223042] pb-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
              <Radio className="h-4 w-4 text-[#4EC49F]" />
              <span className="truncate">{call.channelName}</span>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-[#8FA2B7]">
              <span className="capitalize">{call.callType} call</span>
              <span>·</span>
              <span className="font-mono">{mm}:{ss}</span>
              <span>·</span>
              <span className="capitalize text-[#4EC49F]">{connState}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(call.joinUrl);
              notify("Call join link copied.");
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#2A3A4F] bg-[#0D141D] px-3 py-1.5 text-[11px] font-medium text-[#DFC07A]"
          >
            <Copy className="h-3.5 w-3.5" />
            Copy Link
          </button>
        </div>

        <div className="relative grid gap-3 sm:grid-cols-2">
          <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-xl border border-[#223042] bg-[#0D141D]">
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
              </div>
            )}
          </div>

          <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-xl border border-[#223042] bg-[#0D141D]">
            <video
              ref={localVideoRef}
              autoPlay
              muted
              playsInline
              className={`h-full w-full object-cover ${camOn || screenOn ? "block" : "hidden"}`}
            />
            {!(camOn || screenOn) && (
              <div className="text-center px-4">
                <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-[#182433] text-sm font-bold text-[#4EC49F]">
                  {myAlias.slice(0, 1).toUpperCase() || "Y"}
                </div>
                <p className="text-xs font-medium text-[#ECF1F7]">You ({micOn ? "Mic On" : "Muted"})</p>
              </div>
            )}
          </div>
        </div>

        {mediaNotice && (
          <p className="rounded-lg border border-[#DFC07A]/35 bg-[#0D141D] px-3 py-2 text-[11px] text-[#DFC07A]">
            {mediaNotice}
          </p>
        )}

        <p className="text-[11px] text-[#7E92A8]">
          {turnConfigured
            ? "WebRTC signaling runs over authenticated /ws with TURN relay configured via server environment."
            : "WebRTC signaling runs over authenticated /ws using public STUN. Set TURN_URL, TURN_USERNAME, and TURN_CREDENTIAL on the server for strict NAT traversal."}
        </p>

        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={toggleMic}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium ${
              micOn ? "border border-[#2A3A4F] bg-[#182433] text-[#ECF1F7]" : "bg-[#DFC07A] text-[#0D141D]"
            }`}
          >
            {micOn ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
            {micOn ? "Mute" : "Unmute"}
          </button>
          <button
            type="button"
            onClick={toggleCam}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium ${
              camOn ? "border border-[#2A3A4F] bg-[#182433] text-[#ECF1F7]" : "bg-[#182433] text-[#8FA2B7]"
            }`}
          >
            {camOn ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
            {camOn ? "Camera Off" : "Camera On"}
          </button>
          <button
            type="button"
            onClick={() => void toggleScreenShare()}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium ${
              screenOn ? "bg-[#4EC49F] text-[#0D141D]" : "border border-[#2A3A4F] bg-[#182433] text-[#ECF1F7]"
            }`}
          >
            {screenOn ? <MonitorOff className="h-4 w-4" /> : <Monitor className="h-4 w-4" />}
            {screenOn ? "Stop Share" : "Share Screen"}
          </button>
          <button
            type="button"
            onClick={handleHangup}
            className="inline-flex items-center gap-1.5 rounded-full bg-rose-600 px-5 py-2 text-xs font-semibold text-white hover:bg-rose-500"
          >
            <PhoneOff className="h-4 w-4" />
            End Call
          </button>
        </div>
      </div>
    </div>
  );
}
