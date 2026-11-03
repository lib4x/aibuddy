/**
 * Desktop schedule subsystem wiring — counterpart of server's schedule-wiring.ts.
 *
 * Composition:
 *   - SQLite ScheduleRepository
 *   - IntervalScheduler (in-process polling, no Redis)
 *   - ScheduleService (CRUD)
 *   - ScheduleFireHandler with desktop-flavored runAction
 *
 * Desktop runAction (auto-run):
 *   Persists a new task with the prompt as the first user message, then runs the
 *   turn directly in the main process via the injected `runInBackground` (which
 *   drains its own stream). No renderer round-trip — the run completes whether or
 *   not a window is open, and its result shows up in the task list.
 */

import type { ReceivedMessageInput } from "@aibuddy/common";
import {
  createScheduleFireHandler,
  createScheduleService,
  pickScheduleFireTarget,
  type ScheduleFireHandler,
  type Scheduler,
  type ScheduleService,
  type TaskService,
} from "@aibuddy/core";

import type { DesktopDatabase } from "../db";
import { createIntervalScheduler } from "../infra/interval-scheduler";
import { createDesktopLogger } from "../lib/logger";
import { createScheduleRepository } from "../repositories/schedule-repository";

const LOCAL_USER = "local-user";

export interface DesktopScheduleSubsystem {
  service: ScheduleService;
  fireHandler: ScheduleFireHandler;
  scheduler: Scheduler;
  start(): Promise<void>;
  stop(): Promise<void>;
}

export function buildDesktopScheduleSubsystem(
  db: DesktopDatabase,
  taskService: TaskService,
  runInBackground: (taskId: string, body: ReceivedMessageInput) => void,
): DesktopScheduleSubsystem {
  const log = createDesktopLogger("schedule");
  const repo = createScheduleRepository(db);

  // Late-bound fire handler — IntervalScheduler reads it on every tick.
  let fireHandler: ScheduleFireHandler;

  const scheduler = createIntervalScheduler({
    repo,
    getFireHandler: () => fireHandler,
    log,
  });

  const service = createScheduleService(repo, scheduler);

  fireHandler = createScheduleFireHandler({
    repo,
    scheduler,
    log,
    runAction: async (input) => {
      const { targetTaskId, message } = await pickScheduleFireTarget(taskService, input);

      // Run the fired task directly in the main process (fire-and-forget; it drains
      // its own stream). `message` is the UIMessage; wrap it in the ReceivedMessageInput
      // envelope the turn engine expects.
      runInBackground(targetTaskId, { id: message.id, message });
      log.info("schedule.auto_run_dispatched", {
        taskId: targetTaskId,
        scheduleId: input.scheduleId,
        kind: input.kind,
      });

      return { taskId: targetTaskId };
    },
  });

  return {
    service,
    fireHandler,
    scheduler,

    async start() {
      try {
        await service.reconcile();
      } catch (err) {
        log.error("schedule.reconcile_failed", { error: err });
      }
      await scheduler.start();
    },

    async stop() {
      await scheduler.stop();
    },
  };
}

export function getLocalUserId(): string {
  return LOCAL_USER;
}
