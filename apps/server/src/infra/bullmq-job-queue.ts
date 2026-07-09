/**
 * BullMQ job queue — Redis-backed persistent queue with retry, concurrency control, and dedup.
 *
 * Jobs are serialized to Redis by payload; the `execute` closure is ignored here.
 * Worker processes reconstruct service dependencies from the payload IDs.
 */

import type { Queue } from "bullmq";

import type { JobEnqueueOptions, JobName, JobPayloadMap, JobQueue } from "@zapvol/backend";

import { createLogger } from "@/lib/logger";
import type { QueueName } from "@/lib/queues";

const log = createLogger("job-queue");

interface QueueConfig {
  queue: QueueName;
  attempts: number;
  backoff: { type: "exponential" | "fixed"; delay: number };
}

/** Per-job-name defaults — maps job name to queue + retry strategy. Keyed by
 *  `JobName` so a new job in `JobPayloadMap` must declare its queue + retry here. */
const JOB_DEFAULTS: Record<JobName, QueueConfig> = {
  "credit.consume": { queue: "critical", attempts: 5, backoff: { type: "exponential", delay: 1000 } },
  "memory.extraction": { queue: "llm", attempts: 3, backoff: { type: "exponential", delay: 5000 } },
  // decision-log extraction — ordering check throws DeferredSummarizeError
  // when prev turn isn't ready yet; attempts: 5 + exponential backoff gives ~30 min
  // of headroom for the previous turn's job to finish (typical extraction is < 10 s).
  "compaction.summarize": { queue: "llm", attempts: 5, backoff: { type: "exponential", delay: 5000 } },
  "resource.index": { queue: "indexing", attempts: 3, backoff: { type: "fixed", delay: 2000 } },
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
        })
        .catch((err) => {
          log.error("job.enqueue_failed", { jobName, error: err });
        });
    },
  };
}
