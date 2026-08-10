/**
 * 共享的 wake Locker —— 跨节点互斥原语，给两条 wake 路径用：
 *   - `chatExecution.wake()`         key = `conv:<convId>`
 *   - `team-execution.wakeMember()`  key = `member:<memberId>`
 *
 * 进程内单例，两条路径共享同一份 Redis 锁状态。namespace `wake-lock` 让它跟
 * `task-lock` 在 Redis key 层就分开。
 *
 * 退化：REDIS_URL 没设时，`createRedisLocker` 直接返回 in-process 等价实现 ——
 * dev / desktop 下只有一个进程，chat-execution 和 team-execution 自己进程内
 * 的 `activeStreams` Map 已经做了进程内序列化，无需 Redis。
 */

import type { Locker } from "@aibuddy/backend";

import { createRedisLocker } from "@/infra/redis-locker";

import { getRedisClient } from "./redis";

let instance: Locker | null = null;

/**
 * TTL 90 秒、心跳 30 秒 —— 对齐 task-lock 的节奏。
 * 一轮 chat / member 通常几十秒，给了 3 次心跳的余量来扛慢 tool call / LLM 流，
 * TTL 到点前总能续上。
 */
const DEFAULT_TTL_SEC = 90;
const DEFAULT_HEARTBEAT_MS = 30_000;

export function getWakeLocker(): Locker {
  if (!instance) {
    instance = createRedisLocker({
      redis: getRedisClient(),
      namespace: "wake-lock",
      defaultTtlSec: DEFAULT_TTL_SEC,
      defaultHeartbeatMs: DEFAULT_HEARTBEAT_MS,
    });
  }
  return instance;
}
