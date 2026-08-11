/**
 * Task lock — prevents concurrent execution of the same task.
 *
 * Server: Redis-based distributed lock
 * Desktop: in-memory (single process, no distributed concern)
 */

export interface TaskLock {
  acquire(taskId: string): Promise<boolean>;
  release(taskId: string): Promise<void>;
}

export function createInMemoryTaskLock(): TaskLock {
  const locks = new Set<string>();
  return {
    async acquire(taskId) {
      if (locks.has(taskId)) return false;
      locks.add(taskId);
      return true;
    },
    async release(taskId) {
      locks.delete(taskId);
    },
  };
}
