import type { Server as HttpServer } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import type { AwenetDatabase } from "./db.ts";
import { sha256Hex } from "./crypto.ts";

interface AuthenticatedSocket extends WebSocket {
  aweId?: string;
  isAlive?: boolean;
}

export interface RealtimeHub {
  broadcast(event: string, data: unknown): void;
  sendToUser(aweId: string, event: string, data: unknown): void;
  onlineUserIds(): string[];
  connectionCount(): number;
  close(): void;
}

export function createRealtimeHub(httpServer: HttpServer, store: AwenetDatabase): RealtimeHub {
  const wss = new WebSocketServer({ server: httpServer, path: "/ws" });
  const clients = new Set<AuthenticatedSocket>();

  const validateToken = (token: string | null): string | null => {
    if (!token || token.length < 16) return null;
    const tokenHash = sha256Hex(token);
    const row = store.db
      .prepare(
        `SELECT s.awe_id, s.expires_at, s.revoked_at, i.status
         FROM sessions s
         JOIN identities i ON i.awe_id = s.awe_id
         WHERE s.token_hash = ?`
      )
      .get(tokenHash) as
      | { awe_id: string; expires_at: number; revoked_at: number | null; status: string }
      | undefined;
    if (!row || row.revoked_at || row.expires_at < Date.now() || row.status !== "active") {
      return null;
    }
    return row.awe_id;
  };

  const broadcastPresence = () => {
    const ids = onlineUserIds();
    const payload = JSON.stringify({ event: "presence:update", data: { onlineUsers: ids, count: ids.length } });
    for (const ws of clients) {
      if (ws.readyState === WebSocket.OPEN && ws.aweId) {
        ws.send(payload);
      }
    }
  };

  const onlineUserIds = (): string[] => {
    const set = new Set<string>();
    for (const ws of clients) {
      if (ws.readyState === WebSocket.OPEN && ws.aweId) set.add(ws.aweId);
    }
    return Array.from(set);
  };

  wss.on("connection", (ws: AuthenticatedSocket, req) => {
    ws.isAlive = true;
    const url = new URL(req.url || "/ws", "http://localhost");
    const tokenFromQuery = url.searchParams.get("token");
    const authed = validateToken(tokenFromQuery);
    if (authed) {
      ws.aweId = authed;
      clients.add(ws);
      ws.send(JSON.stringify({ event: "connected", data: { aweId: authed, onlineUsers: onlineUserIds() } }));
      broadcastPresence();
    } else {
      // Allow auth via first frame within 5s so token never has to sit in URLs if desired
      const authTimeout = setTimeout(() => {
        if (!ws.aweId) ws.close(4001, "Authentication required");
      }, 5000);
      ws.once("close", () => clearTimeout(authTimeout));
    }

    ws.on("pong", () => {
      ws.isAlive = true;
    });

    ws.on("message", raw => {
      try {
        const parsed = JSON.parse(String(raw)) as { type?: string; token?: string };
        if (parsed.type === "auth" && !ws.aweId && typeof parsed.token === "string") {
          const id = validateToken(parsed.token);
          if (!id) {
            ws.close(4003, "Invalid session token");
            return;
          }
          ws.aweId = id;
          clients.add(ws);
          ws.send(JSON.stringify({ event: "connected", data: { aweId: id, onlineUsers: onlineUserIds() } }));
          broadcastPresence();
        } else if (parsed.type === "ping") {
          ws.send(JSON.stringify({ event: "pong", data: { ts: Date.now() } }));
        } else if ((parsed.type === "typing:start" || parsed.type === "typing:stop") && ws.aweId) {
          const msg = parsed as { type: string; channelId?: string; alias?: string };
          if (typeof msg.channelId === "string" && msg.channelId.length <= 64) {
            const payload = JSON.stringify({
              event: "typing:update",
              data: {
                channelId: msg.channelId,
                aweId: ws.aweId,
                alias: typeof msg.alias === "string" ? msg.alias.slice(0, 40) : "",
                typing: parsed.type === "typing:start"
              },
              ts: Date.now()
            });
            for (const peer of clients) {
              if (peer !== ws && peer.readyState === WebSocket.OPEN && peer.aweId) {
                peer.send(payload);
              }
            }
          }
        } else if (
          typeof parsed.type === "string" &&
          parsed.type.startsWith("webrtc:") &&
          ws.aweId
        ) {
          // Real authenticated WebRTC signaling relay (SDP offer/answer, ICE, call lifecycle, media state)
          const sig = parsed as {
            type: string;
            callId?: string;
            channelId?: string;
            targetAweId?: string;
            callType?: string;
            sdp?: unknown;
            candidate?: unknown;
            audioEnabled?: boolean;
            videoEnabled?: boolean;
            screenSharing?: boolean;
            reaction?: string;
            effectPreset?: string;
            alias?: string;
          };
          const allowed = new Set([
            "webrtc:invite",
            "webrtc:accept",
            "webrtc:reject",
            "webrtc:end",
            "webrtc:offer",
            "webrtc:answer",
            "webrtc:ice",
            "webrtc:media-state",
            "webrtc:join-room",
            "webrtc:leave-room"
          ]);
          if (!allowed.has(sig.type)) return;
          const out = JSON.stringify({
            event: sig.type,
            data: {
              fromAweId: ws.aweId,
              alias: typeof sig.alias === "string" ? sig.alias.slice(0, 48) : "",
              callId: typeof sig.callId === "string" ? sig.callId.slice(0, 64) : "",
              channelId: typeof sig.channelId === "string" ? sig.channelId.slice(0, 64) : "",
              callType: typeof sig.callType === "string" ? sig.callType.slice(0, 16) : "audio",
              sdp: sig.sdp,
              candidate: sig.candidate,
              audioEnabled: typeof sig.audioEnabled === "boolean" ? sig.audioEnabled : undefined,
              videoEnabled: typeof sig.videoEnabled === "boolean" ? sig.videoEnabled : undefined,
              screenSharing: typeof sig.screenSharing === "boolean" ? sig.screenSharing : undefined,
              reaction: typeof sig.reaction === "string" ? sig.reaction.slice(0, 16) : undefined,
              effectPreset: typeof sig.effectPreset === "string" ? sig.effectPreset.slice(0, 32) : undefined
            },
            ts: Date.now()
          });
          for (const peer of clients) {
            if (peer === ws || peer.readyState !== WebSocket.OPEN || !peer.aweId) continue;
            if (sig.targetAweId) {
              if (peer.aweId === sig.targetAweId) peer.send(out);
            } else {
              peer.send(out);
            }
          }
        }
      } catch {
        // Ignore malformed client frames
      }
    });

    ws.on("close", () => {
      if (ws.aweId) {
        clients.delete(ws);
        broadcastPresence();
      }
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of clients) {
      if (!ws.isAlive) {
        ws.terminate();
        clients.delete(ws);
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, 30000);
  heartbeat.unref?.();

  return {
    broadcast(event: string, data: unknown) {
      const payload = JSON.stringify({ event, data, ts: Date.now() });
      for (const ws of clients) {
        if (ws.readyState === WebSocket.OPEN && ws.aweId) {
          ws.send(payload);
        }
      }
    },
    sendToUser(aweId: string, event: string, data: unknown) {
      const payload = JSON.stringify({ event, data, ts: Date.now() });
      for (const ws of clients) {
        if (ws.readyState === WebSocket.OPEN && ws.aweId === aweId) {
          ws.send(payload);
        }
      }
    },
    onlineUserIds,
    connectionCount: () => clients.size,
    close() {
      clearInterval(heartbeat);
      for (const ws of clients) ws.close();
      wss.close();
    }
  };
}
