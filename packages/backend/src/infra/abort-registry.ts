/**
 * Abort registry — tracks active agent runs for cancellation.
 *
 * Both server and desktop use AbortController, but server may
 * coordinate across instances.
 */

export interface AbortRegistry {
  create(taskId: string): AbortController;
  get(taskId: string): AbortController | undefined;
  remove(taskId: string): void;
}

export function createInMemoryAbortRegistry(): AbortRegistry {
  const controllers = new Map<string, AbortController>();
  return {
    create(taskId) {
      const existing = controllers.get(taskId);
      if (existing) existing.abort();
      const controller = new AbortController();
      controllers.set(taskId, controller);
      return controller;
    },
    get(taskId) {
      return controllers.get(taskId);
    },
    remove(taskId) {
      controllers.delete(taskId);
    },
  };
}
