import { desc, eq } from "drizzle-orm";

import type { TaskBudgetRepository, TaskBudgetWrite } from "@zapvol/backend";

import type { Database } from "@/db";
import { taskBudget } from "@/db/schemas";

/**
 * PG implementation of TaskBudgetRepository. Write-only (the admin read path queries
 * `task_budget` directly in admin-task-service). `saveIfChanged` appends a new snapshot
 * only when the budget inputs differ from the latest row for the task.
 */
export function createTaskBudgetRepository(db: Database): TaskBudgetRepository {
  return {
    async saveIfChanged(s: TaskBudgetWrite): Promise<void> {
      const [latest] = await db
        .select({
          contextWindow: taskBudget.contextWindow,
          instructionsTokens: taskBudget.instructionsTokens,
          toolsTokens: taskBudget.toolsTokens,
          modelId: taskBudget.modelId,
        })
        .from(taskBudget)
        .where(eq(taskBudget.taskId, s.taskId))
        .orderBy(desc(taskBudget.measuredAt))
        .limit(1);

      // Change key = the budget inputs (window / system / tools / model). wEff / trigger /
      // stop are pure functions of those + constants, so they never differ on their own.
      if (
        latest &&
        latest.contextWindow === s.contextWindow &&
        latest.instructionsTokens === s.instructionsTokens &&
        latest.toolsTokens === s.toolsTokens &&
        latest.modelId === s.modelId
      ) {
        return;
      }

      await db.insert(taskBudget).values({
        taskId: s.taskId,
        contextWindow: s.contextWindow,
        instructionsTokens: s.instructionsTokens,
        toolsTokens: s.toolsTokens,
        wEff: s.wEff,
        trigger: s.trigger,
        stop: s.stop,
        modelId: s.modelId,
      });
    },
  };
}
