import type { MeshEnvelope } from "../types/awenet";

const CHANNEL_NAME = "awenet-mesh-v1";

export type EnvelopeHandler = (envelope: MeshEnvelope, transport: "broadcast" | "webrtc") => void;

export interface WebRtcSessionState {
  status: "idle" | "creating-offer" | "waiting-answer" | "creating-answer" | "connected" | "failed" | "closed";
  localSdp: string;
  remoteNodeId: string;
  error: string;
}

export class ZeroServerMesh {
  private bc: BroadcastChannel | null = null;
  private onEnvelope: EnvelopeHandler;
  private onRtcState?: (state: WebRtcSessionState) => void;
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private nodeId: string;

  constructor(nodeId: string, onEnvelope: EnvelopeHandler, onRtcState?: (state: WebRtcSessionState) => void) {
    this.nodeId = nodeId;
    this.onEnvelope = onEnvelope;
    this.onRtcState = onRtcState;

    if (typeof BroadcastChannel !== "undefined") {
      this.bc = new BroadcastChannel(CHANNEL_NAME);
      this.bc.onmessage = (event: MessageEvent<MeshEnvelope>) => {
        const msg = event.data;
        if (!msg || msg.senderNodeId === this.nodeId) return;
        this.onEnvelope(msg, "broadcast");
      };
    }
  }

  public updateNodeId(id: string) {
    this.nodeId = id;
  }

  public broadcast(kind: MeshEnvelope["kind"], payload: unknown) {
    const env: MeshEnvelope = {
      kind,
      senderNodeId: this.nodeId,
      sentAt: Date.now(),
      payload
    };
    try {
      this.bc?.postMessage(env);
    } catch {
      // ignore if channel closed
    }
    if (this.dc && this.dc.readyState === "open") {
      try {
        this.dc.send(JSON.stringify(env));
      } catch {
        // ignore send errors on closing channel
      }
    }
  }

  private emitRtc(partial: Partial<WebRtcSessionState> & { status: WebRtcSessionState["status"] }) {
    this.onRtcState?.({
      localSdp: "",
      remoteNodeId: "",
      error: "",
      ...partial
    });
  }

  private attachDataChannel(channel: RTCDataChannel) {
    this.dc = channel;
    channel.onopen = () => {
      this.emitRtc({ status: "connected", remoteNodeId: "webrtc-peer" });
    };
    channel.onclose = () => {
      this.emitRtc({ status: "closed" });
    };
    channel.onerror = () => {
      this.emitRtc({ status: "failed", error: "Direct WebRTC data channel closed or blocked by network NAT." });
    };
    channel.onmessage = (ev: MessageEvent<string>) => {
      try {
        const parsed = JSON.parse(ev.data) as MeshEnvelope;
        if (!parsed || parsed.senderNodeId === this.nodeId) return;
        this.emitRtc({ status: "connected", remoteNodeId: parsed.senderNodeId });
        this.onEnvelope(parsed, "webrtc");
      } catch {
        // ignore malformed packets
      }
    };
  }

  private async fetchIceServers(): Promise<RTCIceServer[]> {
    try {
      const res = await fetch("/api/webrtc/ice-servers");
      if (!res.ok) return [];
      const data = (await res.json()) as { iceServers?: RTCIceServer[] };
      return Array.isArray(data.iceServers) ? data.iceServers : [];
    } catch {
      return [];
    }
  }

  private createPeerConnection(iceServers: RTCIceServer[]): RTCPeerConnection {
    this.closeRtc();
    const pc = new RTCPeerConnection({ iceServers });
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed" || pc.connectionState === "disconnected") {
        this.emitRtc({ status: "failed", error: `Peer connection state: ${pc.connectionState}` });
      }
    };
    this.pc = pc;
    return pc;
  }

  private waitForIceGathering(pc: RTCPeerConnection): Promise<void> {
    if (pc.iceGatheringState === "complete") return Promise.resolve();
    return new Promise(resolve => {
      const timer = setTimeout(resolve, 2500);
      pc.addEventListener("icegatheringstatechange", () => {
        if (pc.iceGatheringState === "complete") {
          clearTimeout(timer);
          resolve();
        }
      });
    });
  }

  public async createOffer(): Promise<string> {
    this.emitRtc({ status: "creating-offer" });
    const iceServers = await this.fetchIceServers();
    const pc = this.createPeerConnection(iceServers);
    const dc = pc.createDataChannel("awenet-direct", { ordered: true });
    this.attachDataChannel(dc);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await this.waitForIceGathering(pc);
    const encoded = btoa(JSON.stringify(pc.localDescription));
    this.emitRtc({ status: "waiting-answer", localSdp: encoded });
    return encoded;
  }

  public async acceptOfferAndCreateAnswer(encodedOffer: string): Promise<string> {
    this.emitRtc({ status: "creating-answer" });
    const iceServers = await this.fetchIceServers();
    const pc = this.createPeerConnection(iceServers);
    pc.ondatachannel = ev => this.attachDataChannel(ev.channel);
    const offer = JSON.parse(atob(encodedOffer.trim())) as RTCSessionDescriptionInit;
    await pc.setRemoteDescription(offer);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await this.waitForIceGathering(pc);
    const encoded = btoa(JSON.stringify(pc.localDescription));
    this.emitRtc({ status: "waiting-answer", localSdp: encoded });
    return encoded;
  }

  public async acceptAnswer(encodedAnswer: string): Promise<void> {
    if (!this.pc) throw new Error("Create an offer first before pasting an answer.");
    const answer = JSON.parse(atob(encodedAnswer.trim())) as RTCSessionDescriptionInit;
    await this.pc.setRemoteDescription(answer);
  }

  public closeRtc() {
    try {
      this.dc?.close();
    } catch {
      // ignore
    }
    try {
      this.pc?.close();
    } catch {
      // ignore
    }
    this.dc = null;
    this.pc = null;
  }

  public destroy() {
    this.closeRtc();
    try {
      this.bc?.close();
    } catch {
      // ignore
    }
    this.bc = null;
  }
}
