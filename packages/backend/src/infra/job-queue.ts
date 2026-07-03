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

import type { CompactionEngineKind, ModelRef } from "@zapvol/common";

import type { Logger } from "../logger";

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
  "compaction.summarize": {
    taskId: string;
    /** Task owner — present only when ENABLE_BYOK_COMPACTION is on; lets the worker
     * re-resolve the user's provider key. Absent → worker summarizes via gateway. */
    userId?: string;
    assistantId: string;
    /** Parent run's model id — passed through so extraction reuses the same createModel setup. */
    modelId: string;
    contextWindow: number;
    /**
     * Compaction model + its context window (secret-free `ModelRef`, choice A). Single
     * source of truth for the compaction model's identity + window; the worker's summarize sizes
     * its input budget against it. NEVER carries a providerKey (BYOK key routing is
     * re-resolved worker-side).
     */
    compactionModel: ModelRef;
    compactionFallbackModelId?: string;
    /** Which summarize to run on the BullMQ worker. Default `rolling`; `v3` runs the checkpoint driver. */
    engine?: CompactionEngineKind;
  };
  "credit.consume": {
    userId: string;
    taskId: string;
    messageId: string;
    totalTokens: number;
  };
  "memory.extract": {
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
  };
}

/** Discriminator over all registered jobs. */
export type JobName = keyof JobPayloadMap;

export interface JobEnqueueOptions {
  /** Dedup key — BullMQ skips if a job with this ID already exists */
  jobId?: string;
  /** Target queue — defaults to per-jobName config in BullMQ impl */
  queue?: "critical" | "llm" | "indexing";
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
