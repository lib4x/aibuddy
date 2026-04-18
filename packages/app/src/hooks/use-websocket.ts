/**
 * WebSocket connection hook — singleton connection with auto-reconnect.
 *
 * Uses cookie auth (same-origin), so no token needed.
 * Provides: connect, disconnect, send, onMessage, connection status.
 *
 * The WS connection is shared across the app via module-level singleton.
 * Multiple components can subscribe to messages independently.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import type { WsClientMessage, WsServerMessage } from "@zapvol/common";

// ============================================================================
// Singleton WS manager
// ============================================================================

type MessageHandler = (msg: WsServerMessage) => void;

let ws: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectAttempts = 0;
const MAX_RECONNECT_ATTEMPTS = 10;
const BASE_RECONNECT_DELAY = 1000;

const handlers = new Set<MessageHandler>();
const statusListeners = new Set<(status: WsStatus) => void>();

export type WsStatus = "connecting" | "connected" | "disconnected" | "error";
let currentStatus: WsStatus = "disconnected";

function setStatus(status: WsStatus): void {
  currentStatus = status;
  for (const listener of statusListeners) {
    listener(status);
  }
}

function getWsUrl(): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  // In dev, server is on port 8001; in prod, same origin
  const isDev = window.location.port === "8000" || window.location.port === "8002";
  const host = isDev ? `${window.location.hostname}:8001` : window.location.host;
  return `${protocol}//${host}/ws`;
}

function connect(): void {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }

  setStatus("connecting");

  try {
    ws = new WebSocket(getWsUrl());
  } catch {
    setStatus("error");
    scheduleReconnect();
    return;
  }

  ws.onopen = () => {
    setStatus("connected");
    reconnectAttempts = 0;
  };

  ws.onmessage = (evt) => {
    try {
      const msg = JSON.parse(evt.data as string) as WsServerMessage;
      for (const handler of handlers) {
        handler(msg);
      }
    } catch {
      // Ignore malformed messages
    }
  };

  ws.onclose = () => {
    setStatus("disconnected");
    ws = null;
    scheduleReconnect();
  };

  ws.onerror = () => {
    setStatus("error");
    // onclose will fire after onerror
  };
}

function disconnect(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  reconnectAttempts = MAX_RECONNECT_ATTEMPTS; // prevent reconnect
  if (ws) {
    ws.close();
    ws = null;
  }
  setStatus("disconnected");
}

function scheduleReconnect(): void {
  if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) return;
  if (reconnectTimer) return;

  const delay = BASE_RECONNECT_DELAY * Math.pow(2, Math.min(reconnectAttempts, 5));
  reconnectAttempts++;

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, delay);
}

function send(msg: WsClientMessage): void {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify(msg));
}

function ensureConnected(): Promise<void> {
  if (ws && ws.readyState === WebSocket.OPEN) return Promise.resolve();
  reconnectAttempts = 0;
  connect();
  return new Promise<void>((resolve, reject) => {
    const listener = (s: WsStatus) => {
      if (s === "connected") {
        statusListeners.delete(listener);
        resolve();
      } else if (s === "error") {
        statusListeners.delete(listener);
        reject(new Error("WebSocket connection failed"));
      }
    };
    statusListeners.add(listener);
  });
}

function subscribe(handler: MessageHandler): () => void {
  handlers.add(handler);
  return () => handlers.delete(handler);
}

/**
 * Imperative WS primitives — usable outside React (e.g. transport adapters).
 * Share the same singleton as the `useWebSocket` / `useWsMessage` hooks.
 */
export const wsClient = {
  send,
  subscribe,
  ensureConnected,
  getStatus: () => currentStatus,
};

// ============================================================================
// React hook
// ============================================================================

/**
 * Subscribe to WS connection. Auto-connects on first mount, auto-disconnects
 * when all subscribers unmount.
 */
export function useWebSocket() {
  const [status, setLocalStatus] = useState<WsStatus>(currentStatus);

  useEffect(() => {
    const statusHandler = (s: WsStatus) => setLocalStatus(s);
    statusListeners.add(statusHandler);

    // Connect on first subscriber
    if (handlers.size === 0 && statusListeners.size === 1) {
      reconnectAttempts = 0;
      connect();
    }

    // Sync current status
    setLocalStatus(currentStatus);

    return () => {
      statusListeners.delete(statusHandler);
      // Disconnect when no subscribers left
      if (handlers.size === 0 && statusListeners.size === 0) {
        disconnect();
      }
    };
  }, []);

  return { status, send };
}

/**
 * Subscribe to specific WS message types.
 * The handler is called for every incoming server message.
 */
export function useWsMessage(handler: MessageHandler): void {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    const wrapper: MessageHandler = (msg) => handlerRef.current(msg);
    handlers.add(wrapper);

    // Ensure connection exists
    if (!ws || ws.readyState === WebSocket.CLOSED) {
      reconnectAttempts = 0;
      connect();
    }

    return () => {
      handlers.delete(wrapper);
    };
  }, []);
}

/**
 * Join/leave a WS room (conversation). Auto-leaves on unmount.
 */
export function useWsRoom(conversationId: string | undefined): void {
  const prevIdRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (prevIdRef.current && prevIdRef.current !== conversationId) {
      send({ type: "leave", conversationId: prevIdRef.current });
    }

    if (conversationId) {
      // Wait for connection before joining
      const tryJoin = () => {
        if (currentStatus === "connected") {
          send({ type: "join", conversationId });
        }
      };

      tryJoin();
      // Also join when reconnecting
      const statusHandler = (s: WsStatus) => {
        if (s === "connected" && conversationId) {
          send({ type: "join", conversationId });
        }
      };
      statusListeners.add(statusHandler);
      prevIdRef.current = conversationId;

      return () => {
        statusListeners.delete(statusHandler);
        if (conversationId) {
          send({ type: "leave", conversationId });
        }
        prevIdRef.current = undefined;
      };
    }

    prevIdRef.current = undefined;
  }, [conversationId]);
}
