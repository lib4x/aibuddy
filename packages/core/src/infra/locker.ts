/**
 * Locker —— 通用的"同一 key 同时只有一个 owner"原语。
 *
 * 使用模式：调用方 `acquire(key)`，成功拿到 `LockHandle`，handle 上有
 * `extend` / `release` / `startHeartbeat`。其他人在当前 handle release（或 TTL
 * 过期）之前 acquire 都返回 `null`。
 *
 * 为什么用 handle 而不是 `acquire/release(key)` 这种成对函数：
 *   - 结构上隔离所有权 —— 调用方拿不到别人的 handle，结构上消除"误 release 别人的锁"。
 *   - Redis 实现里 acquire 时会生成 random token 存进 value，release / extend
 *     都走 Lua CAS 校验 token；token 就藏在 handle 里，对外不可见。
 *
 *   In-process（默认） —— 本文件的 `createInMemoryLocker()`
 *                         单节点部署、desktop、tests 都走这条。
 *   Cross-process     —— `apps/server/src/infra/redis-locker.ts` 的 `createRedisLocker(...)`
 *                         多节点部署；SET NX EX + Lua CAS。
 *
 * 退化策略：没有 Redis 的环境（dev / desktop）下，InMemory 实现就是正确的 ——
 * 反正只有一个进程。Redis 实现自己在 `redis=null` 时也会返回一个 InMemory 等价
 * 的 handle，所以调用方不需要分支判断有没有 Redis。
 */

import type { Logger } from "@aibuddy/logger";

export interface LockHandle {
  /** 锁的 key —— 仅供日志识别，业务无关。 */
  readonly key: string;
  /**
   * 刷新 TTL。返回 false 表示锁已不在我手上（过期或被抢）。
   * 调用方应把 false 当成"我失去所有权了，优雅退出"，不要重试。
   */
  extend(ttlSec?: number): Promise<boolean>;
  /** 释放锁。幂等 —— 多次调用安全。 */
  release(): Promise<void>;
  /**
   * 启动后台周期 `extend` 续约。返回一个 stop 函数用于停止心跳。
   * 心跳失败只记日志，不主动停 —— Redis 抖动不应该杀掉正在跑的任务，
   * TTL 已经被设计成能扛住几次错过的心跳。
   */
  startHeartbeat(intervalMs?: number): () => void;
}

export interface Locker {
  /**
   * 抢占 `key`。成功返回 `LockHandle`，已经被别人占用返回 `null`。
   * 不传 `ttlSec` 时用 Locker 构造时配置的默认值。
   */
  acquire(key: string, ttlSec?: number): Promise<LockHandle | null>;
  /**
   * 查询 `key` 当前是否被锁。reconciler 用它作为"还有人在跑"的存活信号。
   * 不会 acquire。
   */
  isHeld(key: string): Promise<boolean>;
}

export interface InMemoryLockerOptions {
  /** 默认 TTL（秒）—— 调用方不传时用这个。 */
  defaultTtlSec?: number;
  /** 默认心跳周期（毫秒）。 */
  defaultHeartbeatMs?: number;
  /** 可选 logger，用于打印心跳失败。 */
  logger?: Logger;
}

const DEFAULT_TTL_SEC = 90;
const DEFAULT_HEARTBEAT_MS = 30_000;

interface InMemoryEntry {
  /** 过期时间戳（ms），未续约时到点失效。 */
  expiresAt: number;
  /** Random token —— 只有 holder 能 extend / release，对齐 Redis 版的 token CAS。 */
  token: string;
}

/**
 * 进程内 Locker，基于 Map。单节点部署下完全正确。
 *
 * 严格遵守 TTL：过期 entry 视为已 release，避免"忘记 release"或测试里崩溃后
 * 把 key 永久卡死。清理是惰性的 —— 访问时才检查过期。
 */
export function createInMemoryLocker(opts: InMemoryLockerOptions = {}): Locker {
  const defaultTtlSec = opts.defaultTtlSec ?? DEFAULT_TTL_SEC;
  const defaultHeartbeatMs = opts.defaultHeartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  const log = opts.logger;

  const entries = new Map<string, InMemoryEntry>();

  function isAlive(entry: InMemoryEntry, now: number): boolean {
    return entry.expiresAt > now;
  }

  function tryReap(key: string, now: number): void {
    const entry = entries.get(key);
    if (entry && !isAlive(entry, now)) entries.delete(key);
  }

  function makeHandle(key: string, token: string): LockHandle {
    let released = false;

    // 闭包内函数 —— 不走 this，避免调用方解构后 this 丢失。
    async function extend(ttlSec?: number): Promise<boolean> {
      if (released) return false;
      const now = Date.now();
      const entry = entries.get(key);
      if (!entry || entry.token !== token || !isAlive(entry, now)) {
        // 失去所有权 —— 要么 TTL 过期，要么被别人抢走了。
        released = true;
        return false;
      }
      entry.expiresAt = now + (ttlSec ?? defaultTtlSec) * 1000;
      return true;
    }

    async function release(): Promise<void> {
      if (released) return;
      released = true;
      const entry = entries.get(key);
      if (entry && entry.token === token) entries.delete(key);
    }

    function startHeartbeat(intervalMs?: number): () => void {
      const period = intervalMs ?? defaultHeartbeatMs;
      let stopped = false;
      let timer: ReturnType<typeof setTimeout> | null = null;

      // 链式 setTimeout 而不是 setInterval：等本次 extend 完成再排下一次，
      // 慢 Redis 时不会触发重入；同时也能在拿到 released=true 后立刻自杀。
      const tick = async (): Promise<void> => {
        if (stopped) return;
        const ok = await extend();
        if (stopped) return;
        if (!ok) {
          if (released) {
            // 真的失去所有权（TTL / token 不匹配）—— 心跳已无意义，自杀。
            stopped = true;
            return;
          }
          // 暂时性失败（Redis 抖动等）—— 留着重试。
          log?.warn("locker.heartbeat_lost", { key });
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

      const token = Math.random().toString(36).slice(2) + Date.now().toString(36);
      entries.set(key, { token, expiresAt: now + (ttlSec ?? defaultTtlSec) * 1000 });
      return makeHandle(key, token);
    },

    async isHeld(key: string): Promise<boolean> {
      const now = Date.now();
      tryReap(key, now);
      return entries.has(key);
    },
  };
}
