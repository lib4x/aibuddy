/**
 * Nudge fire runner — boots a BullMQ Worker on the `nudge` queue and dispatches
 * `chat.nudge.fire` jobs to the platform-agnostic nudge execution service.
 *
 * Hosted in the API-server process (NOT the worker process) because firing a
 * nudge needs the full chat execution stack (db, agent service, wsHub) which
 * is already wired here. Mirrors the schedule-fire-runner pattern.
 */

import { Worker, type Job } from "bullmq";
import type Redis from "ioredis";

import { describeError } from "@zapvol/backend";

import { createLogger } from "@/lib/logger";
import { QUEUE_CONCURRENCY, QUEUE_METRICS_POINTS } from "@/lib/queues";
import { RequestContext } from "@/lib/request-context";
import type { NudgeExecutionService } from "@/services/nudge-execution-service";

const log = createLogger("nudge-fire-runner");

const FIRE_JOB_NAME = "chat.nudge.fire";

export interface NudgeFirePayload {
  conversationId: string;
}

export function startNudgeFireRunner(connection: Redis, service: NudgeExecutionService): Worker {
  const worker = new Worker(
    "nudge",
    async (job: Job<NudgeFirePayload>) => {
      if (job.name !== FIRE_JOB_NAME) {
        log.warn("nudge.unknown_job", { name: job.name });
        return;
      }
      await RequestContext.run({ traceId: RequestContext.newTraceId(), scope: "nudge" }, () =>
        service.fire(job.data.conversationId),
      );
    },
    // Concurrency lives in QUEUE_CONCURRENCY so this worker and the capacity
    // the monitoring page reports cannot disagree. This queue is started by
    // its own subsystem rather than worker.ts, which is how the two drifted.
    { connection, concurrency: QUEUE_CONCURRENCY.nudge, metrics: { maxDataPoints: QUEUE_METRICS_POINTS } },
  );

  worker.on("failed", (job, err) => {
    log.error("nudge.fire_job_failed", {
      jobId: job?.id,
      conversationId: job?.data.conversationId,
      err: describeError(err),
    });
  });

  worker.on("error", (err) => {
    log.error("nudge.worker_error", { err: describeError(err) });
  });

  log.info("nudge.fire_runner_started", {});
  return worker;
}
