/**
 * IntervalScheduler — desktop in-process polling scheduler.
 *
 * Replacement for BullMQ on desktop where Redis is absent. Every TICK_MS the
 * tick reads `repo.findDue(now)` and invokes the fire handler for each due
 * schedule. nextRunAt is stored in DB by the fire handler (via repo.markRun),
 * so polling resumes correctly after app restart.
 *
 * `upsert` / `cancel` are partial no-ops here: the SQLite repo is the trigger
 * source. They still exist to satisfy the Scheduler contract — service layer
 * calls them after a row mutation, but no background dispatcher needs hooking.
 *
 * Limitations vs BullMQ:
 *   - Polling resolution = TICK_MS (default 30s). A schedule due at T may fire
 *     at T + 0..TICK_MS.
 *   - No cross-instance dedup — desktop is single-instance by definition.
 *   - Sleep / hibernation: tick stops while the OS suspends the Electron
 *     process; resumes on wake. Past-due schedules fire on first tick after
 *     resume. This is acceptable for the desktop UX (vs spamming N missed
 *     fires we'd need explicit catch-up logic).
 */

import type { ScheduleFireHandler, Scheduler, ScheduleRepository } from "@aibuddy/core";
import type { Logger } from "@aibuddy/logger";

const TICK_MS = 30_000;
const TICK_BATCH = 20;

export interface IntervalSchedulerDeps {
  repo: ScheduleRepository;
  /** Late-bound: handler is wired after scheduler construction (circular dep). */
  getFireHandler: () => ScheduleFireHandler;
  log: Logger;
  /** Override for tests. */
  tickMs?: number;
}

export function createIntervalScheduler(deps: IntervalSchedulerDeps): Scheduler {
  const tickMs = deps.tickMs ?? TICK_MS;
  let timer: NodeJS.Timeout | null = null;
  let running = false;
  let stopped = false;

  async function tick(): Promise<void> {
    if (running || stopped) return;
    running = true;
    try {
      const due = await deps.repo.findDue(Date.now(), TICK_BATCH);
      if (due.length === 0) return;
      const fire = deps.getFireHandler();
      // Sequential to avoid stampeding the agent runtime; desktop is single-user.
      for (const s of due) {
        try {
          await fire(s.id);
        } catch (err) {
          deps.log.error("scheduler.fire_threw", {
            scheduleId: s.id,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    } catch (err) {
      deps.log.error("scheduler.tick_failed", { error: err });
    } finally {
      running = false;
    }
  }

  return {
    async start() {
      if (timer) return;
      stopped = false;
      timer = setInterval(() => void tick(), tickMs);
      // First tick on next event-loop turn — picks up past-due rows on app start.
      setImmediate(() => void tick());
      deps.log.info("scheduler.started", { tickMs });
    },

    async upsert(scheduleId) {
      // No-op: nextRunAt lives in the DB row, polling reads it directly.
      // Service layer is responsible for writing the new nextRunAt before calling here.
      deps.log.info("scheduler.upserted", { scheduleId });
    },

    async cancel(scheduleId) {
      // No-op: enabled=false in DB row hides it from findDue().
      deps.log.info("scheduler.cancelled", { scheduleId });
    },

    async stop() {
      stopped = true;
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      deps.log.info("scheduler.stopped", {});
    },
  };
}
