import { createLogger } from "./logger";

const log = createLogger("abort-manager");

/**
 * In-memory abort controller registry.
 *
 * Maps taskId → AbortController for active streaming tasks.
 * Used by task-execution-service to create controllers and
 * task-service.abort() to signal cancellation.
 */
const controllers = new Map<string, AbortController>();

export const abortManager = {
  /** Create and register a new AbortController for a task. */
  create(taskId: string): AbortController {
    // Clean up any existing controller
    const existing = controllers.get(taskId);
    if (existing) {
      existing.abort("replaced");
      controllers.delete(taskId);
    }

    const controller = new AbortController();
    controllers.set(taskId, controller);
    log.info("abort.created", { taskId });
    return controller;
  },

  /** Abort a running task. Returns true if found and aborted. */
  abort(taskId: string): boolean {
    const controller = controllers.get(taskId);
    if (!controller) {
      log.warn("abort.not_found", { taskId });
      return false;
    }

    controller.abort("user_cancelled");
    controllers.delete(taskId);
    log.info("abort.signalled", { taskId });
    return true;
  },

  /** Remove a controller (call on stream completion). */
  remove(taskId: string): void {
    controllers.delete(taskId);
  },

  /** Check if a task has an active controller. */
  has(taskId: string): boolean {
    return controllers.has(taskId);
  },
};
