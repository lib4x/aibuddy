import type {
  CronPreset,
  CronPresetData,
  Schedule,
  ScheduleKind,
  ScheduleLastStatus,
  ScheduleRun,
} from "@zapvol/common";

export interface NewScheduleData {
  userId: string;
  name: string;
  kind: ScheduleKind;
  agentId: string;
  prompt: string;
  modelId: string | null;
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
  agentId?: string;
  prompt?: string;
  modelId?: string | null;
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
  /** Updates schedule row + appends one entry to the schedule_run audit log. */
  markRun(id: string, data: MarkRunData): Promise<void>;
  /** Read history of fires (most-recent first). Cap at limit; offset for pagination. */
  listRuns(scheduleId: string, options?: { limit?: number; offset?: number }): Promise<ScheduleRun[]>;
  /**
   * Count continuation-kind schedules pointing at the given parent task.
   * Used by the wait_and_resume guardrails: total cap + sliding window rate limit.
   * `sinceMs` filters by createdAt — agents can only see "recent" calls in the window.
   */
  countContinuations(parentTaskId: string, options?: { sinceMs?: number }): Promise<number>;
}
