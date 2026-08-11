/**
 * Scheduler — abstracts "make sure scheduleId fires at cronExpr in timezone".
 *
 * Single responsibility: at trigger time, enqueue a `schedule.fire` job (or call
 * the inline equivalent on desktop). Does NOT execute business logic — that's the
 * fire handler's job.
 *
 * Server impl: BullMQ Queue.upsertJobScheduler — Redis-backed, multi-instance safe.
 * Desktop impl (future): in-process setInterval polling repo.findDue.
 */

export interface Scheduler {
  /** Begin dispatching. Should be idempotent if called multiple times. */
  start(): Promise<void>;
  /** Register or update a schedule. cronExpr is interpreted in `timezone`. Idempotent. */
  upsert(scheduleId: string, cronExpr: string, timezone: string): Promise<void>;
  /** Remove a schedule. Idempotent — no-op if not present. */
  cancel(scheduleId: string): Promise<void>;
  /** Stop dispatching gracefully. */
  stop(): Promise<void>;
}
