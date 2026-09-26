/**
 * WebSocket connection hook — singleton connection with auto-reconnect.
 *
 * Auth: 浏览器 WS API 不能带 Header,token 走 URL query (?token=...);
 * 服务端在 routes/ws.ts 里合成 Authorization Bearer 后走 bearer 插件。
 * Provides: connect, disconnect, send, onMessage, connection status.
 *
 * The WS connection is shared across the app via module-level singleton.
 * Multiple components can subscribe to messages independently.
 */

import { useEffect, useRef, useState } from "react";

import { DESKTOP_LOOPBACK_ORIGIN } from "@aibuddy/common";
import type { WsClientMessage, WsServerMessage } from "@aibuddy/common";

import { getAuthToken } from "../api/auth-token";

// ============================================================================
// Singleton WS manager
// ============================================================================

type MessageHandler = (msg: WsServerMessage) => void;

let ws: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectAttempts = 0;
const MAX_RECONNECT_ATTEMPTS = 10;
const BASE_RECONNECT_DELAY = 1000;

// ============================================================================
// Close codes
// ============================================================================
//
// 终态(不重连):
//   1000 Normal Closure        —— 用户主动断开 / 客户端 disconnect()
//   1008 Policy Violation      —— 服务端拒绝(协议错、版本不兼容)
//   4001 Unauthorized          —— 会话过期 / 未登录,继续重连只会得到同样的拒绝
//
// 瞬态(继续重连):
//   1006 Abnormal Closure       —— 网络中断 / TCP 死亡(最常见)
//   1011 Internal Server Error  —— server 临时故障
//   4002 Stale Connection       —— server sweeper 主动清理(我方僵尸)
//   其他                        —— 默认重连
const TERMINAL_CLOSE_CODES = new Set([1000, 1008, 4001]);

// ============================================================================
// Heartbeat watchdog
// ============================================================================
//
// 服务端每 25s 发 `{type:"ping"}`,客户端立即回 `{type:"pong"}`。
// 客户端跟踪 lastMessageAt(收到任何消息就刷新),> 35s 未收 → 判定连接半死,
// 主动 close 并重连。比 onclose 触发的"被动重连"快很多(被动可能 5-15 分钟)。

const HEARTBEAT_WATCHDOG_INTERVAL_MS = 5_000; // 每 5s 检查一次
const HEARTBEAT_TIMEOUT_MS = 35_000; // > server ping interval(25s)+ 一次往返容错

let watchdogTimer: ReturnType<typeof setInterval> | null = null;
let lastMessageAt = 0;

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
  const token = getAuthToken();
  const query = token ? `?token=${encodeURIComponent(token)}` : "";

  // Desktop: the loopback WS server runs in the Electron main process; the token is
  // this launch's loopback token (the renderer stores it as the auth token at boot),
  // and every connection is the fixed LOCAL_USER. The preload contextBridge
  // (`window.electron`) is present only on desktop; cast to an optional shape so the
  // runtime presence check isn't seen as always-true.
  if ((window as { electron?: unknown }).electron) {
    return `${DESKTOP_LOOPBACK_ORIGIN.replace(/^http/, "ws")}/ws${query}`;
  }

  // Prod (web): derive the WS host from the configured API base URL so streams hit the
  // API domain, not the Pages origin. Empty in dev → same-origin (server on :8001).
  const apiUrl = import.meta.env.AIBUDDY_API_URL;
  if (apiUrl) {
    const api = new URL(apiUrl);
    const protocol = api.protocol === "https:" ? "wss:" : "ws:";
    return `${protocol}//${api.host}/ws${query}`;
  }

  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  // In dev, server is on port 8001; in prod without an explicit API URL, same origin
  const isDev = window.location.port === "8000" || window.location.port === "8002";
  const host = isDev ? `${window.location.hostname}:8001` : window.location.host;
  return `${protocol}//${host}/ws${query}`;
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
    lastMessageAt = Date.now();
    startWatchdog();
  };

  ws.onmessage = (evt) => {
    lastMessageAt = Date.now();
    try {
      const msg = JSON.parse(evt.data as string) as WsServerMessage;

      // 心跳:server ping → 立即 pong,刷新对方的 lastActivityAt
      if (msg.type === "ping") {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "pong" }));
        }
        return; // ping 不分发给业务 handler
      }

      for (const handler of handlers) {
        handler(msg);
      }
    } catch {
      // Ignore malformed messages
    }
  };

  ws.onclose = (evt: CloseEvent) => {
    setStatus("disconnected");
    ws = null;
    stopWatchdog();

    // 终态 close code → 不重连
    // 4001 时由 AuthGuard 重新检查 session 决定后续行为(重定向到 /login),
    // 这里只负责不再无脑重试,避免无效流量循环。
    if (TERMINAL_CLOSE_CODES.has(evt.code)) {
      reconnectAttempts = MAX_RECONNECT_ATTEMPTS;
      return;
    }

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
  stopWatchdog();
  if (ws) {
    ws.close(1000, "Client disconnect");
    ws = null;
  }
  setStatus("disconnected");
}

/**
 * 心跳看门狗 —— 周期检查 lastMessageAt,若超过 HEARTBEAT_TIMEOUT_MS 未收到任何
 * 入站消息(包括 server ping),判定连接半死,主动 close 触发 onclose → 重连。
 * 这条路径比等 OS 层 TCP keepalive(可能 5-15 分钟)快得多。
 */
function startWatchdog(): void {
  if (watchdogTimer) return;
  watchdogTimer = setInterval(() => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (Date.now() - lastMessageAt > HEARTBEAT_TIMEOUT_MS) {
      try {
        // 用 1006-style abnormal close 让 onclose 走重连分支
        ws.close();
      } catch {
        // ignore
      }
    }
  }, HEARTBEAT_WATCHDOG_INTERVAL_MS);
}

function stopWatchdog(): void {
  if (watchdogTimer) {
    clearInterval(watchdogTimer);
    watchdogTimer = null;
  }
}

function scheduleReconnect(): void {
  if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) return;
  if (reconnectTimer) return;

  // 指数退避 + jitter —— jitter 防止 server 重启时所有客户端同步重连(thundering herd)。
  // 满抖动公式:delay = random(0, base * 2^attempt),期望值居中,方差大,效果好于半抖动。
  const cap = BASE_RECONNECT_DELAY * Math.pow(2, Math.min(reconnectAttempts, 5));
  const delay = Math.random() * cap;
  reconnectAttempts++;

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, delay);
}

// ============================================================================
// Browser event triggers —— 比心跳更早的重连触发器
// ============================================================================
//
// visibilitychange (visible):笔记本唤醒、tab 切回前台。OS 可能花几秒才感知到
//   网络恢复,visibilitychange 通常先到达,立即试连可缩短"看见空白"的窗口。
// online:navigator.onLine 翻 true,网络栈可用。比 visibilitychange 更直接,
//   但只覆盖完全断网场景(WiFi 切 4G 时不一定触发)。两者并用互补。

function tryImmediateReconnect(): void {
  if (currentStatus === "connected") return;
  // 重置退避计数,让退避计时器(若有)立即被替换为本次连接
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  reconnectAttempts = 0;
  connect();
}

if (typeof window !== "undefined") {
  window.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") tryImmediateReconnect();
  });
  window.addEventListener("online", () => tryImmediateReconnect());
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
