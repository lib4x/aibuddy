/**
 * admin-task-service — read-mostly admin oversight for the platform-wide task table.
 *
 * Capabilities:
 *   - listTasks(query)        → paginated cross-user view with user join + per-task token totals
 *   - getTaskStats()          → running / awaiting-input / failed(24h) / scheduled / token(24h) totals
 *   - getTasksByDay(daysBack) → per-day created counts bucketed by terminal status (zero-filled, UTC)
 *   - forceAbortTask(id)      → emergency stop for a runaway task (writes the DB verdict; the in-flight
 *                               AbortSignal + owner WS push are delivered by the route, which owns
 *                               abortManager / wsHub)
 *
 * Privacy: NO message / prompt content ever leaves this service — list + detail carry metadata +
 * token metrics only, mirroring admin-schedule-service's posture (prompts never in oversight payloads).
 */

import { and, asc, count, desc, eq, gte, ilike, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";

import type { TaskApprovalMode, TaskBudgetSnapshot, TaskFinishReason } from "@zapvol/common";
import { AppError } from "@zapvol/backend";

import { createLogger } from "@/lib/logger";
import type { Database } from "@/db";
import { agentExecution, task, taskBudget, taskMessage, taskStepInfo, taskTokenUsage, user } from "@/db/schemas";

const log = createLogger("admin-task");

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Admin-facing task status. The two active states are derived live from
 * `isActive` + `awaitingUserInputAt`; the three terminal states come from the
 * durable `lastFinishReason` column (null ⇒ legacy row ⇒ treated as `completed`).
 */
export type AdminTaskStatus = "running" | "awaiting_input" | "completed" | "failed" | "aborted";

interface AdminTasksQuery {
  page: number;
  pageSize: number;
  search?: string;
  status?: AdminTaskStatus;
  scheduled?: boolean;
}

export interface AdminTaskListItem {
  id: string;
  title: string | null;
  status: AdminTaskStatus;
  isActive: boolean;
  messageCount: number;
  /** SUM of this task's per-step token usage. 0 when no usage recorded yet. */
  totalTokens: number;
  modelSlug: string | null;
  approvalMode: TaskApprovalMode | null;
  scheduleId: string | null;
  createdAt: number;
  updatedAt: number;
  awaitingUserInputAt: number | null;
  /** Joined owner summary — null if the user row was deleted. */
  user: { id: string; email: string; name: string | null } | null;
}

export interface AdminTaskStats {
  total: number;
  running: number;
  awaitingInput: number;
  /** lastFinishReason='failed' && updatedAt within the last 24h — recent-failure signal. */
  failed24h: number;
  /** scheduleId is not null — share of tasks born from a schedule fire. */
  scheduled: number;
  /** SUM(task_token_usage.total_tokens) for usage rows recorded within the last 24h — cost signal. */
  tokens24h: number;
}

/**
 * Per-day created-task counts, bucketed by current status. `day` is UTC-bucketed
 * YYYY-MM-DD; the array is dense (zero-filled) so chart axes have no gaps.
 */
export interface AdminTaskRunsByDay {
  day: string;
  completed: number;
  failed: number;
  aborted: number;
  active: number;
  total: number;
}

/** Token economics aggregated across the task's assistant turns. */
export interface AdminTaskUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  /** Cache hits (cheap reads) + cache creation (costly writes), summed from step telemetry. */
  cacheReadTokens: number;
  cacheWriteTokens: number;
  reasoningTokens: number;
}

/** One LLM step from task_step_info — the per-step process-telemetry row that
 *  powers the detail page's step timeline (plan↔reality paired metrics). */
export interface AdminTaskStep {
  stepIndex: number;
  /** Assistant message (turn) the step belongs to — all steps of a turn share it;
   *  a change marks a turn boundary. Null for legacy rows. */
  messageId: string | null;
  model: string | null;
  finishReason: string | null;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  predictedInputTokens: number | null;
  compactionSavedTokens: number;
  reminderFired: boolean;
  activeToolCount: number | null;
  toolCallCount: number;
  toolNames: string[];
  durationMs: number | null;
  /** Wall-clock instant the step began (prepareStep entry). Null for legacy rows
   *  or steps run without a prepareStep call. Powers the chart's real-time x-axis. */
  startedAt: number | null;
  createdAt: number;
}

