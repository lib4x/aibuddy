import type {
  CronPreset,
  CronPresetData,
  PlanningMode,
  Schedule,
  ScheduleKind,
  ScheduleLastStatus,
} from "@aibuddy/common";

import type { schedule } from "@/db/schemas";

type Row = typeof schedule.$inferSelect;

export function toSchedule(row: Row): Schedule {
  return {
    id: row.id,
    userId: row.userId,
    projectId: row.projectId ?? null,
    name: row.name,
    kind: row.kind as ScheduleKind,
    prompt: row.prompt,
    modelSlug: row.modelSlug ?? null,
    modelProvider: row.modelProvider ?? null,
    planningMode: (row.planningMode as PlanningMode | null) ?? null,
    parentTaskId: row.parentTaskId ?? null,
    runsRemaining: row.runsRemaining ?? null,
    cronExpr: row.cronExpr,
    cronPreset: row.cronPreset as CronPreset,
    cronPresetData: (row.cronPresetData as CronPresetData | null) ?? null,
    timezone: row.timezone,
    enabled: row.enabled,
    nextRunAt: row.nextRunAt.getTime(),
    lastRunAt: row.lastRunAt?.getTime() ?? null,
    lastStatus: (row.lastStatus as ScheduleLastStatus | null) ?? null,
    lastTaskId: row.lastTaskId ?? null,
    lastError: row.lastError ?? null,
    failureCount: row.failureCount,
    failureThreshold: row.failureThreshold ?? null,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
  };
}
