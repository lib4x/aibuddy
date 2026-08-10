/**
 * Cross-process abort bus — Redis pub/sub.
 *
 * When a task agent runs in a BullMQ worker (Phase 4), the in-process
 * `abortManager` in the API cannot reach the worker's AbortController. This bus
 * bridges the gap: the API publishes an abort on `aibuddy:abort:{taskId}`, and the
 * process actually running that task (worker, or the API itself in inline mode)
 * has subscribed and aborts its controller.
 *
 * No Redis → subscribe/publish are no-ops; the no-Redis path aborts purely via
 * the in-process `abortManager`.
 *
 * At most one active run per task (guaranteed by the task lock), so one callback
 * per channel is sufficient — no ref counting.
 */

import { createLogger } from "./logger";
import { getRedisClients } from "./redis";

const log = createLogger("abort-bus");

const CHANNEL_PREFIX = "aibuddy:abort:";

const dispatch = new Map<string, () => void>();
let listenerInstalled = false;

function ensureListener(): void {
  const redis = getRedisClients();
  if (!redis || listenerInstalled) return;
  listenerInstalled = true;
  redis.subscriber.on("message", (channel: string) => {
    dispatch.get(channel)?.();
  });
}

/** Subscribe to aborts for one task. Returns an unsubscribe fn. No-op without Redis. */
export function subscribeAbort(taskId: string, onAbort: () => void): () => void {
  const redis = getRedisClients();
  if (!redis) return () => {};

  ensureListener();
  const channel = CHANNEL_PREFIX + taskId;
  dispatch.set(channel, onAbort);
  void redis.subscriber.subscribe(channel).catch((error) => log.error("abort.subscribe_failed", { taskId, error }));

  return () => {
    dispatch.delete(channel);
    void redis.subscriber.unsubscribe(channel).catch(() => {});
  };
}

const FLAG_PREFIX = "aibuddy:aborted:";
const FLAG_TTL_SEC = 120;

/**
 * Signal an abort for one task: a DURABLE Redis flag PLUS the live pub/sub.
 *
 * The flag is essential: the run is enqueued and the worker only installs
 * `subscribeAbort` partway through startup, so a Stop pressed before then would
 * be dropped by fire-and-forget pub/sub. The run checks the flag right after
 * subscribing (see `isAbortRequested`) to catch that pre-subscribe window; the
 * pub/sub covers a Stop pressed once the run is already subscribed.
 */
export async function publishAbort(taskId: string): Promise<void> {
  const redis = getRedisClients();
  if (!redis) return;
  try {
    await redis.publisher.set(FLAG_PREFIX + taskId, "1", "EX", FLAG_TTL_SEC);
  } catch (error) {
    log.error("abort.flag_set_failed", { taskId, error });
  }
  void redis.publisher
    .publish(CHANNEL_PREFIX + taskId, "1")
    .catch((error) => log.error("abort.publish_failed", { taskId, error }));
}

/** Was an abort requested (durable flag)? Checked at run start to cover the pre-subscribe window. */
export async function isAbortRequested(taskId: string): Promise<boolean> {
  const redis = getRedisClients();
  if (!redis) return false;
  try {
    return (await redis.publisher.exists(FLAG_PREFIX + taskId)) === 1;
  } catch {
    return false;
  }
}

/** Drop the durable abort flag at turn start so a prior turn's Stop can't kill a new run. */
export async function clearAbortRequest(taskId: string): Promise<void> {
  const redis = getRedisClients();
  if (!redis) return;
  try {
    await redis.publisher.del(FLAG_PREFIX + taskId);
  } catch {
    /* best-effort */
  }
}