/**
 * One subagent run spawned by the task. Metadata-only — `description` /
 * `instructions` (LLM-generated content) are deliberately NOT surfaced, per the
 * oversight privacy boundary.
 */
export interface AdminSubagentRun {
  id: string;
  agentType: string;
  modelId: string;
  steps: number;
  totalTokens: number;
  status: string;
  startedAt: number | null;
  completedAt: number | null;
  createdAt: number;
}

export interface AdminTaskDetail {
  id: string;
  title: string | null;
  status: AdminTaskStatus;
  isActive: boolean;
  messageCount: number;
  modelSlug: string | null;
  modelProvider: string | null;
  approvalMode: TaskApprovalMode | null;
  scheduleId: string | null;
  lastFinishReason: TaskFinishReason | null;
  createdAt: number;
  updatedAt: number;
  lastMessageAt: number | null;
  awaitingUserInputAt: number | null;
  user: { id: string; email: string; name: string | null } | null;
  usage: AdminTaskUsage;
  /** Counts only — the step / subagent rows themselves are fetched lazily by
   *  their own endpoints when the respective tab opens (a long task can have
   *  hundreds of step rows; the base payload stays small). Counts drive the tab
   *  badges + Overview chips. */
  stepCount: number;
  subagentCount: number;
  /** Latest compaction-budget snapshot (context window + trigger line). Null for
   *  legacy tasks that ran before the snapshot was recorded. */
  budget: TaskBudgetSnapshot | null;
}

// Shape of taskMessage.total_usage JSONB — AI SDK LanguageModelUsage subset.
type StoredUsage = {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  cachedInputTokens?: number;
  reasoningTokens?: number;
} | null;

// SQL condition for each admin status filter — kept beside deriveStatus so the
// query-side and read-side definitions stay in lockstep.
function statusCondition(status: AdminTaskStatus) {
  switch (status) {
    case "running":
      return and(eq(task.isActive, true), isNull(task.awaitingUserInputAt));
    case "awaiting_input":
      return and(eq(task.isActive, true), isNotNull(task.awaitingUserInputAt));
    case "completed":
      return and(eq(task.isActive, false), or(eq(task.lastFinishReason, "completed"), isNull(task.lastFinishReason)));
    case "failed":
      return and(eq(task.isActive, false), eq(task.lastFinishReason, "failed"));
    case "aborted":
      return and(eq(task.isActive, false), eq(task.lastFinishReason, "aborted"));
  }
}

