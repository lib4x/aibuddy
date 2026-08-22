import type { CreateScheduleInput, Schedule, ScheduleRun, UpdateScheduleInput } from "@aibuddy/common";

import { AppError } from "@aibuddy/errors";
import type { Scheduler } from "../../infra/scheduler";
import { getLogger } from "@aibuddy/logger";
import type { ScheduleRepository } from "../../repositories/schedule-repository";
import { computeNextRun, validateCron } from "../../utils/cron-next";

/**
 * Continuation guardrail defaults.
 *
 * - `totalCap`: hard ceiling on continuations EVER created for one parent task.
 *   Any single task that needs more than 50 wake-ups is almost certainly stuck
 *   in a logic loop the agent isn't escaping; force resolution.
 * - `rateLimit`: detects tight self-scheduling loops where the agent wakes up,
 *   immediately schedules another continuation, repeat. 5 per 5-min is generous
 *   for real workflows (most use cases involve waits ≥ 5 min anyway) but
 *   instantly stops a runaway.
 */
export const DEFAULT_CONTINUATION_GUARDRAILS = {
  totalCap: 50,
  rateLimit: { windowMs: 5 * 60_000, maxInWindow: 5 },
} as const;

export interface ContinuationGuardrails {
  totalCap: number;
  rateLimit: { windowMs: number; maxInWindow: number };
}

const log = getLogger("schedule-service");

/**
 * Public contract of the schedule service — the stable surface both the server
 * and the desktop consume. Authored first; `createScheduleService` must satisfy it.
 */
export interface ScheduleService {
  list(userId: string): Promise<Schedule[]>;
  get(userId: string, id: string): Promise<Schedule>;
  create(userId: string, input: CreateScheduleInput): Promise<Schedule>;
  /** Ergonomic helper for the `wait_and_resume` agent tool — one-shot delayed continuation. */
  createContinuation(input: {
    userId: string;
    parentTaskId: string;
    delaySeconds: number;
    prompt: string;
    timezone: string;
    name?: string;
  }): Promise<Schedule>;
  update(userId: string, id: string, input: UpdateScheduleInput): Promise<Schedule>;
  /** Convenience: flip enabled while recomputing nextRunAt when re-enabling. */
  toggle(userId: string, id: string, enabled: boolean): Promise<Schedule>;
  remove(userId: string, id: string): Promise<void>;
  /** Audit log of fires for a schedule the user owns. */
  listRuns(userId: string, id: string, options?: { limit?: number; offset?: number }): Promise<ScheduleRun[]>;
  /** Server-boot reconciliation: re-upsert enabled schedules + sweep orphan `running` runs. */
  reconcile(): Promise<void>;
}

