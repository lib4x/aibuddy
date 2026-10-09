/**
 * Voice route — WebSocket proxy for Volcengine real-time ASR.
 *
 * Connection: GET /ws/asr?token=<session-token>
 *
 * The server authenticates the client, then opens a server-side WebSocket
 * to Volcengine (with X-Api-Key in headers, never exposed to the browser),
 * and bidirectionally proxies binary frames.
 *
 * Race condition handled: the client sends the config frame right after its
 * onopen fires, but the Volcengine upstream may still be connecting at that
 * point. Frames are buffered in `UpstreamState.pending` and flushed once the
 * upstream opens.
 */

import type { Context } from "hono";
import type { WSContext } from "hono/ws";
import WebSocket from "ws";

import { verifyJwt } from "@/lib/auth-jwt";
import { createLogger } from "@/lib/logger";
import type { AppEnv } from "@/lib/types";

const log = createLogger("voice-asr");
const VOLCENGINE_ASR_BASE = "wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async";

type UpgradeWebSocket = (
  createEvents: (c: Context<AppEnv>) => {
    onOpen?: (evt: unknown, ws: WSContext) => void;
    onMessage?: (evt: { data: unknown }, ws: WSContext) => void;
    onClose?: (evt: unknown, ws: WSContext) => void;
    onError?: (evt: unknown, ws: WSContext) => void;
  },
) => (c: Context<AppEnv>) => Response | Promise<Response>;

interface UpstreamState {
  ws: WebSocket;
  /** Frames that arrived before the upstream WS finished connecting. */
  pending: Uint8Array[];
}

export function createVoiceWsHandler(upgradeWebSocket: UpgradeWebSocket) {
  const upstream = new WeakMap<WSContext, UpstreamState>();

  return upgradeWebSocket((c) => {
    const tokenFromQuery = new URL(c.req.url).searchParams.get("token");
    const rawHeaders = c.req.raw.headers;
    const headers = (() => {
      if (!tokenFromQuery || rawHeaders.get("authorization")) return rawHeaders;
      const merged = new Headers(rawHeaders);
      merged.set("authorization", `Bearer ${tokenFromQuery}`);
      return merged;
    })();
    const authPromise = verifyJwt(headers).catch(() => null);

    return {
      async onOpen(_evt, ws) {
        const user = await authPromise;
        if (!user) {
          ws.close(4001, "Unauthorized");
          return;
        }

        const apiKey = process.env.VOLCENGINE_ASR_API_KEY ?? "";
        const resourceId = process.env.VOLCENGINE_ASR_RESOURCE_ID ?? "volc.bigasr.sauc.duration";

        if (!apiKey) {
          ws.close(4003, "ASR not configured on this deployment");
          return;
        }

        const volcWs = new WebSocket(VOLCENGINE_ASR_BASE, {
          headers: {
            "X-Api-Key": apiKey,
            "X-Api-Resource-Id": resourceId,
            "X-Api-Request-Id": crypto.randomUUID(),
          },
        });

        const state: UpstreamState = { ws: volcWs, pending: [] };
        upstream.set(ws, state);

        // WSContext.readyState constants (OPEN = 1, matches WebSocket spec)
        const WS_OPEN = 1;

        volcWs.on("open", () => {
          log.info("voice.asr.upstream_connected", { userId: user.id });
          // Flush any client frames that arrived while we were still connecting.
          for (const frame of state.pending) volcWs.send(frame);
          state.pending = [];
        });

        volcWs.on("message", (data: Buffer) => {
          if (ws.readyState === WS_OPEN) ws.send(new Uint8Array(data));
        });

        volcWs.on("close", (code) => {
          upstream.delete(ws);
          if (ws.readyState === WS_OPEN) ws.close(code ?? 1000);
        });

        volcWs.on("unexpected-response", (_req, res) => {
          let body = "";
          res.on("data", (c: Buffer) => (body += c.toString()));
          res.on("end", () => {
            log.error("voice.asr.upstream_rejected", {
              userId: user.id,
              status: res.statusCode,
              body: body.slice(0, 500),
            });
            upstream.delete(ws);
            if (ws.readyState === WS_OPEN) ws.close(4503, "ASR upstream rejected");
          });
        });

        volcWs.on("error", (err) => {
          log.error("voice.asr.upstream_error", { userId: user.id, error: err.message });
          upstream.delete(ws);
          if (ws.readyState === WS_OPEN) ws.close(1011, "Upstream error");
        });
      },

      onMessage(evt, ws) {
        const state = upstream.get(ws);
        if (!state) return;
        const frame = evt.data as Uint8Array;
        if (state.ws.readyState === WebSocket.OPEN) {
          state.ws.send(frame);
        } else {
          // Upstream still connecting — buffer and send once open.
          state.pending.push(frame);
        }
      },

      onClose(_evt, ws) {
        const state = upstream.get(ws);
        if (state) {
          state.ws.close();
          upstream.delete(ws);
        }
        log.info("voice.asr.client_disconnected");
      },

      onError(_evt, ws) {
        const state = upstream.get(ws);
        if (state) {
          state.ws.close();
          upstream.delete(ws);
        }
      },
    };
  });
}
