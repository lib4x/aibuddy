/**
 * WebSocket hub — 中央连接注册表 + 多模式消息路由。
 *
 * 职责覆盖三种消息分发语义,共用同一份连接索引和 Redis pub/sub 跨进程层:
 *
 * 1. **Per-connection** (`send`):点对点发给某个 connectionId
 *    用例:HITL 工具结果回执、错误反馈
 *
 * 2. **Per-room** (`broadcast`,显式 `join`/`leave`):多人订阅同一频道
 *    用例:chat conversation —— 多个用户在同一会话中收同一份消息流
 *
 * 3. **Per-user** (`sendToUser`,自动维护索引):该用户所有活跃连接
 *    用例:任务通知 (`notification:*`) —— 用户的所有 tab 实时收到自己任务的状态变化
 *
 * Redis pub/sub 层:有 Redis 时跨进程递送,无 Redis(dev 单进程)走本地分发。
 */

import type { WSContext } from "hono/ws";

import type { WsServerMessage } from "@zapvol/common";

import { createLogger } from "./logger";
import { getRedisClients, type RedisClients } from "./redis";

const log = createLogger("ws-hub");

// ============================================================================
// Types
// ============================================================================

export interface WsConnection {
  ws: WSContext;
  userId: string;
  rooms: Set<string>;
  /** 该连接最近一次有效活动(收到任何消息或刚连上)的时间戳。
   *  用于:① sweeper 判定僵尸连接;② 心跳超时判定。
   *  register 时初始化为 now,onMessage 时刷新,sweeper 检查阈值。 */
  lastActivityAt: number;
}

// ============================================================================
// Heartbeat / sweep constants
// ============================================================================

/** Sweeper 周期(每 30 秒扫一次) */
const SWEEP_INTERVAL_MS = 30_000;
/** 连接被认定为僵尸的不活跃阈值。> server ping interval(25s)+ 客户端 pong + 容错。 */
const STALE_THRESHOLD_MS = 90_000;
/** 服务端 ping 心跳周期。Socket.IO / SignalR 默认 25s,这里对齐。 */
const PING_INTERVAL_MS = 25_000;
/** 自定义 close code:服务端因僵尸连接清理而主动关闭。 */
const CLOSE_CODE_STALE = 4002;

// ============================================================================
// Module state
// ============================================================================

/** connectionId → WsConnection */
const connections = new Map<string, WsConnection>();

/** roomId (conversationId) → Set<connectionId> */
const rooms = new Map<string, Set<string>>();

/** userId → Set<connectionId> —— 用户级广播索引,支持 user-scoped 推送(任务通知等)。
 *  与 conversation room 不同:room 是多人订阅同一频道(显式 join/leave);
 *  user index 是"给该用户所有活跃 tab 推一条",连接建立即生效,无需 client 订阅。 */
const userToConnections = new Map<string, Set<string>>();

/** Redis subscriber dispatch map for room channels */
const roomHandlers = new Map<string, (message: string) => void>();

/** Redis subscriber dispatch map for user channels */
const userHandlers = new Map<string, (message: string) => void>();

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

function userChannel(userId: string): string {
  return `zapvol:ws:user:${userId}`;
}

/**
 * Initialize Redis subscriber message dispatch (once).
 *
 * 单一 message 监听器分发到 room / user 两个 handler map,通过 channel 名前缀
 * (`zapvol:ws:room:*` vs `zapvol:ws:user:*`)路由。
 */
function ensureRedisListener(): void {
  const redis = getRedis();
  if (!redis || redisSubscribed) return;

  redisSubscribed = true;
  redis.subscriber.on("message", (channel: string, message: string) => {
    const roomHandler = roomHandlers.get(channel);
    if (roomHandler) {
      roomHandler(message);
      return;
    }
    const userHandler = userHandlers.get(channel);
    if (userHandler) userHandler(message);
  });
}

// ============================================================================
// Internal helpers
// ============================================================================

function localBroadcast(roomId: string, payload: string, excludeConnectionId?: string): void {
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
}

function localSendToUser(userId: string, payload: string): void {
  const connSet = userToConnections.get(userId);
  if (!connSet) return;

  for (const connId of connSet) {
    const conn = connections.get(connId);
    if (!conn) continue;
    try {
      conn.ws.send(payload);
    } catch {
      // dead conn cleaned up in onClose
    }
  }
}

/** 该用户在本进程有连接时,确保本进程已订阅其 Redis channel。 */
function subscribeUserChannel(userId: string): void {
  const redis = getRedis();
  if (!redis) return;
  const channel = userChannel(userId);
  if (userHandlers.has(channel)) return;

  ensureRedisListener();
  userHandlers.set(channel, (payload: string) => {
    localSendToUser(userId, payload);
  });
  void redis.subscriber.subscribe(channel).catch((err) => {
    log.error("redis.user_subscribe_failed", { userId, error: err });
  });
}

function unsubscribeUserChannel(userId: string): void {
  const redis = getRedis();
  if (!redis) return;
  const channel = userChannel(userId);
  userHandlers.delete(channel);
  void redis.subscriber.unsubscribe(channel).catch(() => {});
}

function subscribeRedis(roomId: string): void {
  ensureRedisListener();
  const redis = getRedis();
  if (!redis) return;

  const channel = roomChannel(roomId);
  roomHandlers.set(channel, (payload: string) => {
    localBroadcast(roomId, payload);
  });
  void redis.subscriber.subscribe(channel).catch((err) => {
    log.error("redis.subscribe_failed", { roomId, error: err });
  });
}

function unsubscribeRedis(roomId: string): void {
  const redis = getRedis();
  if (!redis) return;

  const channel = roomChannel(roomId);
  roomHandlers.delete(channel);
  void redis.subscriber.unsubscribe(channel).catch(() => {});
}

