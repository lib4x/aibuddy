import type { TaskCreditSummary, TaskOverview, TaskRatingInput } from "@aibuddy/common";
import type { TaskService } from "@aibuddy/core";
import { AppError } from "@aibuddy/errors";

import type { TaskActivityRepository } from "@/repositories/task-activity-repository";
import type { TaskOverviewRepository } from "@/repositories/task-overview-repository";

import { computeExecutionTime } from "./task-execution-time";

export interface TaskOverviewService {
  get(userId: string, taskId: string): Promise<TaskOverview>;
  saveRating(userId: string, taskId: string, input: TaskRatingInput): Promise<void>;
  clearRating(userId: string, taskId: string): Promise<void>;
  getCredits(userId: string, taskId: string): Promise<TaskCreditSummary>;
}
export function createTaskOverviewService(
  taskService: Pick<TaskService, "get">,
  repo: TaskOverviewRepository,
  activity: TaskActivityRepository,
): TaskOverviewService {
  return {
    async get(userId, taskId) {
      const task = await taskService.get(userId, taskId);
      const [credits, execution] = await Promise.all([repo.getCredits(userId, taskId), activity.get(taskId, userId)]);
      const measuredAt = Date.now();
      const timing = computeExecutionTime(execution.intervals, measuredAt, task.isActive && !task.awaitingUserInputAt);
      const latest = execution.intervals[0];
      return {
        ...credits,
        isActive: task.isActive,
        executionDurationMs: timing.durationMs,
        measuredAt,
        isExecuting: timing.isExecuting,
        timingPartial: execution.timingPartial,
        latestCompletedExecutionId:
          latest?.endReason === "completed" && latest.messageId === execution.latestResult?.id ? latest.id : null,
        latestCompletedMessageId: execution.latestResult?.id ?? null,
        canRate: true,
        rating: execution.rating,
      };
    },
    async saveRating(userId, taskId, input) {
      await taskService.get(userId, taskId);
      if (!(await activity.saveRating(taskId, userId, input)))
        throw AppError.conflict("Task has changed; reload before rating");
    },
    async clearRating(userId, taskId) {
      await taskService.get(userId, taskId);
      await activity.clearRating(taskId, userId);
    },
    async getCredits(userId, taskId) {
      // Authorize before reading billing data; never expose another user's task.
      const task = await taskService.get(userId, taskId);
      const credits = await repo.getCredits(userId, taskId);
      return { ...credits, isActive: task.isActive };
    },
  };
}
