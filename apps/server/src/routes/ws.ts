/**
 * WebSocket route — real-time chat communication.
 *
 * Connection: GET /ws?token=<session-token>
 *
 * Auth: 浏览器 WebSocket API 不支持自定义 Header,所以 token 走 query string,
 * 服务端合成 Authorization: Bearer 头交给 bearer 插件,后续与 HTTP 路径同源。
 */

import type { Context } from "hono";
import type { WSContext } from "hono/ws";

import type { WsClientMessage } from "@aibuddy/common";

import { verifyJwt } from "@/lib/auth-jwt";
import { createLogger } from "@/lib/logger";
import type { AppEnv } from "@/lib/types";
import { wsHub } from "@/lib/ws-hub";
import type { WsService } from "@/services/ws-service";

const log = createLogger("ws");

type UpgradeWebSocket = (
  createEvents: (c: Context<AppEnv>) => {
    onOpen?: (evt: unknown, ws: WSContext) => void;
    onMessage?: (evt: { data: unknown }, ws: WSContext) => void;
    onClose?: (evt: unknown, ws: WSContext) => void;
    onError?: (evt: unknown, ws: WSContext) => void;
  },
) => (c: Context<AppEnv>) => Response | Promise<Response>;

/**
 * Create the WS route handler.
 * Route only handles connection lifecycle — all message logic in wsService.
 */
export function createWsHandler(upgradeWebSocket: UpgradeWebSocket, wsService: WsService) {
  const wsToConnId = new WeakMap<WSContext, string>();
  const wsToUserId = new WeakMap<WSContext, string>();

  return upgradeWebSocket((c) => {
    const rawHeaders = c.req.raw.headers;
    const tokenFromQuery = new URL(c.req.url).searchParams.get("token");
    // 浏览器 WS 无法自定义 Header,token 走 query;合成 Authorization 喂给 JWT 验签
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
          ws.send(JSON.stringify({ type: "error", code: "UNAUTHORIZED", message: "Authentication required" }));
          ws.close(4001, "Unauthorized");
          return;
        }

        const connectionId = crypto.randomUUID();
        wsToConnId.set(ws, connectionId);
        wsToUserId.set(ws, user.id);
        wsHub.register(connectionId, ws, user.id);

        log.info("ws.connected", { connectionId, userId: user.id });
      },

      onMessage(evt, ws) {
        const connectionId = wsToConnId.get(ws);
        const userId = wsToUserId.get(ws);
        if (!connectionId || !userId) return;

        // 任何入站消息都视为活动(包括 client → server 的 pong),刷新 lastActivityAt
        wsHub.touch(connectionId);

        try {
          const data = typeof evt.data === "string" ? evt.data : String(evt.data);
          const msg = JSON.parse(data) as WsClientMessage;

          wsService.handleMessage(connectionId, userId, msg);
        } catch (err) {
          log.warn("ws.invalid_message", { connectionId, error: err });
          wsHub.send(connectionId, { type: "error", code: "INVALID_MESSAGE", message: "Malformed JSON" });
        }
      },

      onClose(_evt, ws) {
        const connectionId = wsToConnId.get(ws);
        const userId = wsToUserId.get(ws);
        if (connectionId) {
          wsHub.unregister(connectionId);
          log.info("ws.disconnected", { connectionId, userId });
        }
      },

      onError(_evt, ws) {
        const connectionId = wsToConnId.get(ws);
        const userId = wsToUserId.get(ws);
        if (connectionId) {
          log.error("ws.error", { connectionId, userId });
          wsHub.unregister(connectionId);
        }
      },
    };
  });
}
