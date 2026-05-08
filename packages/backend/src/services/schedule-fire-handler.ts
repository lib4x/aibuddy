/**
 * Platform-agnostic schedule fire handler.
 *
 * Pipeline:
 *   1. Read schedule by id
 *   2. Skip if not found / not enabled
 *   3. Pre-flight quota check (optional)
 *   4. Invoke runAction — the platform-specific orchestration callback
 *   5. markRun with status + nextRunAt + failure count delta
 *   6. Auto-disable when consecutive failures cross threshold
 *
 * Server wires runAction to taskOrchestrator.execute + drain.
 * Desktop (future) wires runAction to its in-process orchestrator.
 */

import type { Scheduler } from "../infra/scheduler";
import type { Logger } from "../logger";
import { noopLogger } from "../logger";
import type { ScheduleRepository } from "../repositories/schedule-repository";
import { computeNextRun } from "../utils/cron-next";

export interface ScheduleRunActionInput {
  userId: string;
  agentId: string;
  prompt: string;
  modelId: string | null;
  projectId: string | null;
  /** For audit / linkage on the persisted task */
  scheduleId: string;
  /** Schedule name — embed in message metadata so UI can tag the task. */
  scheduleName: string;
  /** "new_task" → create a new task; "continuation" → resume parentTaskId */
  kind: "new_task" | "continuation";
  /** Required when kind=continuation. */
  parentTaskId: string | null;
}

export interface ScheduleFireDeps {
  repo: ScheduleRepository;
  scheduler: Scheduler;
  runAction: (input: ScheduleRunActionInput) => Promise<{ taskId: string }>;
  /** Returns false → skip this fire with status "skipped_quota" (no failure count bump). */
  hasQuota?: (userId: string) => Promise<boolean>;
  /** Auto-disable threshold for consecutive failures. Default 5. */
  failureThreshold?: number;
  log?: Logger;
}

export type ScheduleFireHandler = (scheduleId: string) => Promise<void>;

export function createScheduleFireHandler(deps: ScheduleFireDeps): ScheduleFireHandler {
  const log = deps.log ?? noopLogger;
  const defaultThreshold = deps.failureThreshold ?? 5;

  return async function fire(scheduleId: string): Promise<void> {
    const row = await deps.repo.findById(scheduleId);
    if (!row) {
      log.warn("schedule.fire_missing", { scheduleId });
      // Stale BullMQ scheduler entry — cancel so it stops firing.
      await deps.scheduler.cancel(scheduleId);
      return;
    }

    if (!row.enabled) {
      log.info("schedule.fire_skipped_disabled", { scheduleId });
      await deps.scheduler.cancel(scheduleId);
      return;
    }

    const nextRunAt = computeNextRun(row.cronExpr, row.timezone).getTime();

    if (deps.hasQuota) {
      const ok = await deps.hasQuota(row.userId);
      if (!ok) {
        await deps.repo.markRun(scheduleId, {
          status: "skipped_quota",
          taskId: null,
          ranAt: Date.now(),
          nextRunAt,
          errorMessage: null,
          failureDelta: "keep",
        });
        log.info("schedule.fire_skipped_quota", { scheduleId, userId: row.userId });
        return;
      }
    }

    try {
      const { taskId } = await deps.runAction({
        userId: row.userId,
        agentId: row.agentId,
        prompt: row.prompt,
        modelId: row.modelId ?? null,
        projectId: row.projectId ?? null,
        scheduleId,
        scheduleName: row.name,
        kind: row.kind,
        parentTaskId: row.parentTaskId ?? null,
      });
      await deps.repo.markRun(scheduleId, {
        status: "success",
        taskId,
        ranAt: Date.now(),
        nextRunAt,
        errorMessage: null,
        failureDelta: "reset",
      });
      log.info("schedule.fired", { scheduleId, taskId, kind: row.kind });

      // runsRemaining countdown: decrement on every successful run; auto-disable at 0.
      if (row.runsRemaining != null) {
        const newRemaining = row.runsRemaining - 1;
        if (newRemaining <= 0) {
          await deps.repo.update(scheduleId, { enabled: false, runsRemaining: 0 });
          await deps.scheduler.cancel(scheduleId);
          log.info("schedule.runs_exhausted", { scheduleId });
        } else {
          await deps.repo.update(scheduleId, { runsRemaining: newRemaining });
        }
      }
    } catch (err) {
      const newFailureCount = row.failureCount + 1;
      const message = err instanceof Error ? err.message : String(err);
      await deps.repo.markRun(scheduleId, {
        status: "failed",
        taskId: null,
        ranAt: Date.now(),
        nextRunAt,
        errorMessage: truncateError(message),
        failureDelta: "increment",
      });
      log.error("schedule.fire_failed", {
        scheduleId,
        userId: row.userId,
        failureCount: newFailureCount,
        error: message,
      });

      const effectiveThreshold = row.failureThreshold ?? defaultThreshold;
      if (newFailureCount >= effectiveThreshold) {
        await deps.repo.update(scheduleId, { enabled: false });
        await deps.scheduler.cancel(scheduleId);
        log.warn("schedule.auto_disabled", {
          scheduleId,
          threshold: effectiveThreshold,
          failureCount: newFailureCount,
        });
      }
    }
  };
}

const ERROR_MAX_LEN = 500;

function truncateError(msg: string): string {
  if (msg.length <= ERROR_MAX_LEN) return msg;
  return msg.slice(0, ERROR_MAX_LEN) + "…";
}