export function createScheduleService(
  repo: ScheduleRepository,
  scheduler: Scheduler,
  guardrails: ContinuationGuardrails = DEFAULT_CONTINUATION_GUARDRAILS,
): ScheduleService {
  async function assertOwnership(userId: string, id: string): Promise<Schedule> {
    const row = await repo.get(userId, id);
    if (!row) throw AppError.notFound("Schedule not found");
    return row;
  }

  function assertCron(cronExpr: string, timezone: string): void {
    const r = validateCron(cronExpr, timezone);
    if (!r.valid) throw AppError.validation(`Invalid cron expression: ${r.error}`);
  }

  return {
    async list(userId: string): Promise<Schedule[]> {
      return repo.list(userId);
    },

    async get(userId: string, id: string): Promise<Schedule> {
      return assertOwnership(userId, id);
    },

    async create(userId: string, input: CreateScheduleInput): Promise<Schedule> {
      assertCron(input.cronExpr, input.timezone);
      if (input.kind === "continuation" && !input.parentTaskId) {
        throw AppError.validation("continuation schedule requires parentTaskId");
      }
      const nextRunAt = computeNextRun(input.cronExpr, input.timezone).getTime();
      const row = await repo.create({
        userId,
        kind: input.kind ?? "new_task",
        name: input.name,
        prompt: input.prompt,
        modelSlug: input.modelSlug,
        modelProvider: input.modelProvider ?? "platform",
        planningMode: input.planningMode ?? null,
        projectId: input.projectId ?? null,
        parentTaskId: input.parentTaskId ?? null,
        runsRemaining: input.runsRemaining ?? null,
        cronExpr: input.cronExpr,
        cronPreset: input.cronPreset,
        cronPresetData: input.cronPresetData ?? null,
        timezone: input.timezone,
        enabled: input.enabled ?? true,
        nextRunAt,
        failureThreshold: input.failureThreshold ?? null,
      });
      if (row.enabled) {
        await scheduler.upsert(row.id, row.cronExpr, row.timezone);
      }
      log.info("schedule.created", { scheduleId: row.id, userId, kind: row.kind });
      return row;
    },

    /**
     * Ergonomic helper for the `wait_and_resume` agent tool. Encapsulates the
     * cron-shape derivation for a one-shot delayed continuation.
     *
     * `delaySeconds` is rounded up to the next whole minute (cron resolution).
     */
    async createContinuation(input: {
      userId: string;
      parentTaskId: string;
      delaySeconds: number;
      prompt: string;
      timezone: string;
      name?: string;
    }): Promise<Schedule> {
      // Two count queries against the same indexed table — run concurrently.
      // Guardrail 1: hard total cap (slow-burn loop catcher).
      // Guardrail 2: sliding-window rate limit (tight loop catcher).
      const [total, recent] = await Promise.all([
        repo.countContinuations(input.parentTaskId),
        repo.countContinuations(input.parentTaskId, {
          sinceMs: Date.now() - guardrails.rateLimit.windowMs,
        }),
      ]);

      if (total >= guardrails.totalCap) {
        log.warn("schedule.continuation_total_cap", {
          parentTaskId: input.parentTaskId,
          total,
          cap: guardrails.totalCap,
        });
        throw AppError.validation(
          `Continuation cap reached: this task already has ${total} continuations (max ${guardrails.totalCap}). ` +
            `Complete or abort the task instead of scheduling more wake-ups.`,
        );
      }

      if (recent >= guardrails.rateLimit.maxInWindow) {
        log.warn("schedule.continuation_rate_limited", {
          parentTaskId: input.parentTaskId,
          recent,
          windowMs: guardrails.rateLimit.windowMs,
          max: guardrails.rateLimit.maxInWindow,
        });
        throw AppError.validation(
          `Continuation rate-limited: ${recent} continuations in the last ${
            guardrails.rateLimit.windowMs / 60_000
          } minutes (max ${guardrails.rateLimit.maxInWindow}). ` +
            `You're scheduling too many wake-ups in a tight loop. Either do the work synchronously, ` +
            `wait longer between continuations, or call \`complete\` to exit the task.`,
        );
      }

      const at = new Date(Date.now() + Math.max(60, input.delaySeconds) * 1000);
      // Cron pattern that matches the target minute exactly. runsRemaining=1 ensures
      // the schedule auto-disables after the first successful fire (year roll-over
      // never matters because enabled flips false on success).
      const m = at.getUTCMinutes();
      const h = at.getUTCHours();
      const dom = at.getUTCDate();
      const mon = at.getUTCMonth() + 1;
      const cronExpr = `${m} ${h} ${dom} ${mon} *`;

      const row = await repo.create({
        userId: input.userId,
        kind: "continuation",
        name: input.name ?? `Task continuation`,
        prompt: input.prompt,
        // Continuation reuses the parent task's bound model/planning — none stored here.
        modelSlug: null,
        modelProvider: null,
        planningMode: null,
        projectId: null,
        parentTaskId: input.parentTaskId,
        runsRemaining: 1,
        cronExpr,
        cronPreset: "custom",
        cronPresetData: null,
        // Cron computed in UTC above; force tz to UTC so cron-parser doesn't drift.
        timezone: "UTC",
        enabled: true,
        nextRunAt: at.getTime(),
        failureThreshold: 1,
      });
      await scheduler.upsert(row.id, row.cronExpr, row.timezone);
      log.info("schedule.continuation_created", {
        scheduleId: row.id,
        parentTaskId: input.parentTaskId,
        delaySeconds: input.delaySeconds,
        willRunAt: at.toISOString(),
      });
      return row;
    },

    async update(userId: string, id: string, input: UpdateScheduleInput): Promise<Schedule> {
      const current = await assertOwnership(userId, id);
      const cronExpr = input.cronExpr ?? current.cronExpr;
      const timezone = input.timezone ?? current.timezone;
      const cronOrTzChanged = input.cronExpr !== undefined || input.timezone !== undefined;
      if (cronOrTzChanged) assertCron(cronExpr, timezone);

      const nextRunAt = cronOrTzChanged ? computeNextRun(cronExpr, timezone).getTime() : undefined;

      const row = await repo.update(id, {
        ...input,
        nextRunAt,
      });

      if (row.enabled) {
        await scheduler.upsert(row.id, row.cronExpr, row.timezone);
      } else {
        await scheduler.cancel(row.id);
      }
      log.info("schedule.updated", { scheduleId: id, userId });
      return row;
    },

    /** Convenience: flip enabled while recomputing nextRunAt when re-enabling. */
    async toggle(userId: string, id: string, enabled: boolean): Promise<Schedule> {
      const current = await assertOwnership(userId, id);
      if (current.enabled === enabled) return current;

      const nextRunAt = enabled ? computeNextRun(current.cronExpr, current.timezone).getTime() : current.nextRunAt;
      const row = await repo.update(id, { enabled, nextRunAt });

      if (enabled) {
        await scheduler.upsert(row.id, row.cronExpr, row.timezone);
      } else {
        await scheduler.cancel(row.id);
      }
      log.info("schedule.toggled", { scheduleId: id, userId, enabled });
      return row;
    },

    async remove(userId: string, id: string): Promise<void> {
      await assertOwnership(userId, id);
      await scheduler.cancel(id);
      await repo.remove(id);
      log.info("schedule.removed", { scheduleId: id, userId });
    },

    /** Audit log of fires for a schedule the user owns. */
    async listRuns(userId: string, id: string, options?: { limit?: number; offset?: number }) {
      await assertOwnership(userId, id);
      return repo.listRuns(id, options);
    },

    /**
     * Server-boot reconciliation. Two responsibilities:
     *
     *   1. Re-upsert every enabled schedule into the scheduler so cron entries
     *      survive a process restart (BullMQ persists them, but desktop's
     *      in-process scheduler doesn't).
     *
     *   2. Sweep orphan `running` schedule_run rows. These rows were left
     *      behind when the previous process died with a drainPromise still
     *      in flight — nobody will ever call updateRun for them. We flip them
     *      to `failed` with `failureDelta="keep"` so the audit log accurately
     *      reflects "this run did not complete", but a server restart doesn't
     *      bump the schedule's failureCount toward auto-disable.
     */
    async reconcile(): Promise<void> {
      const [rows, orphans] = await Promise.all([repo.findEnabled(), repo.findRunningRuns()]);

      await Promise.all(rows.map((row) => scheduler.upsert(row.id, row.cronExpr, row.timezone)));
      log.info("schedule.reconciled", { count: rows.length });

      if (orphans.length > 0) {
        log.warn("schedule.orphan_runs_swept", { count: orphans.length });
        await Promise.all(
          orphans.map((run) =>
            repo.updateRun(run.id, {
              status: "failed",
              errorMessage: "Server restarted before this run completed",
              failureDelta: "keep",
            }),
          ),
        );
      }
    },
  };
}
