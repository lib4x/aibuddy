/**
 * Job processor: task.run
 *
 * The producer half of a task turn, run in the worker process (true background).
 * Rebuilds the task-run deps from the worker's own db + a BullMQ job queue (so
 * the sub-jobs it enqueues — credit / resource / memory — also go to Redis), then
 * drains the agent stream into the Redis stream buffer via `runTaskToStore`.
 *
 * attempts: 1 (see JOB_DEFAULTS) — a half-completed turn must never be re-run.
 */

import type { Job } from "bullmq";

import type { JobPayloadMap } from "@aibuddy/backend";
import { createInlineJobQueue } from "@aibuddy/backend";

import { createLogger, logger } from "@/lib/logger";
import { getQueues } from "@/lib/queues";
import { db } from "@/db";
import { createBullMQJobQueue } from "@/infra/bullmq-job-queue";
import { buildTaskRunDeps, runTaskToStore } from "@/services/task-runner";

const log = createLogger("job:task-run");

// Sub-jobs (credit / resource / memory) enqueued during finalize go to BullMQ in
// the worker; fall back to inline only if Redis is somehow absent (shouldn't be,
// the worker requires REDIS_URL).
const queues = getQueues();
const jobQueue = queues ? createBullMQJobQueue(queues) : createInlineJobQueue(logger);

// Deps built once per worker process. `buildTaskRunDeps` also wires the schedule
// service from the worker's own Redis, so worker-run tasks expose `wait_and_resume`
// just like the API — no separate binding needed.
const deps = buildTaskRunDeps(db, jobQueue);

/** Derived from the single source of truth in `@aibuddy/backend`'s `JobPayloadMap`. */
export type TaskRunPayload = JobPayloadMap["task.run"];

export async function runTask(job: Job<TaskRunPayload>): Promise<void> {
  const { taskId, userId } = job.data;
  log.info("task.run_started", { taskId, userId, jobId: job.id });
  await runTaskToStore(deps, job.data);
  log.info("task.run_finished", { taskId, jobId: job.id });
}
