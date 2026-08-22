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

import type { ReceivedMessageInput } from "@aibuddy/common";

import type { RunScope } from "../agent";
import type { Logger } from "@aibuddy/logger";

/**
 * Single source of truth: job name → serializable payload shape.
 *
 * The payload is the **cross-process contract** consumed by the BullMQ worker,
 * which reconstructs all per-job dependencies from these fields (see
 * `apps/server/src/jobs/*`). Adding a job = add one entry here; every enqueue
 * site is then checked against it, and the worker's dispatch table (`worker.ts`)
 * derives its handler signatures from the same map — enqueue and consume can't
 * drift.
 *
 * Inline mode ignores the payload (the `execute` closure already holds live
 * deps), but the shape is still enforced so an inline-only caller (desktop)
 * stays honest about what a BullMQ worker would need to do the same job.
 */
export interface JobPayloadMap {
  /**
   * One task agent turn — the producer half of the stream. The worker (or inline
   * host) rebuilds all deps from these fields and runs `runTaskToStore`, which
   * drains the agent stream into the Redis stream buffer keyed by `taskId`.
   */
  "task.run": {
    taskId: string;
    userId: string;
    body: ReceivedMessageInput;
    /**
     * Per-run scope (e.g. workbench companyId a background enrich run targets). In-memory,
     * JSON-serializable so it survives the Redis hop to the worker; absent for normal runs.
     */
    runScope?: RunScope;
  };
  "credit.consume": {
    userId: string;
    taskId: string;
    messageId: string;
    totalTokens: number;
  };
  "memory.extraction": {
    taskId: string;
    userId: string;
    assistantMessageId: string;
    compactionModelId: string;
    /** BYOK run → re-resolve the user's key for the memory (compaction) model. `userId` here
     * is the workspace owner (always present), so this boolean is the BYOK signal. */
    compactionUseUserKey?: boolean;
  };
  "resource.index": {
    taskId: string;
    userId: string;
    /** The just-completed assistant message — only its search results are indexed. */
    assistantMessageId: string;
  };
}

/** Discriminator over all registered jobs. */
export type JobName = keyof JobPayloadMap;

export interface JobEnqueueOptions {
  /** Dedup key — BullMQ skips if a job with this ID already exists */
  jobId?: string;
  /** Target queue — defaults to per-jobName config in BullMQ impl */
  queue?: "critical" | "llm" | "indexing" | "agent";
}

export interface JobQueue {
  /**
   * `K` ranges over the registered job names; `payload` is pinned to that job's
   * shape via indexed access. The body never inspects `payload` (inline ignores
   * it, BullMQ serializes it opaquely) — the type is a call-site contract, not
   * something the implementation consumes.
   */
  enqueue<K extends JobName>(
    jobName: K,
    payload: JobPayloadMap[K],
    execute: () => Promise<void>,
    options?: JobEnqueueOptions,
  ): void;
}

/**
 * Runs each job in the caller's process, immediately.
 *
 * Every enqueue site passes a real closure, so all job types genuinely execute
 * here — this is a different EXECUTION LOCATION, not a subset of the work. What
 * it does not carry is everything Redis was providing:
 *
 *  - no retries: `attempts` is a BullMQ concept, so a failure is logged and gone
 *  - no durability: a restart loses whatever was in flight
 *  - no isolation: the work runs on the API process's heap and event loop,
 *    competing with HTTP and WebSocket traffic
 *
 * Fine for local development and for deployments with no Redis. Not something a
 * production deployment should reach by accident — see JOB_QUEUE_MODE, where
 * `auto` will silently choose this if Redis is unreachable.
 */
export function createInlineJobQueue(logger?: Logger): JobQueue {
  return {
    enqueue(jobName, _payload, execute) {
      void execute().catch((err) => {
        logger?.error("job.inline_failed", { jobName, error: err });
      });
    },
  };
}
