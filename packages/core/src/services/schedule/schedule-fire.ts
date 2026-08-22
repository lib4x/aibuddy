/**
 * Platform-agnostic "schedule fired" pipeline.
 *
 * Two exports, both consumed at each platform's schedule-wiring seam:
 *
 *   `createScheduleFireHandler(deps)` → the handler the scheduler calls
 *   per fire. Pipeline:
 *     1. Read schedule by id
 *     2. Skip if not found / not enabled
 *     3. Pre-flight quota check (optional)
 *     4. Invoke `deps.runAction` — the platform-specific orchestration callback
 *     5. markRun with status + nextRunAt + failure count delta
 *     6. Auto-disable when consecutive failures cross threshold
 *   Server wires runAction to taskOrchestrator.execute + drain.
 *   Desktop (future) wires runAction to its in-process orchestrator.
 *
 *   `pickScheduleFireTarget(taskService, input)` → shared helper that
 *   each platform's runAction calls to turn a fire input into a
 *   `{ targetTaskId, message }` pair:
 *     - kind="continuation" → reuse parentTaskId, verify ownership
 *     - kind="new_task"     → create a fresh task, tagged with scheduleId
 *   Each transport then runs the agent its own way.
 */

import type { PlanningMode } from "@aibuddy/common";

import type { Scheduler } from "../../infra/scheduler";
import type { Logger } from "@aibuddy/logger";
import { noopLogger } from "@aibuddy/logger";
import type { ScheduleRepository } from "../../repositories/schedule-repository";
import { computeNextRun } from "../../utils/cron-next";
import type { TaskService } from "../task-service";

export interface ScheduleRunActionInput {
  userId: string;
  prompt: string;
  /** Model + planning the new task binds. null on continuation (parent's binding is reused). */
  modelSlug: string | null;
  modelProvider: string | null;
  planningMode: PlanningMode | null;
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

export interface ScheduleRunActionResult {
  taskId: string;
  /**
   * Promise that resolves when the agent task's stream finishes. Optional —
   * platforms that execute synchronously (or don't expose a drain) can omit
   * it; the run row will just stay in `running` status forever in that case.
   * Server uses `drainSseBody`'s promise here.
   */
  drainPromise?: Promise<void>;
}

export interface ScheduleFireDeps {
  repo: ScheduleRepository;
  scheduler: Scheduler;
  runAction: (input: ScheduleRunActionInput) => Promise<ScheduleRunActionResult>;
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

    const nextRunAt = computeNextRun(row.cronExpr, row.timezone).getTime();

    if (!row.enabled) {
      // Disabled schedules normally don't fire. Reaching here means either
      // BullMQ had a stale entry the toggle/cancel path missed, OR the user
      // clicked Run-now on an already-disabled schedule. Audit the skip so
      // the user sees why nothing happened, then make sure no future fires.
      await deps.repo.markRun(scheduleId, {
        status: "skipped_disabled",
        taskId: null,
        ranAt: Date.now(),
        nextRunAt,
        errorMessage: null,
        failureDelta: "keep",
      });
      log.info("schedule.fire_skipped_disabled", { scheduleId });
      await deps.scheduler.cancel(scheduleId);
      return;
    }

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
      const { taskId, drainPromise } = await deps.runAction({
        userId: row.userId,
        prompt: row.prompt,
        modelSlug: row.modelSlug ?? null,
        modelProvider: row.modelProvider ?? null,
        planningMode: row.planningMode ?? null,
        projectId: row.projectId ?? null,
        scheduleId,
        scheduleName: row.name,
        kind: row.kind,
        parentTaskId: row.parentTaskId ?? null,
      });
      // failureDelta="keep" — actual outcome decided by drain → updateRun.
      const { runId } = await deps.repo.markRun(scheduleId, {
        status: "running",
        taskId,
        ranAt: Date.now(),
        nextRunAt,
        errorMessage: null,
        failureDelta: "keep",
      });
      log.info("schedule.fired", { scheduleId, taskId, runId, kind: row.kind });

      // runsRemaining countdown: decrement on every successful dispatch; auto-disable at 0.
      // Decrementing here (not on terminal success) matches the semantic
      // "runs remaining" = "how many times will this fire" — we already fired.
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

      // No drainPromise → row stays `running` until reconcile() sweeps it.
      if (drainPromise) {
        drainPromise
          .then(() => deps.repo.updateRun(runId, { status: "success", errorMessage: null, failureDelta: "reset" }))
          .catch((err) => {
            const message = err instanceof Error ? err.message : String(err);
            log.error("schedule.run_drain_failed", { scheduleId, runId, taskId, error: message });
            return deps.repo.updateRun(runId, {
              status: "failed",
              errorMessage: truncateError(message),
              failureDelta: "increment",
            });
          })
          .catch((err) => {
            log.error("schedule.update_run_failed", {
              scheduleId,
              runId,
              error: err instanceof Error ? err.message : String(err),
            });
          });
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

export interface ScheduleFireTarget {
  targetTaskId: string;
  message: {
    id: string;
    role: "user";
    parts: [{ type: "text"; text: string }];
    metadata: {
      triggerSource: { kind: "schedule"; scheduleId: string; scheduleName: string };
    };
  };
}

export async function pickScheduleFireTarget(
  taskService: TaskService,
  input: ScheduleRunActionInput,
): Promise<ScheduleFireTarget> {
  const message = {
    id: crypto.randomUUID(),
    role: "user" as const,
    parts: [{ type: "text" as const, text: input.prompt }] as [{ type: "text"; text: string }],
    metadata: {
      triggerSource: {
        kind: "schedule" as const,
        scheduleId: input.scheduleId,
        scheduleName: input.scheduleName,
      },
    },
  };

  if (input.kind === "continuation") {
    if (!input.parentTaskId) {
      throw new Error("continuation schedule fired without parentTaskId");
    }
    // Verify parent still belongs to user; throws if missing → fire-handler records as failed.
    await taskService.get(input.userId, input.parentTaskId);
    return { targetTaskId: input.parentTaskId, message };
  }

  const { task } = await taskService.create(
    input.userId,
    {
      message,
      projectId: input.projectId ?? undefined,
      // Bind the task to the schedule's model + planning — this is what makes a
      // scheduled run actually honor the configured model (task is the carrier).
      modelSlug: input.modelSlug ?? undefined,
      modelProvider: input.modelProvider ?? undefined,
      planningMode: input.planningMode ?? undefined,
    },
    { scheduleId: input.scheduleId },
  );
  return { targetTaskId: task.id, message };
}
