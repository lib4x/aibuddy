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

import { and, asc, count, desc, eq, gte, ilike, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";

import type {
  AppMessage,
  CompactionEval,
  LoadoutTool,
  MessageData,
  TaskBudgetSnapshot,
  TaskEvalResult,
  TaskEvalSource,
  TaskEvalVerdict,
  TaskFinishReason,
  TaskLoadout,
} from "@aibuddy/common";
import {
  inspectCompaction,
  streamCompactionEval as streamJudge,
  type CompactionInspection,
  type SnapshotEntry,
  type StepAddress,
} from "@aibuddy/compaction";
import { AppError } from "@aibuddy/core";

import { computeAdminDayWindow } from "@/lib/admin-day-window";
import { createLogger } from "@/lib/logger";
import type { Database } from "@/db";
import {
  agentExecution,
  task,
  taskBudget,
  taskCompactionSnapshot,
  taskEval,
  taskMessage,
  taskStepInfo,
  taskTokenUsage,
  user,
} from "@/db/schemas";
import { deriveAdminTaskStatus, type AdminTaskStatus } from "@/mappers/admin-task-status";
import { toMessage } from "@/mappers/task-mapper";

const log = createLogger("admin-task");

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Admin-facing task status. The two active states are derived live from
 * `isActive` + `awaitingUserInputAt`; the three terminal states come from the
 * durable `lastFinishReason` column (null ⇒ legacy row ⇒ treated as `completed`).
 */
export type { AdminTaskStatus } from "@/mappers/admin-task-status";

interface AdminTasksQuery {
  page: number;
  pageSize: number;
  search?: string;
  status?: AdminTaskStatus;
  scheduled?: boolean;
  benchmark?: boolean;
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
  scheduleId: string | null;
  createdAt: number;
  updatedAt: number;
  awaitingUserInputAt: number | null;
  /** Joined owner summary — null if the user row was deleted. */
  user: { id: string; email: string; name: string | null } | null;
  /** Admin-curated benchmark flag. */
  isBenchmark: boolean;
  /** Most recent LLM judge verdict for this task, or null if not yet judged. */
  evalVerdict: string | null;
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
  predictedTokens: number | null;
  /** Char estimate of this step's tool-execution results — the only estimated part of the
   *  prediction (feeds the next step's predicted). Null when unavailable. */
  toolResultTokensEst: number | null;
  /** Tokens shed by this step's compaction — derived on read (`predicted − compacted`, or
   *  the legacy stored value for pre-0022 rows). 0 when no compaction fired. */
  compactionSavedTokens: number;
  /** Raw post-compaction size (null unless a reduce fired this step): the reduce landing =
   *  estimated effective input. The pre-compaction peak reuses `predictedTokens`; this drives
   *  the "compacted to" landing in the chart and the effective-input estimate error. Null for
   *  pre-0022 rows. */
  compactedTokens: number | null;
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
  /** LLM judge verdict for this task, if one has been computed. */
  evalResult: TaskEvalResult | null;
  /** Admin-curated benchmark flag — true when this task is marked as a gold-standard example. */
  isBenchmark: boolean;
}

/**
 * Compaction inspection for the detail page's Context tab — the "runtime messages
 * before vs after compaction" view. Derived READ-ONLY from task_message +
 * task_compaction_snapshot (replay only; no LLM, no writes). Tasks that ran before
 * compaction was durable (no snapshots) report `supported: false`.
 */
/**
 * One compaction pass = a step where compaction actually minted snapshots. Derived from the snapshot
 * `origin` (StepAddress), mapped to a chronological step ordinal. This is the navigator's unit: the
 * admin steps through the *events* (1st compaction, 2nd, …), not every raw step — because the point is
 * to see what each pass changed. Counts come straight from the snapshots; `savedTokens` reuses the
 * step's own compaction telemetry (predicted − compacted).
 */
export interface CompactionPass {
  /** 1-based pass ordinal (1st compaction, 2nd, …). */
  index: number;
  /** Chronological step ordinal (1-based) this pass fired at — pass as `step` to select it. */
  step: number;
  messageId?: string | null;
  stepIndex?: number;
  changedKeys?: string[];
  /** Context size before this pass compacted (pre-compaction peak = step's predictedTokens). Null when
   *  telemetry is missing. `before → after` is the pass's effect; the shed amount is `before − after`. */
  beforeTokens: number | null;
  /** Context size after this pass compacted (the reduce landing = step's compactedTokens). Null when
   *  telemetry is missing. */
  afterTokens: number | null;
  /** Part reductions minted this pass, by method. */
  trimmed: number;
  llm: number;
  dropped: number;
  /** Summary generation (seq) minted this pass, or null when no fold happened this pass. */
  foldedGen: number | null;
}

export interface AdminTaskContext {
  /** Whether the task has durable compaction snapshots to diff. Legacy tasks without
   *  any snapshot report false. */
  supported: boolean;
  /** The step ordinal the selected pass fired at (its key, not a division axis); null = latest/full
   *  state. Navigation is by pass, not by step — this is just how a pass is addressed. */
  atStep: number | null;
  /** The compaction passes, ascending. The navigator's stops; empty for legacy tasks whose
   *  snapshots carry no `origin`. */
  passes: CompactionPass[];
  budget: TaskBudgetSnapshot | null;
  /** The raw-vs-compacted assembly + summary chain. Null when unsupported or no messages. */
  inspection: CompactionInspection | null;
  /** Uncompressed conversation, available even without durable compression snapshots. */
  transcript?: CompactionInspection;
  messages?: MessageData[];
}

// Shape of taskMessage.total_usage JSONB — AI SDK LanguageModelUsage subset.
type StoredUsage = {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  cachedInputTokens?: number;
  reasoningTokens?: number;
} | null;

// SQL condition for each admin status filter — kept beside deriveAdminTaskStatus so the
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
    case "interrupted":
      return and(eq(task.isActive, false), eq(task.lastFinishReason, "interrupted"));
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
      const { page, pageSize, search, status, scheduled, benchmark } = query;
      const offset = (page - 1) * pageSize;

      const conds = [];
      if (search) conds.push(ilike(task.title, `%${search}%`));
      if (status) conds.push(statusCondition(status));
      if (scheduled) conds.push(isNotNull(task.scheduleId));
      if (benchmark) conds.push(eq(task.isBenchmark, true));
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

      // Token totals + latest eval verdict for just this page — two queries keyed by page ids.
      const ids = rows.map((r) => r.task.id);
      const tokenByTask = new Map<string, number>();
      const verdictByTask = new Map<string, string>();
      if (ids.length) {
        const [usageRows, evalRows] = await Promise.all([
          db
            .select({
              taskId: taskTokenUsage.taskId,
              total: sql<number>`coalesce(sum(${taskTokenUsage.totalTokens}), 0)::int`,
            })
            .from(taskTokenUsage)
            .where(inArray(taskTokenUsage.taskId, ids))
            .groupBy(taskTokenUsage.taskId),
          db
            .selectDistinctOn([taskEval.taskId], { taskId: taskEval.taskId, verdict: taskEval.verdict })
            .from(taskEval)
            .where(inArray(taskEval.taskId, ids))
            .orderBy(taskEval.taskId, desc(taskEval.judgedAt)),
        ]);
        for (const u of usageRows) tokenByTask.set(u.taskId, u.total);
        for (const e of evalRows) verdictByTask.set(e.taskId, e.verdict);
      }

      return {
        items: rows.map((r) =>
          toAdminTaskListItem(r, tokenByTask.get(r.task.id) ?? 0, verdictByTask.get(r.task.id) ?? null),
        ),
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
      const { days, since, until } = computeAdminDayWindow(daysBack);

      const dayCol = sql<string>`to_char(${task.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`;
      // 日趋势图只有 4 个桶(active/failed/aborted/completed)。interrupted(部署打断)
      // 在这个粗粒度趋势里折进 aborted —— 二者都是"未自然完成";精确拆分在任务列表/筛选/
      // 徽章处提供。避免为一根堆叠柱新增颜色 token。
      const bucketCol = sql<string>`case
        when ${task.isActive} then 'active'
        when ${task.lastFinishReason} = 'failed' then 'failed'
        when ${task.lastFinishReason} in ('aborted', 'interrupted') then 'aborted'
        else 'completed' end`;

      const rows = await db
        .select({ day: dayCol, bucket: bucketCol, cnt: count() })
        .from(task)
        .where(and(gte(task.createdAt, since), lt(task.createdAt, until)))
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
      const [msgRows, [stepCountRow], [subagentCountRow], [budgetRow], [evalRow]] = await Promise.all([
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
        db.select().from(taskBudget).where(eq(taskBudget.taskId, id)).orderBy(desc(taskBudget.measuredAt)).limit(1),
        db.select().from(taskEval).where(eq(taskEval.taskId, id)).limit(1),
      ]);

      const budget = toBudgetSnapshot(budgetRow);
      const evalResult: TaskEvalResult | null = evalRow
        ? {
            verdict: evalRow.verdict as TaskEvalVerdict,
            confidence: evalRow.confidence,
            reason: evalRow.reason,
            modelId: evalRow.modelId,
            judgedAt: evalRow.judgedAt.getTime(),
            source: evalRow.source as TaskEvalSource,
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
        status: deriveAdminTaskStatus(t),
        isActive: t.isActive,
        messageCount: t.messageCount,
        modelSlug: t.modelSlug ?? null,
        modelProvider: t.modelProvider ?? null,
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
        evalResult,
        isBenchmark: t.isBenchmark,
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
        predictedTokens: s.predictedTokens ?? null,
        toolResultTokensEst: s.toolResultTokensEst ?? null,
        // `saved` derived on read: prefer the raw endpoints (predicted − compacted); fall
        // back to the legacy stored value for pre-0022 rows that lack compacted_tokens.
        compactionSavedTokens:
          s.compactedTokens != null && s.predictedTokens != null
            ? Math.max(0, s.predictedTokens - s.compactedTokens)
            : (s.compactionSavedTokens ?? 0),
        compactedTokens: s.compactedTokens ?? null,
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
     * Lazy — the loadout (assembled system prompt + model-facing tool names) the model was given,
     * for the detail page's Loadout tab. Served from the latest `task_budget` row: content lives
     * on that row beside its token cost, but is large (a full prompt is tens of KB), so it's kept
     * out of the base detail payload and pulled only when the tab opens. Legacy tasks (no snapshot,
     * or a row predating the loadout columns) return all-null.
     */
    async getTaskLoadout(id: string): Promise<TaskLoadout> {
      const [row] = await db
        .select({
          instructions: taskBudget.instructions,
          tools: taskBudget.tools,
          instructionsTokens: taskBudget.instructionsTokens,
          toolsTokens: taskBudget.toolsTokens,
        })
        .from(taskBudget)
        .where(eq(taskBudget.taskId, id))
        .orderBy(desc(taskBudget.measuredAt))
        .limit(1);
      return {
        instructions: row?.instructions ?? null,
        tools: toLoadoutTools(row?.tools),
        instructionsTokens: row?.instructionsTokens ?? null,
        toolsTokens: row?.toolsTokens ?? null,
      };
    },

    /**
     * Lazy — the Context tab's raw-vs-compacted assembly view. Rebuilds both sides
     * READ-ONLY from the durable message log + compaction snapshots (replay only; never calls
     * the LLM, never writes). `step` (1-based, chronological) selects a compaction PASS: only
     * reductions minted at or before that pass are replayed, and the reductions minted at or before it
     * are flagged `activeThroughPass` for the UI to highlight. Omit for the latest/full state.
     * The full transcript is always shown in conversation order — the pass only changes which
     * reductions apply / are highlighted, never which messages are visible. Tasks with no
     * snapshots return `supported: false`.
     */
    async getTaskContext(id: string, step?: number): Promise<AdminTaskContext> {
      const [existing] = await db.select({ id: task.id }).from(task).where(eq(task.id, id)).limit(1);
      if (!existing) throw AppError.notFound("Task not found");

      // Passes + budget. Each step row = (turn it belongs to, in-turn stepIndex) — the same
      // (assistantId, stepIndex) pair the engine stamps onto every reduce snapshot's `origin`.
      // Alignment is positional: message sequenceNumber orders turns, stepIndex orders each turn.
      // Transcript inspection is independent of snapshot availability.
      const [snapRows, stepRows, [budgetRow]] = await Promise.all([
        db
          .select({
            key: taskCompactionSnapshot.key,
            entry: taskCompactionSnapshot.entry,
            evalVerdict: taskCompactionSnapshot.evalVerdict,
          })
          .from(taskCompactionSnapshot)
          .where(and(eq(taskCompactionSnapshot.sourceType, "task"), eq(taskCompactionSnapshot.sourceId, id))),
        db
          .select({
            messageId: taskStepInfo.messageId,
            stepIndex: taskStepInfo.stepIndex,
            predictedTokens: taskStepInfo.predictedTokens,
            compactedTokens: taskStepInfo.compactedTokens,
          })
          .from(taskStepInfo)
          .where(eq(taskStepInfo.taskId, id))
          .orderBy(asc(taskStepInfo.createdAt), asc(taskStepInfo.stepIndex)),
        db.select().from(taskBudget).where(eq(taskBudget.taskId, id)).orderBy(desc(taskBudget.measuredAt)).limit(1),
      ]);
      const budget = toBudgetSnapshot(budgetRow);
      const totalSteps = stepRows.length;

      const msgRows = await db.query.taskMessage.findMany({
        where: eq(taskMessage.taskId, id),
        orderBy: (m, { asc: a }) => [a(m.sequenceNumber), a(m.id)],
      });
      const messages = msgRows.map(toMessage) as unknown as AppMessage[];
      const transcript = await inspectCompaction({ messages, snapshots: [] });
      if (snapRows.length === 0) {
        return {
          supported: false,
          atStep: null,
          passes: [],
          budget,
          inspection: null,
          transcript,
          messages: msgRows.map(toMessage),
        };
      }

      // Chronological step ordinal (1-based) for any (assistantId, stepIndex) — the position of that
      // step row in execution order. Every snapshot's `origin` resolves through this to a pass.
      const ordinalOf = new Map<string, number>();
      stepRows.forEach((s, i) => {
        if (s.messageId) ordinalOf.set(`${s.messageId}:${s.stepIndex}`, i + 1);
      });
      const originOrdinal = (o: StepAddress | undefined): number | null =>
        o != null ? (ordinalOf.get(`${o.assistantId}:${o.stepIndex}`) ?? null) : null;

      const passes = derivePasses(snapRows, stepRows, originOrdinal);

      // A selected step picks a pass CUMULATIVELY: replay every snapshot minted at ≤ that step's
      // ordinal AND mark all of them "active", so an earlier pass's reductions keep their highlight
      // when you step forward — pass 2 = pass 1 + pass 2, never pass 2 alone. Out of range /
      // omitted → latest full state (all snapshots applied, nothing highlighted = the overview).
      // The nav only ever passes a real pass ordinal (1..totalSteps), so `<= totalSteps` lets a pass
      // that landed on the FINAL step still be selected and highlighted.
      let atStep: number | null = null;
      let keptSnapRows = snapRows;
      let newKeys: Set<string> | undefined;
      if (step != null && step >= 1 && step <= totalSteps) {
        atStep = step;
        keptSnapRows = snapRows.filter((s) => {
          const ord = originOrdinal((s.entry as { origin?: StepAddress }).origin);
          return ord != null && ord <= step;
        });
        // Cumulative "active" set = every reduction applied through the selected pass, not just this
        // pass's own delta — a part trimmed on pass 1 stays highlighted while viewing pass 2.
        newKeys = new Set(keptSnapRows.map((s) => s.key));
      }

      // toMessage yields the API DTO; asUIMessages/toModelMessages inside inspectCompaction read the
      // same (role/parts/metadata) shape — mirrors task-repository.loadAllMessages. Full transcript in;
      // never truncated (the pass only gates which reductions replay / highlight).

      const snapshots = keptSnapRows.map((s) => ({ key: s.key, entry: s.entry as SnapshotEntry }));

      // Persisted verdicts, keyed by part addressKey (independent of the selected pass — the stored
      // judgment for a part shows whenever that part is visible). From the separate `eval` column.
      const evalByKey = new Map<string, CompactionEval>();
      for (const s of snapRows) if (s.evalVerdict) evalByKey.set(s.key, s.evalVerdict);

      const inspection = await inspectCompaction({ messages, snapshots, newKeys, evalByKey });
      return { supported: true, atStep, passes, budget, inspection, transcript, messages: msgRows.map(toMessage) };
    },

    /**
     * LLM-as-judge on ONE part's compaction (Context tab's per-part evaluate action), STREAMED as a
     * structured object so the UI renders the verdict as it's written. Reads the FULL raw part from the
     * transcript + the compacted form from the part snapshot. Read-only (no LLM writes). Returns the
     * stream result for the route to pipe via `toTextStreamResponse()`; throws 404 (before any stream
     * starts) when the part doesn't exist or wasn't compacted.
     */
    async streamCompactionEval(id: string, partKey: string) {
      const [existing] = await db
        .select({ id: task.id, isActive: task.isActive })
        .from(task)
        .where(eq(task.id, id))
        .limit(1);
      if (!existing) throw AppError.notFound("Task not found");

      const [snapRows, msgRows] = await Promise.all([
        db
          .select({ key: taskCompactionSnapshot.key, entry: taskCompactionSnapshot.entry })
          .from(taskCompactionSnapshot)
          .where(and(eq(taskCompactionSnapshot.sourceType, "task"), eq(taskCompactionSnapshot.sourceId, id))),
        db.query.taskMessage.findMany({
          where: eq(taskMessage.taskId, id),
          orderBy: (m, { asc: a }) => a(m.sequenceNumber),
        }),
      ]);

      const messages = msgRows.map(toMessage) as unknown as AppMessage[];
      const snapshots = snapRows.map((s) => ({ key: s.key, entry: s.entry as SnapshotEntry }));

      const result = await streamJudge({ messages, snapshots, partKey });
      if (!result) throw AppError.notFound("Part not found or not compacted");

      // Persist the verdict to the snapshot's `eval` column when the stream completes (fire-and-forget) —
      // it then survives reloads / sessions, co-located with the compaction it judges but separate from
      // the engine's `entry` content. ONLY for inactive tasks: on a live task the engine could re-reduce
      // this key concurrently (its put clears eval), and this deferred write would race it back in against
      // now-different content. Active-task evals stay session-only (re-run when needed); no persist race.
      if (!existing.isActive) {
        void (async () => {
          try {
            const verdict = await result.output;
            if (!verdict) return;
            await db
              .update(taskCompactionSnapshot)
              .set({ evalVerdict: verdict })
              .where(
                and(
                  eq(taskCompactionSnapshot.sourceType, "task"),
                  eq(taskCompactionSnapshot.sourceId, id),
                  eq(taskCompactionSnapshot.key, partKey),
                ),
              );
          } catch (err) {
            log.warn("admin.compactionEval.persistFailed", { taskId: id, partKey, err });
          }
        })();
      }

      return result;
    },

    /**
     * Force a task to its terminal aborted state. Writes the durable verdict and
     * returns the owner id so the caller (admin route) can deliver the in-flight
     * AbortSignal via abortManager and notify the owner over WS — symmetric with
     * taskOrchestrator.abort, minus the ownership assertion.
     *
     * Idempotent: a task that is already inactive returns `{ ownerId: null }`.
     */
    async setTaskBenchmark(id: string, value: boolean): Promise<void> {
      const [existing] = await db.select({ id: task.id }).from(task).where(eq(task.id, id)).limit(1);
      if (!existing) throw AppError.notFound("Task not found");
      await db.update(task).set({ isBenchmark: value, updatedAt: new Date() }).where(eq(task.id, id));
      log.info("admin.task.benchmark.updated", { taskId: id, isBenchmark: value });
    },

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

/**
 * Normalize the stored `task_budget.tools` jsonb into the rich `LoadoutTool[]` shape. Tolerates
 * legacy rows that stored a plain `string[]` of tool names (written before the description/schema
 * capture landed): those wrap into name-only entries. Non-array / null → null.
 */
function toLoadoutTools(raw: unknown): LoadoutTool[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.map((t) =>
    typeof t === "string" ? { name: t, description: null, inputSchema: null } : (t as LoadoutTool),
  );
}

/** Latest task_budget row → API snapshot. Shared by getTaskDetail + getTaskContext. */
function toBudgetSnapshot(b: typeof taskBudget.$inferSelect | undefined): TaskBudgetSnapshot | null {
  return b
    ? {
        contextWindow: b.contextWindow,
        instructionsTokens: b.instructionsTokens,
        toolsTokens: b.toolsTokens,
        wEff: b.wEff,
        trigger: b.trigger,
        stop: b.stop,
        modelId: b.modelId ?? null,
        measuredAt: b.measuredAt.getTime(),
      }
    : null;
}

/**
 * Group compaction snapshots into passes by their `origin` step ordinal. A pass = one step that minted
 * ≥1 snapshot. Part snapshots contribute method counts; a summary snapshot marks the pass as a fold
 * (its generation seq). `beforeTokens`/`afterTokens` reuse that step's own compaction telemetry
 * (predicted / compacted). Snapshots without a resolvable `origin` (legacy / isolated path) are skipped
 * — they can't be attributed to a pass; ascending by step.
 */
function derivePasses(
  snapRows: Array<{ key: string; entry: unknown }>,
  stepRows: Array<{
    messageId: string | null;
    stepIndex: number;
    predictedTokens: number | null;
    compactedTokens: number | null;
  }>,
  originOrdinal: (o: StepAddress | undefined) => number | null,
): CompactionPass[] {
  const byOrd = new Map<number, { trimmed: number; llm: number; dropped: number; foldedGen: number | null }>();
  for (const s of snapRows) {
    const entry = s.entry as SnapshotEntry;
    const ord = originOrdinal((entry as { origin?: StepAddress }).origin);
    if (ord == null) continue;
    const r = byOrd.get(ord) ?? { trimmed: 0, llm: 0, dropped: 0, foldedGen: null };
    if (entry.kind === "part") {
      if (entry.method === "trim") r.trimmed += 1;
      else if (entry.method === "llm") r.llm += 1;
      else r.dropped += 1;
    } else if (entry.kind === "summary") {
      r.foldedGen = r.foldedGen == null ? entry.seq : Math.max(r.foldedGen, entry.seq);
    }
    byOrd.set(ord, r);
  }
  return [...byOrd.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([ord, r], i) => {
      const srow = stepRows[ord - 1];
      return {
        index: i + 1,
        step: ord,
        messageId: srow?.messageId ?? null,
        stepIndex: srow?.stepIndex,
        changedKeys: snapRows
          .filter((row) => originOrdinal((row.entry as { origin?: StepAddress }).origin) === ord)
          .map((row) => row.key),
        beforeTokens: srow?.predictedTokens ?? null,
        afterTokens: srow?.compactedTokens ?? null,
        trimmed: r.trimmed,
        llm: r.llm,
        dropped: r.dropped,
        foldedGen: r.foldedGen,
      };
    });
}

function toAdminTaskListItem(r: JoinedRow, totalTokens: number, evalVerdict: string | null): AdminTaskListItem {
  const t = r.task;
  return {
    id: t.id,
    title: t.title ?? null,
    status: deriveAdminTaskStatus(t),
    isActive: t.isActive,
    messageCount: t.messageCount,
    totalTokens,
    modelSlug: t.modelSlug ?? null,
    scheduleId: t.scheduleId ?? null,
    createdAt: t.createdAt.getTime(),
    updatedAt: t.updatedAt.getTime(),
    awaitingUserInputAt: t.awaitingUserInputAt?.getTime() ?? null,
    user: r.userId ? { id: r.userId, email: r.userEmail ?? "", name: r.userName ?? null } : null,
    isBenchmark: t.isBenchmark,
    evalVerdict,
  };
}