export function createAdminTaskService(db: Database) {
  return {
    async listTasks(query: AdminTasksQuery): Promise<{
      items: AdminTaskListItem[];
      total: number;
      page: number;
      pageSize: number;
    }> {
      const { page, pageSize, search, status, scheduled } = query;
      const offset = (page - 1) * pageSize;

      const conds = [];
      if (search) conds.push(ilike(task.title, `%${search}%`));
      if (status) conds.push(statusCondition(status));
      if (scheduled) conds.push(isNotNull(task.scheduleId));
      const where = conds.length ? and(...conds) : undefined;

      // List + total run in parallel to halve PG round-trips (same shape as schedules).
      const [rows, [{ total }]] = await Promise.all([
        db
          .select({
            task,
            userId: user.id,
            userEmail: user.email,
            userName: user.name,
          })
          .from(task)
          .leftJoin(user, eq(task.userId, user.id))
          .where(where)
          .orderBy(desc(task.updatedAt))
          .limit(pageSize)
          .offset(offset),
        db
          .select({ total: sql<number>`count(*)::int` })
          .from(task)
          .where(where),
      ]);

      // Token totals for just this page — one grouped query keyed by the page's task ids,
      // so the cost column never triggers a full-table aggregate.
      const ids = rows.map((r) => r.task.id);
      const tokenByTask = new Map<string, number>();
      if (ids.length) {
        const usageRows = await db
          .select({
            taskId: taskTokenUsage.taskId,
            total: sql<number>`coalesce(sum(${taskTokenUsage.totalTokens}), 0)::int`,
          })
          .from(taskTokenUsage)
          .where(inArray(taskTokenUsage.taskId, ids))
          .groupBy(taskTokenUsage.taskId);
        for (const u of usageRows) tokenByTask.set(u.taskId, u.total);
      }

      return {
        items: rows.map((r) => toAdminTaskListItem(r, tokenByTask.get(r.task.id) ?? 0)),
        total,
        page,
        pageSize,
      };
    },

    async getTaskStats(): Promise<AdminTaskStats> {
      const since = new Date(Date.now() - DAY_MS);

      const [[totalRow], [runningRow], [awaitingRow], [failedRow], [scheduledRow], [tokensRow]] = await Promise.all([
        db.select({ c: count() }).from(task),
        db
          .select({ c: count() })
          .from(task)
          .where(and(eq(task.isActive, true), isNull(task.awaitingUserInputAt))),
        db
          .select({ c: count() })
          .from(task)
          .where(and(eq(task.isActive, true), isNotNull(task.awaitingUserInputAt))),
        db
          .select({ c: count() })
          .from(task)
          .where(and(eq(task.isActive, false), eq(task.lastFinishReason, "failed"), gte(task.updatedAt, since))),
        db.select({ c: count() }).from(task).where(isNotNull(task.scheduleId)),
        db
          .select({ sum: sql<number>`coalesce(sum(${taskTokenUsage.totalTokens}), 0)::int` })
          .from(taskTokenUsage)
          .where(gte(taskTokenUsage.createdAt, since)),
      ]);

      return {
        total: totalRow.c,
        running: runningRow.c,
        awaitingInput: awaitingRow.c,
        failed24h: failedRow.c,
        scheduled: scheduledRow.c,
        tokens24h: tokensRow.sum,
      };
    },

    async getTasksByDay(daysBack: number): Promise<AdminTaskRunsByDay[]> {
      const days = Math.max(1, Math.min(daysBack, 90));
      const since = new Date(Date.now() - days * DAY_MS);

      const dayCol = sql<string>`to_char(${task.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`;
      const bucketCol = sql<string>`case
        when ${task.isActive} then 'active'
        when ${task.lastFinishReason} = 'failed' then 'failed'
        when ${task.lastFinishReason} = 'aborted' then 'aborted'
        else 'completed' end`;

      const rows = await db
        .select({ day: dayCol, bucket: bucketCol, cnt: count() })
        .from(task)
        .where(gte(task.createdAt, since))
        .groupBy(dayCol, bucketCol);

      // Pivot rows → { [day]: { [bucket]: count } }
      const byDay = new Map<string, Record<string, number>>();
      for (const r of rows) {
        const bucket = byDay.get(r.day) ?? {};
        bucket[r.bucket] = r.cnt;
        byDay.set(r.day, bucket);
      }

      // Zero-fill: emit exactly `days` rows covering the requested window.
      const result: AdminTaskRunsByDay[] = [];
      for (let i = 0; i < days; i++) {
        const d = new Date(since.getTime() + i * DAY_MS);
        const dayKey = d.toISOString().slice(0, 10);
        const b = byDay.get(dayKey) ?? {};
        const completed = b.completed ?? 0;
        const failed = b.failed ?? 0;
        const aborted = b.aborted ?? 0;
        const active = b.active ?? 0;
        result.push({ day: dayKey, completed, failed, aborted, active, total: completed + failed + aborted + active });
      }
      return result;
    },

    async getTaskDetail(id: string): Promise<AdminTaskDetail> {
      const [row] = await db
        .select({ task, userId: user.id, userEmail: user.email, userName: user.name })
        .from(task)
        .leftJoin(user, eq(task.userId, user.id))
        .where(eq(task.id, id))
        .limit(1);
      if (!row) throw AppError.notFound("Task not found");

      // Base payload only — usage tiles + the two cheap counts for tab badges.
      // The step / subagent rows are NOT loaded here; their tabs fetch them lazily.
      const [msgRows, [stepCountRow], [subagentCountRow], [budgetRow]] = await Promise.all([
        db
          .select({ totalUsage: taskMessage.totalUsage })
          .from(taskMessage)
          .where(and(eq(taskMessage.taskId, id), eq(taskMessage.role, "assistant"))),
        // Step count + cache read/write sums. Cache detail lives on step telemetry
        // (task_message.total_usage doesn't carry the read/write split), so it's the
        // source for the cache tiles; tasks predating step telemetry show 0.
        db
          .select({
            c: count(),
            cacheRead: sql<number>`coalesce(sum(${taskStepInfo.cacheReadTokens}), 0)`,
            cacheWrite: sql<number>`coalesce(sum(${taskStepInfo.cacheCreationTokens}), 0)`,
          })
          .from(taskStepInfo)
          .where(eq(taskStepInfo.taskId, id)),
        db.select({ c: count() }).from(agentExecution).where(eq(agentExecution.taskId, id)),
        db
          .select()
          .from(taskBudget)
          .where(eq(taskBudget.taskId, id))
          .orderBy(desc(taskBudget.measuredAt))
          .limit(1),
      ]);

      const budget: TaskBudgetSnapshot | null = budgetRow
        ? {
            contextWindow: budgetRow.contextWindow,
            instructionsTokens: budgetRow.instructionsTokens,
            toolsTokens: budgetRow.toolsTokens,
            wEff: budgetRow.wEff,
            trigger: budgetRow.trigger,
            stop: budgetRow.stop,
            modelId: budgetRow.modelId ?? null,
            measuredAt: budgetRow.measuredAt.getTime(),
          }
        : null;

      // Input/output/total aggregate from per-message total_usage (present for ALL
      // tasks, incl. those predating step telemetry). Cache read/write come from the
      // step sums above (total_usage doesn't carry the split).
      const msgAgg = msgRows.reduce(
        (acc, m) => {
          const u = m.totalUsage as StoredUsage;
          acc.input += u?.inputTokens ?? 0;
          acc.output += u?.outputTokens ?? 0;
          acc.total += u?.totalTokens ?? 0;
          acc.reasoning += u?.reasoningTokens ?? 0;
          return acc;
        },
        { input: 0, output: 0, total: 0, reasoning: 0 },
      );

      const usage: AdminTaskUsage = {
        inputTokens: msgAgg.input,
        outputTokens: msgAgg.output,
        totalTokens: msgAgg.total,
        cacheReadTokens: Number(stepCountRow.cacheRead),
        cacheWriteTokens: Number(stepCountRow.cacheWrite),
        reasoningTokens: msgAgg.reasoning,
      };

      const t = row.task;
      return {
        id: t.id,
        title: t.title ?? null,
        status: deriveStatus(t),
        isActive: t.isActive,
        messageCount: t.messageCount,
        modelSlug: t.modelSlug ?? null,
        modelProvider: t.modelProvider ?? null,
        approvalMode: (t.approvalMode as TaskApprovalMode | null) ?? null,
        scheduleId: t.scheduleId ?? null,
        lastFinishReason: (t.lastFinishReason as TaskFinishReason | null) ?? null,
        createdAt: t.createdAt.getTime(),
        updatedAt: t.updatedAt.getTime(),
        lastMessageAt: t.lastMessageAt?.getTime() ?? null,
        awaitingUserInputAt: t.awaitingUserInputAt?.getTime() ?? null,
        user: row.userId ? { id: row.userId, email: row.userEmail ?? "", name: row.userName ?? null } : null,
        usage,
        stepCount: stepCountRow.c,
        subagentCount: subagentCountRow.c,
        budget,
      };
    },

    /** Lazy — per-step process telemetry for the detail page's Steps tab. */
    async getTaskSteps(id: string): Promise<AdminTaskStep[]> {
      // Chronological order: `stepIndex` resets to 0 every turn (per-message), so
      // sorting by it first interleaves turns. `createdAt` is batch-uniform per
      // turn-end insert and distinct across turns → groups turns in execution
      // order, with `stepIndex` ordering the steps within each turn.
      const rows = await db
        .select()
        .from(taskStepInfo)
        .where(eq(taskStepInfo.taskId, id))
        .orderBy(asc(taskStepInfo.createdAt), asc(taskStepInfo.stepIndex));
      return rows.map((s) => ({
        stepIndex: s.stepIndex,
        messageId: s.messageId ?? null,
        model: s.model ?? null,
        finishReason: s.finishReason ?? null,
        inputTokens: s.inputTokens ?? 0,
        outputTokens: s.outputTokens ?? 0,
        totalTokens: s.totalTokens ?? 0,
        reasoningTokens: s.reasoningTokens ?? 0,
        cacheReadTokens: s.cacheReadTokens ?? 0,
        cacheCreationTokens: s.cacheCreationTokens ?? 0,
        predictedInputTokens: s.predictedInputTokens ?? null,
        compactionSavedTokens: s.compactionSavedTokens ?? 0,
        reminderFired: s.reminderFired,
        activeToolCount: s.activeToolCount ?? null,
        toolCallCount: s.toolCallCount ?? 0,
        toolNames: (s.toolNames as string[] | null) ?? [],
        durationMs: s.durationMs ?? null,
        startedAt: s.startedAt?.getTime() ?? null,
        createdAt: s.createdAt.getTime(),
      }));
    },

    /** Lazy — subagent runs for the detail page's Subagents tab. */
    async getTaskSubagents(id: string): Promise<AdminSubagentRun[]> {
      const rows = await db
        .select()
        .from(agentExecution)
        .where(eq(agentExecution.taskId, id))
        .orderBy(asc(agentExecution.createdAt));
      return rows.map((e) => ({
        id: e.id,
        agentType: e.agentType,
        modelId: e.modelId,
        steps: e.steps,
        totalTokens: e.totalTokens,
        status: e.status,
        startedAt: e.startedAt?.getTime() ?? null,
        completedAt: e.completedAt?.getTime() ?? null,
        createdAt: e.createdAt.getTime(),
      }));
    },

    /**
     * Force a task to its terminal aborted state. Writes the durable verdict and
     * returns the owner id so the caller (admin route) can deliver the in-flight
     * AbortSignal via abortManager and notify the owner over WS — symmetric with
     * taskOrchestrator.abort, minus the ownership assertion.
     *
     * Idempotent: a task that is already inactive returns `{ ownerId: null }`.
     */
    async forceAbortTask(id: string, reason?: string): Promise<{ ownerId: string | null }> {
      const [existing] = await db.select().from(task).where(eq(task.id, id)).limit(1);
      if (!existing) {
        log.error("admin.task.notFound", { taskId: id });
        throw AppError.notFound("Task not found");
      }
      if (!existing.isActive) {
        log.info("admin.task.forceAbort.alreadyInactive", { taskId: id });
        return { ownerId: null };
      }
      await db
        .update(task)
        .set({ isActive: false, awaitingUserInputAt: null, lastFinishReason: "aborted", updatedAt: new Date() })
        .where(eq(task.id, id));
      log.warn("admin.task.forceAborted", { taskId: id, userId: existing.userId, reason });
      return { ownerId: existing.userId };
    },
  };
}

