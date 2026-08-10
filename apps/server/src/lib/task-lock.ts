/**
 * Distributed task lock — prevents concurrent execution of the same task,
 * and serves as the ground truth signal "is some instance currently running this task?"
 * for the reconciler.
 *
 * Pattern: `SET NX EX 90` to acquire, `SET XX EX 90` to extend (heartbeat).
 * Lock holder must call `extendTaskLock` periodically (every 30s) while the task
 * runs; if the holder dies, the lock auto-expires within 90s and the reconciler
 * will mark the task as zombie.
 *
 * Gracefully degrades to no-op when Redis is unavailable (local dev). In that
 * mode `isTaskLocked` always returns false; the reconciler falls back to
 * timestamp-based zombie detection.
 */

import { createLogger } from "./logger";
import { getRedisClient } from "./redis";

const log = createLogger("task-lock");

const KEY_PREFIX = "aibuddy:task-lock";
/** Lock TTL —— 短到僵尸快被发现,但是 heartbeat 间隔(30s)的 3 倍,丢一两次心跳还能存活。 */
const LOCK_TTL_SEC = 90;

function lockKey(taskId: string): string {
  return `${KEY_PREFIX}:${taskId}`;
}

/**
 * Attempt to acquire an exclusive lock for a task.
 * Returns true if acquired (or Redis unavailable), false if already locked by another instance.
 */
export async function acquireTaskLock(taskId: string): Promise<boolean> {
  const redis = getRedisClient();
  if (!redis) return true; // dev mode without Redis

  const result = await redis.set(lockKey(taskId), "1", "EX", LOCK_TTL_SEC, "NX");
  if (result !== "OK") {
    log.warn("lock.already_held", { taskId });
  }
  return result === "OK";
}

/**
 * Extend an existing lock's TTL —— 心跳续约。
 *
 * 用 `SET XX EX 90` 仅在 key 已存在时刷新 TTL,避免误把"刚被回收的 lock"复活,
 * 也避免死后的进程残留 key 让别人误以为有人在跑。返回 true 表示成功续约,
 * false 表示锁已经不在(进程应该认为自己失去了对该 task 的所有权,优雅退出)。
 */
export async function extendTaskLock(taskId: string): Promise<boolean> {
  const redis = getRedisClient();
  if (!redis) return true; // dev mode

  try {
    const result = await redis.set(lockKey(taskId), "1", "EX", LOCK_TTL_SEC, "XX");
    return result === "OK";
  } catch (error) {
    log.error("lock.extend_failed", { taskId, error });
    return false;
  }
}

/**
 * Check whether a task currently has an active lock —— reconciler 用这个判断 task 是否真的在跑。
 *
 * 注意:无 Redis 时返回 false。reconciler 在该模式下应回退到 updatedAt 时间戳判定。
 */
export async function isTaskLocked(taskId: string): Promise<boolean> {
  const redis = getRedisClient();
  if (!redis) return false; // dev mode → reconciler uses timestamp fallback

  try {
    const exists = await redis.exists(lockKey(taskId));
    return exists === 1;
  } catch (error) {
    log.error("lock.check_failed", { taskId, error });
    // 不确定时保守认为还在跑,避免误清正在运行的 task
    return true;
  }
}

/**
 * Release the task lock. Silently ignores errors.
 */
export async function releaseTaskLock(taskId: string): Promise<void> {
  const redis = getRedisClient();
  if (!redis) return;

  try {
    await redis.del(lockKey(taskId));
  } catch (error) {
    log.error("lock.release_failed", { taskId, error });
  }
}

/** Heartbeat 间隔 —— TTL 的 1/3,丢一次心跳还有 60s 余量。 */
const HEARTBEAT_INTERVAL_MS = 30_000;

/**
 * 启动 lock 心跳:周期性 extend TTL,直到调用返回的 stop 函数。
 *
 * 用法:
 * ```
 * const stopHeartbeat = startLockHeartbeat(taskId);
 * try { ... } finally { stopHeartbeat(); await releaseTaskLock(taskId); }
 * ```
 *
 * 心跳失败(extendTaskLock 返回 false 或抛错)只记日志,不主动停止 ——
 * 由 lock 超时 + reconciler 兜底,避免 Redis 抖动导致的 false negative
 * 误把正在跑的任务杀掉。
 */
export function startLockHeartbeat(taskId: string): () => void {
  const interval = setInterval(async () => {
    const ok = await extendTaskLock(taskId);
    if (!ok) {
      log.warn("lock.heartbeat_lost", { taskId });
    }
  }, HEARTBEAT_INTERVAL_MS);
  if (typeof interval.unref === "function") interval.unref();
  return () => clearInterval(interval);
}
