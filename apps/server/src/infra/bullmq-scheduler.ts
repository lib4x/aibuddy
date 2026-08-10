/**
 * BullMQ-backed Scheduler — uses BullMQ 5 JobScheduler (`upsertJobScheduler`).
 *
 * Single Redis source coordinates fire dispatch across multiple server instances.
 * Each schedule produces a `schedule.fire` job in the `scheduling` queue at the
 * given cron; its Worker — which runs in the API process, not the worker —
 * picks it up and runs the platform-agnostic fire handler.
 *
 * `start` / `stop` are no-ops because the dispatcher lives inside Redis itself —
 * BullMQ schedulers fire as long as Redis is up and at least one Worker is consuming.
 */

import type { Queue } from "bullmq";

import type { Scheduler } from "@aibuddy/backend";

import { createLogger } from "@/lib/logger";

const log = createLogger("scheduler");

const FIRE_JOB_NAME = "schedule.fire";

export function createBullMQScheduler(schedulingQueue: Queue): Scheduler {
  return {
    async start() {
      // No-op — BullMQ JobScheduler is always running while Redis + worker are up.
    },

    async upsert(scheduleId, cronExpr, timezone) {
      await schedulingQueue.upsertJobScheduler(
        scheduleId,
        { pattern: cronExpr, tz: timezone },
        {
          name: FIRE_JOB_NAME,
          data: { scheduleId },
          opts: {
            attempts: 1,
            removeOnComplete: { count: 100 },
            removeOnFail: { count: 100 },
          },
        },
      );
      log.info("scheduler.upserted", { scheduleId, cronExpr, timezone });
    },

    async cancel(scheduleId) {
      const removed = await schedulingQueue.removeJobScheduler(scheduleId);
      log.info("scheduler.cancelled", { scheduleId, removed });
    },

    async stop() {
      // No-op
    },
  };
}
