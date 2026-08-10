import type { ScheduleLastStatus, ScheduleRun } from "@aibuddy/common";

import type { scheduleRun } from "@/db/schemas";

type Row = typeof scheduleRun.$inferSelect;

export function toScheduleRun(row: Row): ScheduleRun {
  return {
    id: row.id,
    scheduleId: row.scheduleId,
    ranAt: row.ranAt.getTime(),
    status: row.status as ScheduleLastStatus,
    taskId: row.taskId ?? null,
    errorMessage: row.errorMessage ?? null,
  };
}
