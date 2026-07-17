import { createLogger } from "./logger";

const log = createLogger("abort-manager");

/**
 * Reason passed to `controller.abort()` when the process is shutting down, as
 * opposed to a user-initiated Stop (`"user_cancelled"`) or cross-process relay
 * (`"remote_stop"`). The finalize path reads `signal.reason` to record the
 * terminal verdict as `interrupted` rather than `aborted`, so rolling-restart
 * churn doesn't pollute the user-abort metric.
 */
export const SHUTDOWN_ABORT_REASON = "server_shutdown";

/**
 * In-memory abort controller registry.
 *
 * Maps taskId → { controller, settled } for active streaming tasks. Used by
 * task-execution to create controllers, task-service.abort() to signal
 * cancellation, and graceful shutdown (`abortAll`) to drain every in-flight run.
 *
 * The `settled` promise resolves when the run's finalize completes (signalled by
 * `remove()`), so shutdown can await each run winding down + persisting its
 * partial turn instead of racing it.
 */
interface AbortEntry {
  controller: AbortController;
  settled: Promise<void>;
  markSettled: () => void;
}

const entries = new Map<string, AbortEntry>();

export const abortManager = {
  /** Create and register a new AbortController for a task. */
  create(taskId: string): AbortController {
    // Clean up any existing controller — abort it and resolve its settled promise
    // so a concurrent drain awaiting the old run doesn't hang forever.
    const existing = entries.get(taskId);
    if (existing) {
      existing.controller.abort("replaced");
      existing.markSettled();
      entries.delete(taskId);
    }

    const { promise: settled, resolve: markSettled } = Promise.withResolvers<void>();
    const controller = new AbortController();
    entries.set(taskId, { controller, settled, markSettled });
    log.info("abort.created", { taskId });
    return controller;
  },

  /** Abort a running task. Returns true if found and aborted. */
  abort(taskId: string): boolean {
    const entry = entries.get(taskId);
    if (!entry) {
      log.warn("abort.not_found", { taskId });
      return false;
    }
    // Fire the signal but KEEP the entry until finalize calls `remove()` — so a
    // concurrent shutdown drain can still await this run's `settled` promise.
    // `AbortController.abort` is idempotent, so a later abort/create is safe.
    entry.controller.abort("user_cancelled");
    log.info("abort.signalled", { taskId });
    return true;
  },

  /** Remove a controller + resolve its settled promise (call on stream completion). */
  remove(taskId: string): void {
    const entry = entries.get(taskId);
    if (!entry) return;
    entry.markSettled();
    entries.delete(taskId);
  },

  /** Check if a task has an active controller. */
  has(taskId: string): boolean {
    return entries.has(taskId);
  },

  /**
   * Abort every in-flight run and await each one's finalize (its `settled`
   * promise), bounded by `timeoutMs`. Used by graceful shutdown.
   *
   * The bound is essential: `settled` resolves in the stream's `onEnd` finally
   * (via `remove()`), and `onEnd` only fires once the run's output stream is
   * consumed to completion. If an abort doesn't drive the stream to a clean end
   * (e.g. the underlying reader never unblocks), `settled` would hang forever and
   * take shutdown down with it. On timeout we log what didn't drain and let the
   * caller proceed to exit; the reconciler cleans up any left-behind zombie.
   */
  async abortAll(reason: string, timeoutMs = 8_000): Promise<void> {
    const pending = [...entries.values()];
    if (pending.length === 0) return;
    log.info("abort.all", { count: pending.length, reason });

    let drained = 0;
    const tracked = pending.map((e) => e.settled.then(() => void drained++));
    for (const entry of pending) entry.controller.abort(reason);

    let timer: ReturnType<typeof setTimeout> | undefined;
    const bound = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
    });
    await Promise.race([Promise.allSettled(tracked), bound]);
    if (timer) clearTimeout(timer);

    const timedOut = drained < pending.length;
    log.info("abort.all_drained", { total: pending.length, drained, timedOut });
  },
};
