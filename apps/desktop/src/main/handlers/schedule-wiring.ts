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
 *   Persists a new task with the prompt as the first user message, then sends a
 *   `schedule:auto-run` event to the renderer. The renderer subscribes once at
 *   startup and dispatches `agent:run` for the new task — completing the loop
 *   without user intervention. If the window is hidden / closed, the task still
 *   exists in the list and can be opened manually.
 */

import type { BrowserWindow } from "electron";

import {
  createScheduleFireHandler,
  createScheduleService,
  resolveScheduleFireTarget,
  type ScheduleFireHandler,
  type Scheduler,
  type ScheduleServiceInstance,
  type TaskServiceInstance,
} from "@zapvol/backend";

import type { DesktopDatabase } from "../db";
import { createIntervalScheduler } from "../infra/interval-scheduler";
import { createDesktopLogger } from "../lib/logger";
import { createScheduleRepository } from "../repositories/schedule-repository";

const LOCAL_USER = "local-user";

export interface DesktopScheduleSubsystem {
  service: ScheduleServiceInstance;
  fireHandler: ScheduleFireHandler;
  scheduler: Scheduler;
  start(): Promise<void>;
  stop(): Promise<void>;
}

export interface ScheduleAutoRunPayload {
  scheduleId: string;
  taskId: string;
  messageId: string;
  prompt: string;
  modelId: string | null;
}

export function buildDesktopScheduleSubsystem(
  db: DesktopDatabase,
  taskService: TaskServiceInstance,
  getWindow: () => BrowserWindow | null,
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

  const service = createScheduleService(repo, scheduler, log);

  fireHandler = createScheduleFireHandler({
    repo,
    scheduler,
    log,
    runAction: async (input) => {
      const { targetTaskId, message } = await resolveScheduleFireTarget(taskService, input);

      // Notify renderer to dispatch agent:run for the target task.
      const win = getWindow();
      if (win && !win.isDestroyed()) {
        const payload: ScheduleAutoRunPayload = {
          scheduleId: input.scheduleId,
          taskId: targetTaskId,
          messageId: message.id,
          prompt: input.prompt,
          modelId: input.modelId,
        };
        win.webContents.send("schedule:auto-run", payload);
        log.info("schedule.auto_run_dispatched", {
          taskId: targetTaskId,
          scheduleId: input.scheduleId,
          kind: input.kind,
        });
      } else {
        log.info("schedule.task_created_no_window", {
          taskId: targetTaskId,
          scheduleId: input.scheduleId,
          kind: input.kind,
        });
      }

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
