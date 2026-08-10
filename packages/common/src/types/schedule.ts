import type { PlanningMode } from "./task";

/**
 * Schedule 类型定义 — 定时触发 agent task 的计划。
 *
 * `cronExpr` 是 SSOT：执行端、worker、Scheduler 全部只读它。
 * `cronPreset` + `cronPresetData` 仅服务于 UI 编辑回填；任何执行路径不得依赖它们。
 */

export type CronPreset = "hourly" | "daily" | "weekly" | "monthly" | "interval" | "custom";

export interface CronPresetData {
  /** "HH:MM" 24h — daily / weekly / monthly */
  time?: string;
  /** 0=Sun..6=Sat — weekly */
  dayOfWeek?: number;
  /** 1..28 — monthly（避开 29-31 跨月边界） */
  dayOfMonth?: number;
  /** 1/2/3/4/5/6/10/12/15/20/30 — interval（必须整除 60） */
  intervalMinutes?: number;
  /** 0..59 — hourly（每小时第几分钟） */
  minute?: number;
}

export type ScheduleLastStatus = "running" | "success" | "failed" | "skipped_disabled" | "skipped_quota";

/**
 * Schedule trigger semantics.
 *
 * - `new_task` — fire creates a brand-new task with `prompt` as first user message.
 * - `continuation` — fire appends `prompt` (a continuation hint) to the existing
 *   `parentTaskId` and resumes the agent loop on it. Created by `wait_and_resume` tool.
 */
export type ScheduleKind = "new_task" | "continuation";

export interface Schedule {
  id: string;
  userId: string;
  projectId?: string | null;
  name: string;

  kind: ScheduleKind;
  prompt: string;
  /** Model the fired task binds — the schedule's execution config (task is the carrier).
   *  null on continuation kind (reuses the parent task's bound model). */
  modelSlug?: string | null;
  modelProvider?: string | null;
  /** Planning mode the fired task binds. null ⇒ task default. */
  planningMode?: PlanningMode | null;
  /** Required when kind=continuation: the existing task to continue. null for new_task. */
  parentTaskId?: string | null;
  /** null = fires forever (until disabled). Finite N = decrements on each success;
   *  auto-disables when reaches 0. continuation defaults to 1 (one-shot). */
  runsRemaining?: number | null;

  cronExpr: string;
  cronPreset: CronPreset;
  cronPresetData?: CronPresetData | null;
  timezone: string;

  enabled: boolean;
  nextRunAt: number;
  lastRunAt?: number | null;
  lastStatus?: ScheduleLastStatus | null;
  lastTaskId?: string | null;
  lastError?: string | null;
  failureCount: number;
  /** Auto-disable after N consecutive failures. null = use system default (5). */
  failureThreshold?: number | null;

  createdAt: number;
  updatedAt: number;
}

/**
 * Single fire entry — recorded on every markRun call. Append-only audit log.
 *
 * `taskId` is null for skipped/failed fires that didn't reach task creation.
 * `errorMessage` is null on success.
 */
export interface ScheduleRun {
  id: string;
  scheduleId: string;
  ranAt: number;
  status: ScheduleLastStatus;
  taskId: string | null;
  errorMessage: string | null;
}

/** 列表展示用的精简视图 */
export interface ScheduleSummary {
  id: string;
  name: string;
  cronExpr: string;
  cronPreset: CronPreset;
  timezone: string;
  enabled: boolean;
  nextRunAt: number;
  lastRunAt?: number | null;
  lastStatus?: ScheduleLastStatus | null;
  failureCount: number;
}
