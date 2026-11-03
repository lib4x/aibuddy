/**
 * Nudge fire runner — boots a BullMQ Worker on the `nudge` queue and dispatches
 * legacy `chat.nudge.fire` jobs into the durable event-trigger outbox.
 *
 * Hosted in the API-server process (NOT the worker process) because firing a
 * adapter reads the current conversation and publishes a deduplicated event.
 * New chat activity bypasses this queue entirely.
 */

import { Worker, type Job } from "bullmq";
import type Redis from "ioredis";

import { describeError } from "@aibuddy/errors";

import { createLogger } from "@/lib/logger";
import { QUEUE_CONCURRENCY } from "@/lib/queues";
import { runWithTrace } from "@/lib/trace-context";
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
      await runWithTrace("nudge.fire", { scope: "nudge" }, () => service.fire(job.data.conversationId));
    },
    { connection, concurrency: QUEUE_CONCURRENCY.nudge },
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