// ============================================================================
// Heartbeat + sweeper —— 双层保活
// ============================================================================
//
// Layer A — 心跳(主防线): 服务端每 25s 给所有连接发 `{type:"ping"}`,
//   客户端立即回 `{type:"pong"}`(由 wsService.handleMessage 处理 → touch)。
//   pong 抵达时 onMessage 调 wsHub.touch 刷新 lastActivityAt。
//
// Layer B — Sweeper(兜底): 即使心跳逻辑失效(代理剥离 / 客户端 bug),
//   sweeper 周期扫描 lastActivityAt > 90s 的连接强制关闭,防止僵尸累积。
//
// 两层共用同一个 lastActivityAt 计时器:任何入站消息(pong / 业务消息)都刷新它。

let sweeperTimer: ReturnType<typeof setInterval> | null = null;
let pingTimer: ReturnType<typeof setInterval> | null = null;

const PING_PAYLOAD: WsServerMessage = { type: "ping" };
const PING_PAYLOAD_JSON = JSON.stringify(PING_PAYLOAD);

function ensureSweeper(): void {
  if (sweeperTimer) return;
  sweeperTimer = setInterval(() => {
    const now = Date.now();
    let killed = 0;
    for (const [, conn] of connections) {
      if (now - conn.lastActivityAt <= STALE_THRESHOLD_MS) continue;
      try {
        conn.ws.close(CLOSE_CODE_STALE, "Stale connection");
      } catch {
        // close failed (already broken),交给 onClose / unregister 兜底
      }
      killed++;
    }
    if (killed > 0) {
      log.warn("sweeper.killed_stale", { killed, totalConnections: connections.size });
    }
  }, SWEEP_INTERVAL_MS);
  if (typeof sweeperTimer.unref === "function") sweeperTimer.unref();

  // 同时启动心跳(只在有连接时启动一次,无连接也保持 timer 静默运行 cheap)
  if (!pingTimer) {
    pingTimer = setInterval(() => {
      if (connections.size === 0) return;
      for (const [, conn] of connections) {
        try {
          conn.ws.send(PING_PAYLOAD_JSON);
        } catch {
          // dead conn,sweeper 会清理
        }
      }
    }, PING_INTERVAL_MS);
    if (typeof pingTimer.unref === "function") pingTimer.unref();
  }
}

function leaveRoom(connectionId: string, roomId: string): void {
  const conn = connections.get(connectionId);
  if (!conn) return;

  conn.rooms.delete(roomId);

  const roomSet = rooms.get(roomId);
  if (roomSet) {
    roomSet.delete(connectionId);
    if (roomSet.size === 0) {
      rooms.delete(roomId);
      unsubscribeRedis(roomId);
    }
  }

  log.debug("room.left", { connectionId, roomId, userId: conn.userId });
}

// ============================================================================
// Public API
// ============================================================================

export const wsHub = {
  /**
   * Register a new WS connection.
   */
  register(connectionId: string, ws: WSContext, userId: string): void {
    connections.set(connectionId, { ws, userId, rooms: new Set(), lastActivityAt: Date.now() });

    let userSet = userToConnections.get(userId);
    if (!userSet) {
      userSet = new Set();
      userToConnections.set(userId, userSet);
      // 本进程首次出现该用户的连接 → 订阅其 Redis channel,接收跨进程推送
      subscribeUserChannel(userId);
    }
    userSet.add(connectionId);

    // 启动 sweeper(全局单次启动,无活动时也 cheap)
    ensureSweeper();

    log.debug("connection.registered", { connectionId, userId });
  },

  /** 记录该连接最近一次活动。由 ws route 的 onMessage 调用,刷新 lastActivityAt。 */
  touch(connectionId: string): void {
    const conn = connections.get(connectionId);
    if (conn) conn.lastActivityAt = Date.now();
  },

  /**
   * Unregister a WS connection and leave all rooms.
   */
  unregister(connectionId: string): void {
    const conn = connections.get(connectionId);
    if (!conn) return;

    for (const roomId of conn.rooms) {
      leaveRoom(connectionId, roomId);
    }

    const userSet = userToConnections.get(conn.userId);
    if (userSet) {
      userSet.delete(connectionId);
      if (userSet.size === 0) {
        userToConnections.delete(conn.userId);
        // 本进程没有该用户的连接了 → 取消 Redis 订阅,释放资源
        unsubscribeUserChannel(conn.userId);
      }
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
      subscribeRedis(roomId);
    }

    log.debug("room.joined", { connectionId, roomId, userId: conn.userId, roomSize: roomSet.size });
  },

  /**
   * Leave a conversation room.
   */
  leave: leaveRoom,

  /**
   * Broadcast a message to all connections in a room.
   *
   * @param roomId
   * @param message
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
    localBroadcast(roomId, payload, excludeConnectionId);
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
   * 推送消息到该用户所有活跃连接(跨多 tab / 多设备)。
   *
   * - 有 Redis:发布到 `zapvol:ws:user:${userId}` channel,所有进程订阅了该 channel
   *   的会触发 localSendToUser,实现跨进程递送。本进程不再额外做本地分发,避免
   *   双重发送。
   * - 无 Redis:直接本地分发(单进程开发模式)。
   */
  sendToUser(userId: string, message: WsServerMessage): void {
    const payload = JSON.stringify(message);

    const redis = getRedis();
    if (redis) {
      void redis.publisher.publish(userChannel(userId), payload).catch((err) => {
        log.error("redis.user_publish_failed", { userId, error: err });
      });
      return;
    }

    localSendToUser(userId, payload);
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
};
