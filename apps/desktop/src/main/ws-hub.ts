/**
 * Desktop WebSocket hub — the single-process, single-user local counterpart of
 * the server's `wsHub` (apps/server/src/lib/ws-hub.ts), minus Redis / the user
 * index / the sweeper. Tracks loopback WS connections + conversation rooms so the
 * chat orchestrator can broadcast frames to whoever joined a conversation.
 */

import type { WSContext } from "hono/ws";

import type { WsServerMessage } from "@aibuddy/common";

interface Conn {
  ws: WSContext;
  userId: string;
  rooms: Set<string>;
}

export interface DesktopWsHub {
  register(connectionId: string, ws: WSContext, userId: string): void;
  unregister(connectionId: string): void;
  join(connectionId: string, roomId: string): void;
  leave(connectionId: string, roomId: string): void;
  broadcast(roomId: string, message: WsServerMessage, excludeConnectionId?: string): void;
  send(connectionId: string, message: WsServerMessage): void;
}

const PING_INTERVAL_MS = 25_000;

export function createDesktopWsHub(): DesktopWsHub {
  const connections = new Map<string, Conn>();
  const rooms = new Map<string, Set<string>>();

  // Lightweight keep-alive so the client's heartbeat watchdog stays satisfied.
  // No sweeper: a local loopback connection can't be stranded behind a proxy.
  const ping = JSON.stringify({ type: "ping" } satisfies WsServerMessage);
  const pingTimer = setInterval(() => {
    if (connections.size === 0) return;
    for (const { ws } of connections.values()) {
      try {
        ws.send(ping);
      } catch {
        // dead conn — cleaned up on close
      }
    }
  }, PING_INTERVAL_MS);
  if (typeof pingTimer.unref === "function") pingTimer.unref();

  function localBroadcast(roomId: string, payload: string, exclude?: string): void {
    const set = rooms.get(roomId);
    if (!set) return;
    for (const connId of set) {
      if (connId === exclude) continue;
      const conn = connections.get(connId);
      if (!conn) continue;
      try {
        conn.ws.send(payload);
      } catch {
        // dead conn — cleaned up on close
      }
    }
  }

  return {
    register(connectionId, ws, userId) {
      connections.set(connectionId, { ws, userId, rooms: new Set() });
    },

    unregister(connectionId) {
      const conn = connections.get(connectionId);
      if (!conn) return;
      for (const roomId of conn.rooms) {
        const set = rooms.get(roomId);
        if (set) {
          set.delete(connectionId);
          if (set.size === 0) rooms.delete(roomId);
        }
      }
      connections.delete(connectionId);
    },

    join(connectionId, roomId) {
      const conn = connections.get(connectionId);
      if (!conn) return;
      conn.rooms.add(roomId);
      let set = rooms.get(roomId);
      if (!set) {
        set = new Set();
        rooms.set(roomId, set);
      }
      set.add(connectionId);
    },

    leave(connectionId, roomId) {
      const conn = connections.get(connectionId);
      if (!conn) return;
      conn.rooms.delete(roomId);
      const set = rooms.get(roomId);
      if (set) {
        set.delete(connectionId);
        if (set.size === 0) rooms.delete(roomId);
      }
    },

    broadcast(roomId, message, excludeConnectionId) {
      localBroadcast(roomId, JSON.stringify(message), excludeConnectionId);
    },

    send(connectionId, message) {
      const conn = connections.get(connectionId);
      if (!conn) return;
      try {
        conn.ws.send(JSON.stringify(message));
      } catch {
        // dead conn — cleaned up on close
      }
    },
  };
}
