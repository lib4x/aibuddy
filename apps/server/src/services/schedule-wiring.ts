/**
 * Schedule subsystem wiring — keeps index.ts skinny.
 *
 * Builds:
 *   - ScheduleService (CRUD + Scheduler upsert/cancel sync)
 *   - ScheduleFireHandler (platform-agnostic execution pipeline)
 *   - runAction closure that bridges fire → taskOrchestrator.execute + drain
 *   - BullMQ Worker that consumes the `scheduling` queue
 *
 * Returns null when Redis is unavailable: schedules can still be CRUD'd through
 * a no-op scheduler but won't fire until Redis is configured.
 */

import type { Worker } from "bullmq";

import {
  AppError,
  createScheduleFireHandler,
  createScheduleService,
  resolveScheduleFireTarget,
  type ScheduleFireHandler,
  type Scheduler,
  type ScheduleServiceInstance,
  type TaskServiceInstance,
} from "@zapvol/backend";

import { createLogger } from "@/lib/logger";
import { getQueues } from "@/lib/queues";
import { getRedisClient } from "@/lib/redis";
import { buildSystemAuthUser, drainSseBody } from "@/lib/system-task";
import { wsHub } from "@/lib/ws-hub";
import type { Database } from "@/db";
import { createBullMQScheduler } from "@/infra/bullmq-scheduler";
import { startScheduleFireRunner } from "@/jobs/schedule-fire-runner";
import { createScheduleRepository } from "@/repositories/schedule-repository";
import type { TaskOrchestrator } from "@/services/task-orchestrator";

const log = createLogger("schedule-wiring");

/** Scheduler that no-ops cleanly — used when Redis is absent. */
function createNoopScheduler(): Scheduler {
  return {
    async start() {},
    async upsert(scheduleId) {
      log.warn("scheduler.noop_upsert", { scheduleId }, "Redis not configured; schedule won't fire");
    },
    async cancel() {},
    async stop() {},
  };
}

export interface ScheduleSubsystem {
  service: ScheduleServiceInstance;
  fireHandler: ScheduleFireHandler;
  scheduler: Scheduler;
  /** Boot reconcile + start fire runner. Idempotent. */
  start(): Promise<void>;
  /** Graceful shutdown of the BullMQ Worker. */
  stop(): Promise<void>;
}

interface BuildDeps {
  db: Database;
  taskService: TaskServiceInstance;
  taskOrchestrator: TaskOrchestrator;
  hasQuota?: (userId: string) => Promise<boolean>;
}

export function buildScheduleSubsystem(deps: BuildDeps): ScheduleSubsystem {
  const queues = getQueues();
  const redis = getRedisClient();

  const repo = createScheduleRepository(deps.db);
  const scheduler: Scheduler = queues ? createBullMQScheduler(queues.scheduling) : createNoopScheduler();
  const service = createScheduleService(repo, scheduler, log);

  const fireHandler = createScheduleFireHandler({
    repo,
    scheduler,
    log,
    hasQuota: deps.hasQuota,
    runAction: async (input) => {
      const { targetTaskId, message } = await resolveScheduleFireTarget(deps.taskService, input);
      const stubUser = buildSystemAuthUser(input.userId);

      // 仅 new_task 路径下 task 是新建的;continuation 路径复用 parentTaskId,无需通知。
      if (input.kind === "new_task") {
        wsHub.sendToUser(input.userId, {
          type: "task:event",
          taskId: targetTaskId,
          kind: "created",
        });
      }

      const response = await deps.taskOrchestrator.execute(targetTaskId, stubUser, {
        id: message.id,
        message,
      });

      // fireHandler chains drainPromise → updateRun; no-body case skips that.
      if (!response.body) {
        log.warn("schedule.run_no_body", { taskId: targetTaskId, userId: input.userId });
        return { taskId: targetTaskId };
      }

      const drainPromise = drainSseBody(response.body, log);
      return { taskId: targetTaskId, drainPromise };
    },
  });

  let worker: Worker | null = null;
  let started = false;

  return {
    service,
    fireHandler,
    scheduler,

    async start() {
      if (started) return;
      started = true;

      try {
        await service.reconcile();
      } catch (e) {
        log.error("schedule.reconcile_failed", { error: e instanceof Error ? e.message : String(e) });
      }

      if (queues && redis) {
        worker = startScheduleFireRunner(redis, fireHandler);
      } else {
        log.warn(
          "schedule.subsystem_partial",
          {},
          "Redis not configured; schedules can be created but won't fire automatically",
        );
      }
    },

    async stop() {
      if (worker) {
        await worker.close();
        worker = null;
      }
    },
  };
}

/** Throws if Redis is required but missing — useful for run-now route. */
export function assertSchedulingReady(): void {
  if (!getRedisClient()) {
    throw AppError.validation("Scheduling requires Redis; set REDIS_URL");
  }
}
