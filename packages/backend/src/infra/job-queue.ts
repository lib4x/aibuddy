/**
 * Background job queue — abstracts async job dispatch.
 *
 * Server: BullMQ (Redis-backed, persistent, with retry + concurrency control)
 * Desktop: inline execution (fire-and-forget on event loop, same as former DeferTask)
 * Dev without Redis: inline fallback
 *
 * The `enqueue` signature takes BOTH a serializable `payload` AND an `execute` closure.
 * This resolves the fundamental tension:
 * - BullMQ impl: serializes `payload` to Redis, ignores `execute` (worker reconstructs from payload)
 * - Inline impl: calls `execute` directly, ignores `payload`
 */

import type { Logger } from "../logger";

export interface JobEnqueueOptions {
  /** Dedup key — BullMQ skips if a job with this ID already exists */
  jobId?: string;
  /** Target queue — defaults to per-jobName config in BullMQ impl */
  queue?: "critical" | "llm" | "indexing";
}

export interface JobQueue {
  enqueue(
    jobName: string,
    payload: Record<string, unknown>,
    execute: () => Promise<void>,
    options?: JobEnqueueOptions,
  ): void;
}

/** Inline fire-and-forget — equivalent to the former `DeferTask` noop behavior. */
export function createInlineJobQueue(logger?: Logger): JobQueue {
  return {
    enqueue(jobName, _payload, execute) {
      void execute().catch((err) => {
        logger?.error("job.inline_failed", { jobName, error: err });
      });
    },
  };
}
