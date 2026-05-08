/**
 * Platform-agnostic resolution of a schedule fire's target task + message.
 *
 * Both server and desktop wirings share this:
 *   - kind="continuation" → reuse parentTaskId, verify ownership.
 *   - kind="new_task" → create a fresh task, tagged with scheduleId.
 *
 * Each transport then takes the resolved `targetTaskId` + `message` and
 * runs the agent its own way (server: orchestrator + drain; desktop:
 * webContents.send → renderer agent:run).
 */

import type { ScheduleRunActionInput } from "./schedule-fire-handler";
import type { TaskServiceInstance } from "./task-service";

export interface ResolvedFireTarget {
  targetTaskId: string;
  message: {
    id: string;
    role: "user";
    parts: [{ type: "text"; text: string }];
    metadata: {
      triggerSource: { kind: "schedule"; scheduleId: string; scheduleName: string };
    };
  };
}

export async function resolveScheduleFireTarget(
  taskService: TaskServiceInstance,
  input: ScheduleRunActionInput,
): Promise<ResolvedFireTarget> {
  const message = {
    id: crypto.randomUUID(),
    role: "user" as const,
    parts: [{ type: "text" as const, text: input.prompt }] as [{ type: "text"; text: string }],
    metadata: {
      triggerSource: {
        kind: "schedule" as const,
        scheduleId: input.scheduleId,
        scheduleName: input.scheduleName,
      },
    },
  };

  if (input.kind === "continuation") {
    if (!input.parentTaskId) {
      throw new Error("continuation schedule fired without parentTaskId");
    }
    // Verify parent still belongs to user; throws if missing → fire-handler records as failed.
    await taskService.get(input.userId, input.parentTaskId);
    return { targetTaskId: input.parentTaskId, message };
  }

  const { task } = await taskService.create(
    input.userId,
    { message, projectId: input.projectId ?? undefined },
    { scheduleId: input.scheduleId },
  );
  return { targetTaskId: task.id, message };
}