// ============================================================================
// Mapper — admin list row (joins task + user) + derived status
// ============================================================================

interface JoinedRow {
  task: typeof task.$inferSelect;
  userId: string | null;
  userEmail: string | null;
  userName: string | null;
}

function deriveStatus(row: typeof task.$inferSelect): AdminTaskStatus {
  if (row.isActive) return row.awaitingUserInputAt ? "awaiting_input" : "running";
  if (row.lastFinishReason === "failed") return "failed";
  if (row.lastFinishReason === "aborted") return "aborted";
  return "completed";
}

function toAdminTaskListItem(r: JoinedRow, totalTokens: number): AdminTaskListItem {
  const t = r.task;
  return {
    id: t.id,
    title: t.title ?? null,
    status: deriveStatus(t),
    isActive: t.isActive,
    messageCount: t.messageCount,
    totalTokens,
    modelSlug: t.modelSlug ?? null,
    approvalMode: (t.approvalMode as TaskApprovalMode | null) ?? null,
    scheduleId: t.scheduleId ?? null,
    createdAt: t.createdAt.getTime(),
    updatedAt: t.updatedAt.getTime(),
    awaitingUserInputAt: t.awaitingUserInputAt?.getTime() ?? null,
    user: r.userId ? { id: r.userId, email: r.userEmail ?? "", name: r.userName ?? null } : null,
  };
}
