/**
 * WebSocket room manager — in-memory connection registry with Redis Pub/Sub
 * for cross-process broadcast support.
 *
 * Each authenticated WS connection can join multiple conversation rooms.
 * Messages are broadcast to all connections in the same room.
 *
 * Redis layer is optional — when unavailable (dev mode), broadcast is
 * local-only (single process).
 */

import type { WSContext } from "hono/ws";

import type { WsServerMessage } from "@zapvol/common";

import { createLogger } from "./logger";
import { getRedisClients, type RedisClients } from "./redis";

const log = createLogger("ws-room");

// ============================================================================
// Types
// ============================================================================

export interface WsConnection {
  ws: WSContext;
  userId: string;
  rooms: Set<string>;
}

// ============================================================================
// Room Manager
// ============================================================================

/** connectionId → WsConnection */
const connections = new Map<string, WsConnection>();

/** roomId (conversationId) → Set<connectionId> */
const rooms = new Map<string, Set<string>>();

/** Redis subscriber dispatch map for room channels */
const roomHandlers = new Map<string, (message: string) => void>();

let redisClients: RedisClients | null = null;
let redisSubscribed = false;

function getRedis(): RedisClients | null {
  if (!redisClients) {
    redisClients = getRedisClients();
  }
  return redisClients;
}

function roomChannel(roomId: string): string {
  return `zapvol:ws:room:${roomId}`;
}

/**
 * Initialize Redis subscriber message dispatch (once).
 */
function ensureRedisListener(): void {
  const redis = getRedis();
  if (!redis || redisSubscribed) return;

  redisSubscribed = true;
  redis.subscriber.on("message", (channel: string, message: string) => {
    const handler = roomHandlers.get(channel);
    if (handler) handler(message);
  });
}

// ============================================================================
// Public API
// ============================================================================

export const wsRoom = {
  /**
   * Register a new WS connection.
   */
  register(connectionId: string, ws: WSContext, userId: string): void {
    connections.set(connectionId, { ws, userId, rooms: new Set() });
    log.debug("connection.registered", { connectionId, userId });
  },

  /**
   * Unregister a WS connection and leave all rooms.
   */
  unregister(connectionId: string): void {
    const conn = connections.get(connectionId);
    if (!conn) return;

    for (const roomId of conn.rooms) {
      this.leave(connectionId, roomId);
    }
    connections.delete(connectionId);
    log.debug("connection.unregistered", { connectionId, userId: conn.userId });
  },

  /**
   * Join a conversation room.
   */
  join(connectionId: string, roomId: string): void {
    const conn = connections.get(connectionId);
    if (!conn) return;

    conn.rooms.add(roomId);

    let roomSet = rooms.get(roomId);
    if (!roomSet) {
      roomSet = new Set();
      rooms.set(roomId, roomSet);
    }
    roomSet.add(connectionId);

    // Subscribe to Redis channel for this room if first local member
    if (roomSet.size === 1) {
      this._subscribeRedis(roomId);
    }

    log.debug("room.joined", { connectionId, roomId, userId: conn.userId, roomSize: roomSet.size });
  },

  /**
   * Leave a conversation room.
   */
  leave(connectionId: string, roomId: string): void {
    const conn = connections.get(connectionId);
    if (!conn) return;

    conn.rooms.delete(roomId);

    const roomSet = rooms.get(roomId);
    if (roomSet) {
      roomSet.delete(connectionId);
      if (roomSet.size === 0) {
        rooms.delete(roomId);
        this._unsubscribeRedis(roomId);
      }
    }

    log.debug("room.left", { connectionId, roomId, userId: conn.userId });
  },

  /**
   * Broadcast a message to all connections in a room.
   *
   * @param excludeConnectionId - optional connection to exclude (e.g., the sender)
   */
  broadcast(roomId: string, message: WsServerMessage, excludeConnectionId?: string): void {
    const payload = JSON.stringify(message);

    // Publish to Redis for cross-process delivery
    const redis = getRedis();
    if (redis) {
      void redis.publisher.publish(roomChannel(roomId), payload).catch((err) => {
        log.error("redis.publish_failed", { roomId, error: err });
      });
      return; // Redis handler will do the local delivery
    }

    // No Redis — local-only broadcast
    this._localBroadcast(roomId, payload, excludeConnectionId);
  },

  /**
   * Send a message to a specific connection.
   */
  send(connectionId: string, message: WsServerMessage): void {
    const conn = connections.get(connectionId);
    if (!conn) return;

    try {
      conn.ws.send(JSON.stringify(message));
    } catch (err) {
      log.error("send.failed", { connectionId, error: err });
    }
  },

  /**
   * Get all connection IDs in a room.
   */
  getRoomMembers(roomId: string): string[] {
    const roomSet = rooms.get(roomId);
    return roomSet ? Array.from(roomSet) : [];
  },

  /**
   * Get connection info by ID.
   */
  getConnection(connectionId: string): WsConnection | undefined {
    return connections.get(connectionId);
  },

  /**
   * Get total connection count (for monitoring).
   */
  getStats(): { connections: number; rooms: number } {
    return { connections: connections.size, rooms: rooms.size };
  },

  // ============================================================================
  // Internal
  // ============================================================================

  _localBroadcast(roomId: string, payload: string, excludeConnectionId?: string): void {
    const roomSet = rooms.get(roomId);
    if (!roomSet) return;

    for (const connId of roomSet) {
      if (connId === excludeConnectionId) continue;
      const conn = connections.get(connId);
      if (!conn) continue;

      try {
        conn.ws.send(payload);
      } catch {
        // Connection dead — will be cleaned up on close
      }
    }
  },

  _subscribeRedis(roomId: string): void {
    ensureRedisListener();
    const redis = getRedis();
    if (!redis) return;

    const channel = roomChannel(roomId);
    roomHandlers.set(channel, (payload: string) => {
      this._localBroadcast(roomId, payload);
    });
    void redis.subscriber.subscribe(channel).catch((err) => {
      log.error("redis.subscribe_failed", { roomId, error: err });
    });
  },

  _unsubscribeRedis(roomId: string): void {
    const redis = getRedis();
    if (!redis) return;

    const channel = roomChannel(roomId);
    roomHandlers.delete(channel);
    void redis.subscriber.unsubscribe(channel).catch(() => {});
  },
};
