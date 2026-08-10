/**
 * RedisLocker —— 基于 Redis 的 `Locker` 实现，跨节点强制"同一 key 只能有一个 owner"。
 *
 * Acquire：`SET key token EX ttl NX`。成功后返回的 LockHandle 持有 `token` ——
 * 用于证明所有权的随机串。extend / release 都走 Lua CAS 比对 `token`，因此：
 *
 *   - 持有者无法误删别人的锁：如果自己 TTL 到期被别的节点抢走了，原 holder
 *     的 CAS 会发现 token 对不上 → no-op；同时把本地 handle 翻成"已 released"，
 *     后续 extend 直接返回 false，调用方据此知道已经失去所有权。
 *   - extend 也走 CAS，所以"心跳丢失 → 过期 → 被新 holder 抢到"这条路径不会
 *     悄悄把旧 holder 的锁复活成另一个节点的活儿。
 *
 * 退化：`redis` 为 null（dev / desktop）时 acquire 直接成功，返回 in-memory
 * 等价的 handle。单进程语义仍然正确；多进程语义在此模式下本就不存在。
 *
 * 参照 `apps/server/src/lib/task-lock.ts` 的实现思路抽象出来 —— wake-lock 和
 * （未来）其他资源都能复用同一份实现。
 */

import type Redis from "ioredis";

import type { Locker, LockHandle } from "@aibuddy/backend";

import { createLogger } from "@/lib/logger";

const log = createLogger("redis-locker");

/** Lua：value 等于 token 时才 DEL，避免误删别人重新抢到的锁。 */
const RELEASE_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
else
  return 0
end
`;

/** Lua：value 等于 token 时才刷新 TTL，避免心跳意外复活已被抢走的锁。 */
const EXTEND_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("EXPIRE", KEYS[1], ARGV[2])
else
  return 0
end
`;

export interface RedisLockerOptions {
  /**
   * ioredis 实例 —— 复用 `getRedisClient()`。dev / desktop 没有 Redis 时为 null，
   * 此时走文件头部说明的退化路径。
   */
  redis: Redis | null;
  /**
   * 命名空间前缀，会拼到 Redis key 前面。
   * e.g. namespace="wake-lock" + key="conv:abc" → "aibuddy:wake-lock:conv:abc"
   */
  namespace: string;
  /** 默认 TTL（秒）。 */
  defaultTtlSec?: number;
  /** 默认心跳周期（毫秒）。按惯例约为 TTL 的 1/3，丢一两次心跳还能续。 */
  defaultHeartbeatMs?: number;
}

const DEFAULT_TTL_SEC = 90;
const DEFAULT_HEARTBEAT_MS = 30_000;
const KEY_ROOT = "aibuddy";

