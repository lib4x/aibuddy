/**
 * Local WS server in Electron main for Browser Extension traffic.
 *
 * Listens on loopback only. Extension connects to ws://127.0.0.1:<port>/
 * and authenticates via a `hello` message carrying the desktop pairing token.
 */

import type { Server } from "node:http";
import { createServer } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";

import {
  BROWSER_BRIDGE_PROTOCOL_VERSION,
  browserBridgeMessageSchema,
  type BrowserBridgeAck,
  type BrowserBridgeReject,
} from "@aibuddy/common";
import type { BrowserBridgePool, Logger } from "@aibuddy/backend";

import type { BrowserPairingValidator } from "./browser-pairing";

const SERVER_VERSION = "0.0.0-desktop";
const LOOPBACK_HOST = "127.0.0.1";
export const DEFAULT_BROWSER_BRIDGE_PORT = 48123;

export interface BrowserBridgeServer {
  start(): Promise<{ port: number }>;
  stop(): Promise<void>;
}

export function createBrowserBridgeServer(options: {
  pool: BrowserBridgePool;
  validator: BrowserPairingValidator;
  logger: Logger;
  port?: number;
}): BrowserBridgeServer {
  const { pool, validator, logger } = options;
  const preferredPort = options.port ?? DEFAULT_BROWSER_BRIDGE_PORT;

  let httpServer: Server | null = null;
  let wss: WebSocketServer | null = null;

  return {
    async start() {
      httpServer = createServer();
      wss = new WebSocketServer({ server: httpServer });

      wss.on("connection", (ws) => {
        attachConnection(ws, pool, validator, logger);
      });

      return await new Promise<{ port: number }>((resolve, reject) => {
        httpServer!.once("error", reject);
        httpServer!.listen(preferredPort, LOOPBACK_HOST, () => {
          const addr = httpServer!.address();
          const port = typeof addr === "object" && addr ? addr.port : preferredPort;
          logger.info("browser-bridge.server.listening", { host: LOOPBACK_HOST, port });
          resolve({ port });
        });
      });
    },

    async stop() {
      wss?.close();
      await new Promise<void>((resolve) => {
        if (!httpServer) return resolve();
        httpServer.close(() => resolve());
      });
      wss = null;
      httpServer = null;
      logger.info("browser-bridge.server.stopped");
    },
  };
}

interface ConnectionState {
  authenticated: boolean;
  userId?: string;
}

function attachConnection(
  ws: WebSocket,
  pool: BrowserBridgePool,
  validator: BrowserPairingValidator,
  logger: Logger,
): void {
  const state: ConnectionState = { authenticated: false };

  ws.on("message", (raw) => {
    const text = typeof raw === "string" ? raw : raw.toString();
    if (!state.authenticated) {
      void handleHandshake(text, ws, state, validator, pool, logger);
      return;
    }
    if (state.userId) {
      pool.handleMessage(state.userId, text);
    }
  });

  ws.on("close", () => {
    if (state.authenticated && state.userId) {
      pool.detach(state.userId, "ws closed");
    }
  });

  ws.on("error", (err) => {
    logger.error("browser-bridge.server.ws_error", { userId: state.userId, error: err });
    if (state.authenticated && state.userId) {
      pool.detach(state.userId, "ws error");
    }
  });
}

async function handleHandshake(
  raw: string,
  ws: WebSocket,
  state: ConnectionState,
  validator: BrowserPairingValidator,
  pool: BrowserBridgePool,
  logger: Logger,
): Promise<void> {
  let parsed;
  try {
    parsed = browserBridgeMessageSchema.parse(JSON.parse(raw));
  } catch (err) {
    logger.warn("browser-bridge.server.handshake.invalid_message", { error: err });
    sendReject(ws, { code: "invalid_action", message: "Malformed handshake message" });
    ws.close(4000, "invalid handshake");
    return;
  }

  if (parsed.type !== "hello") {
    logger.warn("browser-bridge.server.handshake.expected_hello", { got: parsed.type });
    sendReject(ws, { code: "invalid_action", message: "Expected hello as the first message" });
    ws.close(4000, "expected hello");
    return;
  }

  if (parsed.protocolVersion !== BROWSER_BRIDGE_PROTOCOL_VERSION) {
    sendReject(
      ws,
      {
        code: "invalid_action",
        message: `Unsupported protocol version ${parsed.protocolVersion}; desktop requires ${BROWSER_BRIDGE_PROTOCOL_VERSION}`,
      },
      BROWSER_BRIDGE_PROTOCOL_VERSION,
    );
    ws.close(4001, "protocol version");
    return;
  }

  const identity = await validator.validate(parsed.pairingToken);
  if (!identity) {
    logger.info("browser-bridge.server.handshake.invalid_pairing_token");
    sendReject(ws, { code: "internal_error", message: "Invalid pairing token" });
    ws.close(4002, "invalid pairing");
    return;
  }

  state.authenticated = true;
  state.userId = identity.userId;
  pool.attach(identity.userId, wrapWs(ws));

  const ack: BrowserBridgeAck = {
    type: "ack",
    protocolVersion: BROWSER_BRIDGE_PROTOCOL_VERSION,
    serverVersion: SERVER_VERSION,
  };
  try {
    ws.send(JSON.stringify(ack));
  } catch (err) {
    logger.error("browser-bridge.server.handshake.ack_send_failed", { userId: identity.userId, error: err });
  }
  logger.info("browser-bridge.server.handshake.ok", {
    userId: identity.userId,
    clientVersion: parsed.clientVersion,
  });
}

function sendReject(
  ws: WebSocket,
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
    // already closed
  }
}

/** Adapt ws.WebSocket to BrowserBridgeSocket (close signature differs slightly). */
function wrapWs(ws: WebSocket) {
  return {
    send(data: string) {
      ws.send(data);
    },
    close(code?: number, reason?: string) {
      ws.close(code, reason);
    },
  };
}
