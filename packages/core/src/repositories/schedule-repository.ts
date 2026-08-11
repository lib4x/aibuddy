import type {
  CronPreset,
  CronPresetData,
  PlanningMode,
  Schedule,
  ScheduleKind,
  ScheduleLastStatus,
  ScheduleRun,
} from "@aibuddy/common";

export interface NewScheduleData {
  userId: string;
  name: string;
  kind: ScheduleKind;
  prompt: string;
  modelSlug: string | null;
  modelProvider: string | null;
  planningMode: PlanningMode | null;
  projectId: string | null;
  parentTaskId: string | null;
  runsRemaining: number | null;
  cronExpr: string;
  cronPreset: CronPreset;
  cronPresetData: CronPresetData | null;
  timezone: string;
  enabled: boolean;
  nextRunAt: number;
  failureThreshold: number | null;
}

export interface UpdateScheduleData {
  name?: string;
  prompt?: string;
  modelSlug?: string | null;
  modelProvider?: string | null;
  planningMode?: PlanningMode | null;
  projectId?: string | null;
  parentTaskId?: string | null;
  runsRemaining?: number | null;
  cronExpr?: string;
  cronPreset?: CronPreset;
  cronPresetData?: CronPresetData | null;
  timezone?: string;
  enabled?: boolean;
  nextRunAt?: number;
  failureThreshold?: number | null;
}

export interface MarkRunData {
  status: ScheduleLastStatus;
  taskId: string | null;
  ranAt: number;
  nextRunAt: number;
  /** Truncated error message for failed status; null clears the previous error. */
  errorMessage: string | null;
  /** "reset" → 0 (success path), "increment" → +1 (failure path), "keep" → no change (skipped paths) */
  failureDelta: "reset" | "increment" | "keep";
}

/**
 * Updates the terminal status of an in-flight `running` schedule_run after
 * the agent task's stream finishes. Also updates the schedule snapshot's
 * `lastStatus` / `lastError` / `failureCount` so the list page reflects the
 * final outcome without needing to join through schedule_run.
 */
export interface UpdateRunData {
  status: ScheduleLastStatus;
  errorMessage: string | null;
  failureDelta: "reset" | "increment" | "keep";
}

export interface ScheduleRepository {
  list(userId: string): Promise<Schedule[]>;
  get(userId: string, id: string): Promise<Schedule | null>;
  /** Unscoped lookup — used by fire handler / scheduler reconcile, not by user routes. */
  findById(id: string): Promise<Schedule | null>;
  /** All enabled schedules — used at server boot to re-upsert into BullMQ. */
  findEnabled(): Promise<Schedule[]>;
  /** Schedules where nextRunAt <= now AND enabled — used by polling schedulers (desktop). */
  findDue(now: number, limit: number): Promise<Schedule[]>;
  create(data: NewScheduleData): Promise<Schedule>;
  update(id: string, data: UpdateScheduleData): Promise<Schedule>;
  remove(id: string): Promise<void>;
  /**
   * Updates schedule row + appends one entry to the schedule_run audit log.
   * Returns the inserted run row's id so the caller can later flip the row
   * from `running` → `success`/`failed` via {@link updateRun} when the
   * agent task's stream completes.
   */
  markRun(id: string, data: MarkRunData): Promise<{ runId: string }>;
  /**
   * Update an existing schedule_run row's terminal status. Also reconciles
   * the schedule snapshot (lastStatus / lastError / failureCount) so the
   * list page reflects the new status — but only when the run being updated
   * is still the latest one for the schedule (preserves correct snapshot
   * under concurrent fires).
   */
  updateRun(runId: string, data: UpdateRunData): Promise<void>;
  /** Read history of fires (most-recent first). Cap at limit; offset for pagination. */
  listRuns(scheduleId: string, options?: { limit?: number; offset?: number }): Promise<ScheduleRun[]>;
  /**
   * All schedule_run rows currently in `running` status across the entire
   * table — used at server boot to detect orphans (runs whose drain promise
   * was lost when the previous process died) so reconcile can flip them to
   * a terminal state.
   */
  findRunningRuns(): Promise<ScheduleRun[]>;
  /**
   * Count continuation-kind schedules pointing at the given parent task.
   * Used by the wait_and_resume guardrails: total cap + sliding window rate limit.
   * `sinceMs` filters by createdAt — agents can only see "recent" calls in the window.
   */
  countContinuations(parentTaskId: string, options?: { sinceMs?: number }): Promise<number>;
}