function makeToken(): string {
  // 这里不需要密码学级强度 —— token 仅用于 owner-CAS 比对，不参与鉴权或加密，
  // Math.random + 时间戳就够防碰撞。
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export function createRedisLocker(options: RedisLockerOptions): Locker {
  const { redis, namespace } = options;
  const defaultTtlSec = options.defaultTtlSec ?? DEFAULT_TTL_SEC;
  const defaultHeartbeatMs = options.defaultHeartbeatMs ?? DEFAULT_HEARTBEAT_MS;

  function redisKey(key: string): string {
    return `${KEY_ROOT}:${namespace}:${key}`;
  }

  if (!redis) {
    return createDegradedLocker({ namespace, defaultTtlSec, defaultHeartbeatMs });
  }

  function makeHandle(key: string, token: string): LockHandle {
    let released = false;
    const rkey = redisKey(key);

    // 闭包内函数 —— 不走 this，避免调用方解构后 this 丢失。
    async function extend(ttlSec?: number): Promise<boolean> {
      if (released) return false;
      try {
        const result = await redis!.eval(EXTEND_SCRIPT, 1, rkey, token, String(ttlSec ?? defaultTtlSec));
        const ok = result === 1;
        // Lua CAS 失败 ⇒ token 已不匹配（被别人抢走或 TTL 过期）⇒ 真的失去所有权。
        if (!ok) released = true;
        return ok;
      } catch (err) {
        log.error("locker.extend_failed", { namespace, key, error: err });
        // Redis 抖动等 infra 错误不翻 released —— 留给 TTL + reconciler 兜底，
        // 避免一次网络抖动就把正在跑的任务标记为"已失去所有权"。
        return false;
      }
    }

    async function release(): Promise<void> {
      if (released) return;
      released = true;
      try {
        await redis!.eval(RELEASE_SCRIPT, 1, rkey, token);
      } catch (err) {
        log.error("locker.release_failed", { namespace, key, error: err });
      }
    }

    function startHeartbeat(intervalMs?: number): () => void {
      const period = intervalMs ?? defaultHeartbeatMs;
      let stopped = false;
      let timer: ReturnType<typeof setTimeout> | null = null;

      // 链式 setTimeout 替代 setInterval：等本次 extend await 完成再排下一次，
      // 慢 Redis 下不会重入；同时拿到 released=true 后能立刻自杀，不再空转。
      const tick = async (): Promise<void> => {
        if (stopped) return;
        const ok = await extend();
        if (stopped) return;
        if (!ok) {
          if (released) {
            // 真的失去所有权（Lua CAS mismatch）—— 心跳已无意义，自杀。
            stopped = true;
            return;
          }
          // 暂时性失败（infra 错误）—— 留着下一拍重试。
          log.warn("locker.heartbeat_lost", { namespace, key });
        }
        timer = setTimeout(tick, period);
        if (typeof timer.unref === "function") timer.unref();
      };

      timer = setTimeout(tick, period);
      if (typeof timer.unref === "function") timer.unref();

      return () => {
        stopped = true;
        if (timer) clearTimeout(timer);
      };
    }

    return { key, extend, release, startHeartbeat };
  }

  return {
    async acquire(key, ttlSec?: number): Promise<LockHandle | null> {
      const rkey = redisKey(key);
      const token = makeToken();
      try {
        const result = await redis.set(rkey, token, "EX", ttlSec ?? defaultTtlSec, "NX");
        if (result !== "OK") return null;
        return makeHandle(key, token);
      } catch (err) {
        log.error("locker.acquire_failed", { namespace, key, error: err });
        // 保守策略：当成"没抢到"，让调用方 skip。reconciler 或下一个事件会重试 ——
        // 比起"抢到却没拿到 handle"导致下游崩溃，宁可短暂错过一次唤醒。
        return null;
      }
    },
    async isHeld(key: string): Promise<boolean> {
      const rkey = redisKey(key);
      try {
        return (await redis.exists(rkey)) === 1;
      } catch (err) {
        log.error("locker.is_held_failed", { namespace, key, error: err });
        // 不确定时假定锁还在 —— 避免误把正在跑的 holder 当成已退出。
        return true;
      }
    },
  };
}

/**
 * 退化路径：没有 Redis 时回退到 in-memory 等价实现，调用方不必判分支。
 * 实现是 `@aibuddy/backend` 的 `createInMemoryLocker` 的精简克隆 —— 没直接复用
 * 是为了让日志里能统一带上 namespace 前缀，便于排查。
 */
function createDegradedLocker(opts: { namespace: string; defaultTtlSec: number; defaultHeartbeatMs: number }): Locker {
  const entries = new Map<string, { token: string; expiresAt: number }>();

  function isAlive(now: number, expiresAt: number): boolean {
    return expiresAt > now;
  }

  function tryReap(key: string, now: number): void {
    const entry = entries.get(key);
    if (entry && !isAlive(now, entry.expiresAt)) entries.delete(key);
  }

  function makeHandle(key: string, token: string): LockHandle {
    let released = false;

    async function extend(ttlSec?: number): Promise<boolean> {
      if (released) return false;
      const now = Date.now();
      const entry = entries.get(key);
      if (!entry || entry.token !== token || !isAlive(now, entry.expiresAt)) {
        released = true;
        return false;
      }
      entry.expiresAt = now + (ttlSec ?? opts.defaultTtlSec) * 1000;
      return true;
    }

    async function release(): Promise<void> {
      if (released) return;
      released = true;
      const entry = entries.get(key);
      if (entry && entry.token === token) entries.delete(key);
    }

    function startHeartbeat(intervalMs?: number): () => void {
      const period = intervalMs ?? opts.defaultHeartbeatMs;
      let stopped = false;
      let timer: ReturnType<typeof setTimeout> | null = null;

      const tick = async (): Promise<void> => {
        if (stopped) return;
        const ok = await extend();
        if (stopped) return;
        if (!ok) {
          if (released) {
            stopped = true;
            return;
          }
          log.warn("locker.heartbeat_lost", { namespace: opts.namespace, key });
        }
        timer = setTimeout(tick, period);
        if (typeof timer.unref === "function") timer.unref();
      };

      timer = setTimeout(tick, period);
      if (typeof timer.unref === "function") timer.unref();

      return () => {
        stopped = true;
        if (timer) clearTimeout(timer);
      };
    }

    return { key, extend, release, startHeartbeat };
  }

  return {
    async acquire(key, ttlSec?: number): Promise<LockHandle | null> {
      const now = Date.now();
      tryReap(key, now);
      if (entries.has(key)) return null;
      const token = makeToken();
      entries.set(key, { token, expiresAt: now + (ttlSec ?? opts.defaultTtlSec) * 1000 });
      return makeHandle(key, token);
    },
    async isHeld(key: string): Promise<boolean> {
      const now = Date.now();
      tryReap(key, now);
      return entries.has(key);
    },
  };
}
