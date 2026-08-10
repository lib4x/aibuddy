/**
 * WS route for the Browser Extension.
 *
 * Path: GET /ws/browser
 *
 * Auth is protocol-level, not cookie-based: the extension sends a `hello`
 * message containing a `pairingToken`. The server validates the token
 * (BrowserPairingValidator), attaches the connection under the resolved userId
 * in the pool, and replies with `ack`. On mismatch, sends `reject` and closes.
 */

import type { Context } from "hono";
import type { WSContext } from "hono/ws";

import {
  BROWSER_BRIDGE_PROTOCOL_VERSION,
  browserBridgeMessageSchema,
  type BrowserBridgeAck,
  type BrowserBridgeReject,
} from "@aibuddy/common";
import type { BrowserBridgePool } from "@aibuddy/backend";

import { createLogger } from "@/lib/logger";
import type { AppEnv } from "@/lib/types";
import type { BrowserPairingValidator } from "@/infra/browser-pairing";

const log = createLogger("browser-bridge-ws");
const SERVER_VERSION = "0.0.0";

type UpgradeWebSocket = (
  createEvents: (c: Context<AppEnv>) => {
    onOpen?: (evt: unknown, ws: WSContext) => void;
    onMessage?: (evt: { data: unknown }, ws: WSContext) => void;
    onClose?: (evt: unknown, ws: WSContext) => void;
    onError?: (evt: unknown, ws: WSContext) => void;
  },
) => (c: Context<AppEnv>) => Response | Promise<Response>;

interface ConnectionState {
  authenticated: boolean;
  userId?: string;
}

export function createBrowserBridgeHandler(
  upgradeWebSocket: UpgradeWebSocket,
  pool: BrowserBridgePool,
  validator: BrowserPairingValidator,
) {
  const wsState = new WeakMap<WSContext, ConnectionState>();

  return upgradeWebSocket(() => ({
    onOpen(_evt, ws) {
      wsState.set(ws, { authenticated: false });
      log.debug("ws.opened");
    },

    onMessage(evt, ws) {
      const state = wsState.get(ws);
      if (!state) return;

      const raw = typeof evt.data === "string" ? evt.data : String(evt.data);

      if (!state.authenticated) {
        void handleHandshake(raw, ws, state, validator, pool, wsState);
        return;
      }

      if (state.userId) {
        pool.handleMessage(state.userId, raw);
      }
    },

    onClose(_evt, ws) {
      const state = wsState.get(ws);
      if (state?.authenticated && state.userId) {
        pool.detach(state.userId, "ws closed");
      }
      wsState.delete(ws);
    },

    onError(_evt, ws) {
      const state = wsState.get(ws);
      if (state?.authenticated && state.userId) {
        log.error("ws.error", { userId: state.userId });
        pool.detach(state.userId, "ws error");
      }
    },
  }));
}

async function handleHandshake(
  raw: string,
  ws: WSContext,
  state: ConnectionState,
  validator: BrowserPairingValidator,
  pool: BrowserBridgePool,
  wsState: WeakMap<WSContext, ConnectionState>,
): Promise<void> {
  let parsed;
  try {
    parsed = browserBridgeMessageSchema.parse(JSON.parse(raw));
  } catch (err) {
    log.warn("handshake.invalid_message", { error: err });
    sendReject(ws, { code: "invalid_action", message: "Malformed handshake message" });
    ws.close(4000, "invalid handshake");
    return;
  }

  if (parsed.type !== "hello") {
    log.warn("handshake.expected_hello", { got: parsed.type });
    sendReject(ws, { code: "invalid_action", message: "Expected hello as the first message" });
    ws.close(4000, "expected hello");
    return;
  }

  if (parsed.protocolVersion !== BROWSER_BRIDGE_PROTOCOL_VERSION) {
    log.warn("handshake.version_mismatch", {
      client: parsed.protocolVersion,
      server: BROWSER_BRIDGE_PROTOCOL_VERSION,
    });
    sendReject(
      ws,
      {
        code: "invalid_action",
        message: `Unsupported protocol version ${parsed.protocolVersion}; server requires ${BROWSER_BRIDGE_PROTOCOL_VERSION}`,
      },
      BROWSER_BRIDGE_PROTOCOL_VERSION,
    );
    ws.close(4001, "protocol version");
    return;
  }

  const identity = await validator.validate(parsed.pairingToken);
  if (!identity) {
    log.info("handshake.invalid_pairing_token");
    sendReject(ws, { code: "internal_error", message: "Invalid pairing token" });
    ws.close(4002, "invalid pairing");
    return;
  }

  state.authenticated = true;
  state.userId = identity.userId;
  wsState.set(ws, state);
  pool.attach(identity.userId, ws);

  const ack: BrowserBridgeAck = {
    type: "ack",
    protocolVersion: BROWSER_BRIDGE_PROTOCOL_VERSION,
    serverVersion: SERVER_VERSION,
  };
  try {
    ws.send(JSON.stringify(ack));
  } catch (err) {
    log.error("handshake.ack_send_failed", { userId: identity.userId, error: err });
  }
  log.info("handshake.ok", { userId: identity.userId, clientVersion: parsed.clientVersion });
}

function sendReject(
  ws: WSContext,
  error: BrowserBridgeReject["error"],
  requiredMin = BROWSER_BRIDGE_PROTOCOL_VERSION,
): void {
  const msg: BrowserBridgeReject = {
    type: "reject",
    requiredMinProtocolVersion: requiredMin,
    error,
  };
  try {
    ws.send(JSON.stringify(msg));
  } catch {
    // socket likely already closed
  }
}
