import { createLogger } from "@/lib/logger";
import type { TaskActivityRepository } from "@/repositories/task-activity-repository";

import { EXECUTION_HEARTBEAT_MS } from "./task-execution-time";

const log = createLogger("task-execution");

/** Called inside the task lock; the returned function closes exactly this execution interval. */
export async function startTaskExecution(
  repo: TaskActivityRepository,
  taskId: string,
  messageId: string,
): Promise<(endedAt: number) => Promise<void>> {
  const id = await repo.start(taskId, messageId);
  let pending: Promise<void> | undefined;
  const timer = setInterval(() => {
    if (pending) return;
    pending = repo
      .heartbeat(id)
      .catch((error) => log.error("execution.heartbeat_failed", { taskId, error }))
      .finally(() => {
        pending = undefined;
      });
  }, EXECUTION_HEARTBEAT_MS);
  timer.unref();
  return async (endedAt) => {
    clearInterval(timer);
    await pending;
    await repo.finish(id, new Date(endedAt));
  };
}
