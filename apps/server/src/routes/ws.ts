/**
 * WebSocket route — real-time chat communication.
 *
 * Connection: GET /ws
 *
 * Auth via cookie-based session (better-auth JWT plugin).
 * All message handling delegated to ws-service.
 */

import type { Context } from "hono";
import type { WSContext } from "hono/ws";

import type { WsClientMessage } from "@zapvol/common";

import { createLogger } from "@/lib/logger";
import type { AppEnv, AuthUser } from "@/lib/types";
import { wsRoom } from "@/lib/ws-room";
import { auth } from "@/auth";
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
    const headers = c.req.raw.headers;
    const authPromise = auth.api
      .getSession({ headers })
      .then((session) => (session ? (session.user as AuthUser) : null))
      .catch(() => null);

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
        wsRoom.register(connectionId, ws, user.id);

        log.info("ws.connected", { connectionId, userId: user.id });
      },

      onMessage(evt, ws) {
        const connectionId = wsToConnId.get(ws);
        const userId = wsToUserId.get(ws);
        if (!connectionId || !userId) return;

        try {
          const data = typeof evt.data === "string" ? evt.data : String(evt.data);
          const msg = JSON.parse(data) as WsClientMessage;

          wsService.handleMessage(connectionId, userId, msg);
        } catch (err) {
          log.warn("ws.invalid_message", { connectionId, error: err });
          wsRoom.send(connectionId, { type: "error", code: "INVALID_MESSAGE", message: "Malformed JSON" });
        }
      },

      onClose(_evt, ws) {
        const connectionId = wsToConnId.get(ws);
        const userId = wsToUserId.get(ws);
        if (connectionId) {
          wsRoom.unregister(connectionId);
          log.info("ws.disconnected", { connectionId, userId });
        }
      },

      onError(_evt, ws) {
        const connectionId = wsToConnId.get(ws);
        const userId = wsToUserId.get(ws);
        if (connectionId) {
          log.error("ws.error", { connectionId, userId });
          wsRoom.unregister(connectionId);
        }
      },
    };
  });
}
