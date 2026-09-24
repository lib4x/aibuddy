/**
 * BullMQ job queue — Redis-backed persistent queue with retry, concurrency control, and dedup.
 *
 * Jobs are serialized to Redis by payload; the `execute` closure is ignored here.
 * Worker processes reconstruct service dependencies from the payload IDs.
 */

import type { KeepJobs, Queue } from "bullmq";

import type { JobEnqueueOptions, JobName, JobPayloadMap, JobQueue } from "@aibuddy/core";

import { createLogger } from "@/lib/logger";
import type { QueueName } from "@/lib/queues";

const log = createLogger("job-queue");

interface QueueConfig {
  queue: QueueName;
  attempts: number;
  backoff: { type: "exponential" | "fixed"; delay: number };
  /** Retention overrides. Omit to take the defaults below. */
  removeOnComplete?: KeepJobs;
  removeOnFail?: KeepJobs;
}

// ── Retention ──
//
// Without these, finished jobs accumulate in Redis forever, each holding its
// full payload. `count` is what actually bounds memory: BullMQ has no background
// eviction timer and only trims when another job of the same kind finishes, so an
// `age` bound alone lets a quiet queue keep everything indefinitely. `age` is
// still useful on top — it drops stale entries once traffic resumes.
//
// Completed jobs are kept only long enough to answer "did that run?"; failed
// jobs are kept far longer because they are the ones someone triages and retries
// from the monitoring page.
//
// Note this also defines what the monitoring page's "completed" number means:
// retained jobs, not a lifetime total.
const KEEP_COMPLETED: KeepJobs = { age: 60 * 60, count: 500 };
const KEEP_FAILED: KeepJobs = { age: 7 * 24 * 60 * 60, count: 1000 };

/** Per-job-name defaults — maps job name to queue + retry strategy. Keyed by
 *  `JobName` so a new job in `JobPayloadMap` must declare its queue + retry here. */
const JOB_DEFAULTS: Record<JobName, QueueConfig> = {
  // attempts: 1 — an agent run must never auto-retry (re-running a half-completed
  // turn double-spends credits + duplicates side effects). A crashed run is left
  // to task-reconciliation, not BullMQ retry.
  // Lower retention than the defaults: an agent payload carries task context, so
  // these rows are far larger than the other queues' and dominate Redis memory.
  "task.run": {
    queue: "agent",
    attempts: 1,
    backoff: { type: "fixed", delay: 0 },
    removeOnComplete: { age: 60 * 60, count: 100 },
    removeOnFail: { age: 7 * 24 * 60 * 60, count: 200 },
  },
  "credit.consume": { queue: "critical", attempts: 5, backoff: { type: "exponential", delay: 1000 } },
  "memory.extraction": { queue: "llm", attempts: 3, backoff: { type: "exponential", delay: 5000 } },
  "resource.index": { queue: "indexing", attempts: 3, backoff: { type: "fixed", delay: 2000 } },
  // attempts: 1 — runConversion never throws (a failure lands the doc in `failed`,
  // retried explicitly from the library), so a BullMQ retry would only be a no-op.
  "knowledge.convert": { queue: "indexing", attempts: 1, backoff: { type: "fixed", delay: 0 } },
};

export function createBullMQJobQueue(queues: Record<QueueName, Queue>): JobQueue {
  return {
    enqueue<K extends JobName>(
      jobName: K,
      payload: JobPayloadMap[K],
      _execute: () => Promise<void>,
      options?: JobEnqueueOptions,
    ) {
      const config = JOB_DEFAULTS[jobName];
      const queueName = options?.queue ?? config?.queue ?? "indexing";
      const queue = queues[queueName];

      void queue
        .add(jobName, payload, {
          jobId: options?.jobId,
          attempts: config?.attempts ?? 3,
          backoff: config?.backoff,
          removeOnComplete: config?.removeOnComplete ?? KEEP_COMPLETED,
          removeOnFail: config?.removeOnFail ?? KEEP_FAILED,
        })
        .catch((err) => {
          log.error("job.enqueue_failed", { jobName, error: err });
        });
    },
  };
}
