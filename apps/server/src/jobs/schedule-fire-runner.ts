/**
 * Schedule fire runner — boots a BullMQ Worker that consumes the `scheduling`
 * queue and dispatches `schedule.fire` jobs to the platform-agnostic fire handler.
 *
 * Hosted in the API-server process (NOT the worker process) because firing a
 * schedule needs the full taskOrchestrator stack (db, redis, abortManager,
 * mcpClientManager, etc.) which is already wired here. The dedicated `scheduling`
 * queue isolates this consumer from the regular worker's `llm`/`indexing` traffic.
 */

import { Worker, type Job } from "bullmq";
import type Redis from "ioredis";

import { type ScheduleFireHandler } from "@aibuddy/core";
import { describeError } from "@aibuddy/errors";

import { createLogger } from "@/lib/logger";
import { QUEUE_CONCURRENCY, QUEUE_METRICS_POINTS } from "@/lib/queues";
import { runWithTrace } from "@/lib/trace-context";

const log = createLogger("schedule-fire-runner");

const FIRE_JOB_NAME = "schedule.fire";

export interface ScheduleFirePayload {
  scheduleId: string;
}

export function startScheduleFireRunner(connection: Redis, fireHandler: ScheduleFireHandler): Worker {
  const worker = new Worker(
    "scheduling",
    async (job: Job<ScheduleFirePayload>) => {
      if (job.name !== FIRE_JOB_NAME) {
        log.warn("scheduler.unknown_job", { name: job.name });
        return;
      }
      // OTel span + ALS context so the fire's logs and any agent spans it
      // triggers share one trace id (runs outside any HTTP request).
      await runWithTrace("schedule.fire", { scope: "schedule" }, () => fireHandler(job.data.scheduleId));
    },
    // Concurrency lives in QUEUE_CONCURRENCY so this worker and the capacity
    // the monitoring page reports cannot disagree. This queue is started by
    // its own subsystem rather than worker.ts, which is how the two drifted.
    { connection, concurrency: QUEUE_CONCURRENCY.scheduling, metrics: { maxDataPoints: QUEUE_METRICS_POINTS } },
  );

  worker.on("failed", (job, err) => {
    log.error("scheduler.fire_job_failed", {
      jobId: job?.id,
      scheduleId: job?.data.scheduleId,
      err: describeError(err),
    });
  });

  worker.on("error", (err) => {
    log.error("scheduler.worker_error", { err: describeError(err) });
  });

  log.info("scheduler.fire_runner_started", {});
  return worker;
}
