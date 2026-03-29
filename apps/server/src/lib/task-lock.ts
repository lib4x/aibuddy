/**
 * Distributed task lock — prevents concurrent execution of the same task.
 *
 * Uses Redis SET NX EX pattern. Gracefully degrades to no-op when Redis
 * is not available (local dev).
 */

import { createLogger } from "./logger";
import { getRedisClient } from "./redis";

const log = createLogger("task-lock");

const KEY_PREFIX = "zapvol:task-lock";
const LOCK_TTL_SEC = 300; // 5 minutes

/**
 * Attempt to acquire an exclusive lock for a task.
 * Returns true if acquired (or Redis unavailable), false if already locked.
 */
export async function acquireTaskLock(taskId: string): Promise<boolean> {
  const redis = getRedisClient();
  if (!redis) return true; // No Redis → no locking (dev mode)

  const key = `${KEY_PREFIX}:${taskId}`;
  const result = await redis.set(key, "1", "EX", LOCK_TTL_SEC, "NX");
  if (result !== "OK") {
    log.warn("lock.already_held", { taskId });
  }
  return result === "OK";
}

/**
 * Release the task lock. Silently ignores errors.
 */
export async function releaseTaskLock(taskId: string): Promise<void> {
  const redis = getRedisClient();
  if (!redis) return;

  try {
    await redis.del(`${KEY_PREFIX}:${taskId}`);
  } catch (error) {
    log.error("lock.release_failed", { taskId, error });
  }
}
