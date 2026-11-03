/**
 * admin-evaluation-service — rule-based agent quality overview for the admin Evaluations page.
 *
 * Every metric is aggregated on read from persisted runtime facts (no rollup tables, no LLM judge):
 *   - task.last_finish_reason / is_active   → settled, success
 *   - task_step_info (one row per LLM step)  → turns, steps, tool calls, latency, HITL tool calls
 *   - task_message.feedback                  → 👍/👎
 *   - model_usage.cost_usd                   → cost (priced at write time; legacy rows without it
 *                                              are estimated with the current price table)
 *
 * Cohort = tasks CREATED in the window (UTC days, today included). The query also covers the
 * same-length window before it, so KPI deltas come from the same SQL (`period` column).
 *
 * Privacy: metrics only — never message / prompt content.
 */

import { sql, type SQL } from "drizzle-orm";

import {
  TOOL_NAME_ASK_USER_QUESTION,
  TOOL_NAME_CONFIRM,
  TOOL_NAME_DRAFT_SCHEDULE,
  TOOL_NAME_GATE,
  type ConfigVersionBreakdown,
  type EvaluationDailyPoint,
  type EvaluationJudgeStats,
  type EvaluationKpis,
  type EvaluationOverview,
  type EvaluationSignal,
  type EvaluationSource,
  type EvaluationTaskList,
  type EvaluationTaskRow,
  type EvaluationVersionTaskList,
  type TaskEvalResult,
  type TaskEvalSource,
  type TaskEvalVerdict,
  type TaskRunEvalDetail,
} from "@aibuddy/common";

import type { Database } from "@/db";
import { createTaskEvaluationEvidenceRepository } from "@/repositories/task-evaluation-evidence-repository";
import { createModelPriceTable } from "@/services/model-price-table";
import { judgeTaskById } from "@/services/task-eval-judge-service";
import { createTaskEvaluationEvidenceService } from "@/services/task-evaluation-evidence-service";
import { judgeTaskRun, loadTaskRunEval } from "@/services/task-run-eval-judge-service";

const DAY_MS = 24 * 60 * 60 * 1000;
const STEP_BIN_CAP = 11;
const TOP_TOOLS = 12;

const CLARIFY_TOOLS = [TOOL_NAME_ASK_USER_QUESTION];
const APPROVAL_TOOLS = [TOOL_NAME_CONFIRM, TOOL_NAME_GATE, TOOL_NAME_DRAFT_SCHEDULE];
const ABNORMAL_FINISH = ["length", "error", "content-filter"];

type Period = "current" | "previous";

type ConfigVersionRow = {
  config_hash: string;
  model_slug: string | null;
  latest_task_at: number;
  tasks: number;
  settled: number;
  succeeded: number;
  judged: number;
  judge_passed: number;
};

type TaskDayRow = {
  day: string;
  period: Period;
  total: number;
  settled: number;
  succeeded: number;
  intervened: number;
  clarify: number;
  approval: number;
  user_abort: number;
  negative: number;
  loop_count: number;
};

type TurnDayRow = {
  day: string;
  p95: number | null;
};

type TurnPeriodRow = {
  period: Period;
  turns: number;
  avg_steps: number | null;
  avg_tool_calls: number | null;
  abnormal: number;
  p50: number | null;
  p95: number | null;
};

type CostRow = {
  day: string;
  period: Period;
  source: string;
  model_id: string;
  /** true = rows carry a write-time cost_usd; false = legacy rows, estimated from tokens. */
  priced: boolean;
  stored_cost: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
};

/** Postgres text array literal from trusted in-code constants (tool names, finish reasons). */
const textArray = (values: string[]): SQL => sql.raw(`ARRAY[${values.map((v) => `'${v}'`).join(",")}]::text[]`);

const pct = (num: number, den: number): number | null => (den > 0 ? (num / den) * 100 : null);

function buildJudgeStats(
  row: { judged: number; passed: number; partial_count: number; failed_count: number } | undefined,
  settled: number,
): EvaluationJudgeStats | null {
  if (!row || row.judged === 0) return null;
  return {
    judged: row.judged,
    coverage: pct(row.judged, settled),
    passedRate: pct(row.passed, row.judged),
    partialRate: pct(row.partial_count, row.judged),
    failedRate: pct(row.failed_count, row.judged),
  };
}

function sourceCondition(source: EvaluationSource): SQL {
  if (source === "manual") return sql`AND t.schedule_id IS NULL`;
  if (source === "scheduled") return sql`AND t.schedule_id IS NOT NULL`;
  return sql``;
}

/** UTC-day window: `days` days ending today (inclusive), plus the same-length window before it. */
function windowFor(days: number) {
  const todayStart = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z").getTime();
  return {
    todayStart,
    until: new Date(todayStart + DAY_MS).toISOString(),
    since: new Date(todayStart + DAY_MS - days * DAY_MS).toISOString(),
    prevSince: new Date(todayStart + DAY_MS - 2 * days * DAY_MS).toISOString(),
  };
}

/** `cohort` CTE — tasks created in the current + previous window, tagged by `period` and UTC `day`. */
function cohortSql(days: number, source: EvaluationSource): SQL {
  const w = windowFor(days);
  return sql`
    cohort AS (
      SELECT t.id, t.is_active, t.last_finish_reason,
             to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
             CASE WHEN t.created_at >= ${w.since}::timestamptz THEN 'current' ELSE 'previous' END AS period
        FROM task t
       WHERE t.created_at >= ${w.prevSince}::timestamptz AND t.created_at < ${w.until}::timestamptz
             ${sourceCondition(source)}
    )`;
}

/** `facts` CTE over `cohort` — the per-task flags every metric and drill-down is defined on. */
const FACTS_SQL = sql`
  facts AS (
    SELECT c.*,
           EXISTS (SELECT 1 FROM task_message m WHERE m.task_id = c.id AND m.feedback = 'down') AS negative,
           EXISTS (SELECT 1 FROM task_step_info s WHERE s.task_id = c.id
                    AND jsonb_exists_any(s.tool_names, ${textArray(CLARIFY_TOOLS)})) AS clarify,
           EXISTS (SELECT 1 FROM task_step_info s WHERE s.task_id = c.id
                    AND jsonb_exists_any(s.tool_names, ${textArray(APPROVAL_TOOLS)})) AS approval,
           EXISTS (SELECT 1 FROM (
                     SELECT (array_agg(s.finish_reason ORDER BY s.step_index DESC))[1] AS last_finish
                       FROM task_step_info s WHERE s.task_id = c.id GROUP BY s.message_id
                   ) turn WHERE turn.last_finish = ANY(${textArray(ABNORMAL_FINISH)})) AS abnormal,
           EXISTS (
             SELECT 1
               FROM task_step_info s,
                    jsonb_array_elements_text(s.tool_names) AS tool_name
              WHERE s.task_id = c.id
                    AND jsonb_typeof(s.tool_names) = 'array'
              GROUP BY s.message_id, tool_name
             HAVING count(*) >= 3
           ) AS loop_detected
      FROM cohort c
  )`;

// Metric definitions as predicates over `facts` — shared by the KPI counts and the drill-down
// lists, so a number and the tasks behind it can never disagree.
const SETTLED = sql`NOT is_active`;
const SUCCEEDED = sql`(NOT is_active AND NOT negative AND coalesce(last_finish_reason, 'completed') = 'completed')`;
const USER_ABORT = sql`(NOT is_active AND last_finish_reason = 'aborted')`;
const INTERVENED = sql`(NOT is_active AND (clarify OR approval OR negative OR last_finish_reason = 'aborted'))`;

const SIGNAL_PREDICATE: Record<Exclude<EvaluationSignal, "costly" | "slow">, SQL> = {
  unsuccessful: sql`(${SETTLED} AND NOT ${SUCCEEDED})`,
  intervened: INTERVENED,
  clarify: sql`(${SETTLED} AND clarify)`,
  approval: sql`(${SETTLED} AND approval)`,
  userAbort: USER_ABORT,
  negativeFeedback: sql`(${SETTLED} AND negative)`,
  abnormalFinish: sql`abnormal`,
  loop: sql`loop_detected`,
};

const DRILL_DOWN_LIMIT = 50;

export function createAdminEvaluationService(db: Database) {
  const prices = createModelPriceTable(db);
  const evidence = createTaskEvaluationEvidenceService(createTaskEvaluationEvidenceRepository(db));
  return {
    async getEvaluationOverview(query: { days: number; source: EvaluationSource }): Promise<EvaluationOverview> {
      const { days, source } = query;
      const { todayStart } = windowFor(days);
      const cohort = cohortSql(days, source);
      // One row per turn = the steps of one assistant message.
      const turns = sql`
        turns AS (
          SELECT c.day, c.period,
                 count(*)::int AS steps,
                 coalesce(sum(s.tool_call_count), 0)::int AS tool_calls,
                 sum(s.duration_ms)::float8 AS duration_ms,
                 (array_agg(s.finish_reason ORDER BY s.step_index DESC))[1] AS last_finish
            FROM task_step_info s JOIN cohort c ON c.id = s.task_id
           GROUP BY c.day, c.period, s.task_id, s.message_id
        )`;

      const [
        taskDays,
        turnDays,
        turnPeriods,
        stepLatency,
        stepBins,
        tools,
        feedback,
        costs,
        judgeRows,
        configVersionRows,
      ] = await Promise.all([
        db.execute<TaskDayRow>(sql`
            WITH ${cohort}, ${FACTS_SQL}
            SELECT day, period,
                   count(*)::int AS total,
                   count(*) FILTER (WHERE ${SETTLED})::int AS settled,
                   count(*) FILTER (WHERE ${SUCCEEDED})::int AS succeeded,
                   count(*) FILTER (WHERE ${INTERVENED})::int AS intervened,
                   count(*) FILTER (WHERE ${SIGNAL_PREDICATE.clarify})::int AS clarify,
                   count(*) FILTER (WHERE ${SIGNAL_PREDICATE.approval})::int AS approval,
                   count(*) FILTER (WHERE ${USER_ABORT})::int AS user_abort,
                   count(*) FILTER (WHERE ${SIGNAL_PREDICATE.negativeFeedback})::int AS negative,
                   count(*) FILTER (WHERE loop_detected)::int AS loop_count
              FROM facts
             GROUP BY day, period`),
        db.execute<TurnDayRow>(sql`
            WITH ${cohort}, ${turns}
            SELECT day, percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms) AS p95
              FROM turns WHERE period = 'current' GROUP BY day`),
        db.execute<TurnPeriodRow>(sql`
            WITH ${cohort}, ${turns}
            SELECT period,
                   count(*)::int AS turns,
                   avg(steps)::float8 AS avg_steps,
                   avg(tool_calls)::float8 AS avg_tool_calls,
                   count(*) FILTER (WHERE last_finish = ANY(${textArray(ABNORMAL_FINISH)}))::int AS abnormal,
                   percentile_cont(0.5) WITHIN GROUP (ORDER BY duration_ms) AS p50,
                   percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms) AS p95
              FROM turns GROUP BY period`),
        db.execute<{ p50: number | null; p95: number | null }>(sql`
            WITH ${cohort}
            SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY s.duration_ms) AS p50,
                   percentile_cont(0.95) WITHIN GROUP (ORDER BY s.duration_ms) AS p95
              FROM task_step_info s JOIN cohort c ON c.id = s.task_id
             WHERE c.period = 'current' AND s.duration_ms IS NOT NULL`),
        db.execute<{ bucket: number; turns: number }>(sql`
            WITH ${cohort}, ${turns}
            SELECT least(steps, ${STEP_BIN_CAP})::int AS bucket, count(*)::int AS turns
              FROM turns WHERE period = 'current' GROUP BY 1`),
        db.execute<{ name: string; calls: number }>(sql`
            WITH ${cohort}
            SELECT name, count(*)::int AS calls
              FROM task_step_info s JOIN cohort c ON c.id = s.task_id,
                   jsonb_array_elements_text(s.tool_names) AS name
             WHERE c.period = 'current' AND jsonb_typeof(s.tool_names) = 'array'
             GROUP BY name ORDER BY calls DESC`),
        db.execute<{ period: Period; messages: number; rated: number; down: number }>(sql`
            WITH ${cohort}
            SELECT c.period,
                   count(*)::int AS messages,
                   count(m.feedback)::int AS rated,
                   count(*) FILTER (WHERE m.feedback = 'down')::int AS down
              FROM task_message m JOIN cohort c ON c.id = m.task_id
             WHERE m.role = 'assistant'
             GROUP BY c.period`),
        db.execute<CostRow>(sql`
            WITH ${cohort}
            SELECT c.day, c.period, u.source, u.model_id,
                   (u.cost_usd IS NOT NULL) AS priced,
                   coalesce(sum(u.cost_usd), 0)::float8 AS stored_cost,
                   sum(u.input_tokens)::float8 AS input_tokens,
                   sum(u.output_tokens)::float8 AS output_tokens,
                   coalesce(sum(u.cache_read_tokens), 0)::float8 AS cache_read_tokens,
                   coalesce(sum(u.cache_write_tokens), 0)::float8 AS cache_write_tokens
              FROM model_usage u JOIN cohort c ON u.task_id = c.id::text
             GROUP BY c.day, c.period, u.source, u.model_id, priced`),
        db.execute<{ judged: number; passed: number; partial_count: number; failed_count: number }>(sql`
            WITH ${cohort}, ${FACTS_SQL}
            SELECT
              count(*) FILTER (WHERE te.id IS NOT NULL)::int AS judged,
              count(*) FILTER (WHERE te.verdict = 'passed')::int AS passed,
              count(*) FILTER (WHERE te.verdict = 'partial')::int AS partial_count,
              count(*) FILTER (WHERE te.verdict = 'failed')::int AS failed_count
            FROM facts f
            LEFT JOIN task_eval te ON te.task_id = f.id
            WHERE f.period = 'current' AND NOT f.is_active`),
        db.execute<ConfigVersionRow>(sql`
            WITH ${cohort}, ${FACTS_SQL},
            budget_latest AS (
              SELECT DISTINCT ON (task_id)
                task_id, LEFT(md5(instructions), 12) AS config_hash
              FROM task_budget WHERE instructions IS NOT NULL
              ORDER BY task_id, measured_at DESC
            ),
            judge_latest AS (
              SELECT DISTINCT ON (task_id) task_id, verdict
              FROM task_eval ORDER BY task_id, judged_at DESC
            )
            SELECT
              COALESCE(bl.config_hash, 'unknown') AS config_hash,
              tk.model_slug,
              (EXTRACT(EPOCH FROM max(tk.created_at)) * 1000)::bigint AS latest_task_at,
              count(*)::int AS tasks,
              count(*) FILTER (WHERE NOT f.is_active)::int AS settled,
              count(*) FILTER (WHERE NOT f.is_active AND NOT f.negative
                AND COALESCE(f.last_finish_reason, 'completed') = 'completed')::int AS succeeded,
              count(*) FILTER (WHERE jl.verdict IS NOT NULL)::int AS judged,
              count(*) FILTER (WHERE jl.verdict = 'passed')::int AS judge_passed
            FROM facts f
            JOIN task tk ON tk.id = f.id
            LEFT JOIN budget_latest bl ON bl.task_id = f.id
            LEFT JOIN judge_latest jl ON jl.task_id = f.id
            WHERE f.period = 'current'
            GROUP BY COALESCE(bl.config_hash, 'unknown'), tk.model_slug
            ORDER BY latest_task_at DESC
            LIMIT 10`),
      ]);

      // ── Cost: stored write-time cost; legacy rows (no cost_usd) estimated at current prices ──
      const costByDay = new Map<string, number>();
      // null until the period has any metered row — pre-metering history must read "unknown", not $0.
      const costByPeriod: Record<Period, number | null> = { current: null, previous: null };
      const costBySource = new Map<string, number>();
      const costByModel = new Map<string, number>();
      const unpriced = new Set<string>();
      for (const r of costs) {
        costByPeriod[r.period] ??= 0;
        const cost = r.priced
          ? r.stored_cost
          : await prices.costFor(r.model_id, {
              inputTokens: r.input_tokens,
              outputTokens: r.output_tokens,
              cacheReadTokens: r.cache_read_tokens,
              cacheWriteTokens: r.cache_write_tokens,
            });
        if (cost == null) {
          unpriced.add(r.model_id);
          continue;
        }
        costByPeriod[r.period] = (costByPeriod[r.period] ?? 0) + cost;
        if (r.period === "current") {
          costByDay.set(r.day, (costByDay.get(r.day) ?? 0) + cost);
          costBySource.set(r.source, (costBySource.get(r.source) ?? 0) + cost);
          costByModel.set(r.model_id, (costByModel.get(r.model_id) ?? 0) + cost);
        }
      }

      // ── KPIs per window ──
      const sumTasks = (period: Period) =>
        taskDays
          .filter((r) => r.period === period)
          .reduce(
            (acc, r) => ({
              total: acc.total + r.total,
              settled: acc.settled + r.settled,
              succeeded: acc.succeeded + r.succeeded,
              intervened: acc.intervened + r.intervened,
              clarify: acc.clarify + r.clarify,
              approval: acc.approval + r.approval,
              userAbort: acc.userAbort + r.user_abort,
              negative: acc.negative + r.negative,
              loopCount: acc.loopCount + r.loop_count,
            }),
            {
              total: 0,
              settled: 0,
              succeeded: 0,
              intervened: 0,
              clarify: 0,
              approval: 0,
              userAbort: 0,
              negative: 0,
              loopCount: 0,
            },
          );
      const judgeRow = judgeRows[0];
      const buildKpis = (period: Period): EvaluationKpis => {
        const t = sumTasks(period);
        const fb = feedback.find((r) => r.period === period);
        const judged = period === "current" ? (judgeRow?.judged ?? 0) : 0;
        const passed = period === "current" ? (judgeRow?.passed ?? 0) : 0;
        return {
          tasks: t.total,
          settled: t.settled,
          successRate: pct(t.succeeded, t.settled),
          interventionRate: pct(t.intervened, t.settled),
          negativeFeedbackRate: fb ? pct(fb.down, fb.rated) : null,
          feedbackCoverage: fb ? pct(fb.rated, fb.messages) : null,
          ratedReplies: fb?.rated ?? 0,
          costPerTask: t.total > 0 && costByPeriod[period] != null ? costByPeriod[period] / t.total : null,
          turnP95Ms: turnPeriods.find((r) => r.period === period)?.p95 ?? null,
          judgeSuccessRate: pct(passed, judged),
          judgeCoverage: pct(judged, t.settled),
        };
      };

      // ── Daily series (current window, zero-filled) ──
      const taskByDay = new Map(taskDays.filter((r) => r.period === "current").map((r) => [r.day, r]));
      const p95ByDay = new Map(turnDays.map((r) => [r.day, r.p95]));
      const today = new Date(todayStart).toISOString().slice(0, 10);
      const daily: EvaluationDailyPoint[] = [];
      for (let i = days - 1; i >= 0; i--) {
        const date = new Date(todayStart - i * DAY_MS).toISOString().slice(0, 10);
        const r = taskByDay.get(date);
        const tasks = r?.total ?? 0;
        const settled = r?.settled ?? 0;
        daily.push({
          date,
          tasks,
          settled,
          successRate: pct(r?.succeeded ?? 0, settled),
          interventionRate: pct(r?.intervened ?? 0, settled),
          costPerTask: tasks > 0 ? (costByDay.get(date) ?? 0) / tasks : null,
          turnP95Ms: p95ByDay.get(date) ?? null,
          pending: date === today,
        });
      }

      const current = sumTasks("current");
      const turnCurrent = turnPeriods.find((r) => r.period === "current");
      const binCounts = new Map(stepBins.map((b) => [b.bucket, b.turns]));

      return {
        days,
        source,
        current: buildKpis("current"),
        previous: buildKpis("previous"),
        daily,
        interventions: {
          intervened: current.intervened,
          settled: current.settled,
          reasons: {
            clarify: current.clarify,
            approval: current.approval,
            userAbort: current.userAbort,
            negativeFeedback: current.negative,
          },
        },
        trajectory: {
          turns: turnCurrent?.turns ?? 0,
          avgSteps: turnCurrent?.avg_steps ?? null,
          avgToolCalls: turnCurrent?.avg_tool_calls ?? null,
          abnormalFinishRate: turnCurrent ? pct(turnCurrent.abnormal, turnCurrent.turns) : null,
          bins: Array.from({ length: STEP_BIN_CAP }, (_, i) => ({
            label: i + 1 === STEP_BIN_CAP ? `${STEP_BIN_CAP}+` : String(i + 1),
            turns: binCounts.get(i + 1) ?? 0,
          })),
          loopedTasks: current.loopCount,
          loopRate: pct(current.loopCount, current.settled),
        },
        tools: tools.slice(0, TOP_TOOLS).map((r) => ({ name: r.name, calls: r.calls })),
        totalToolCalls: tools.reduce((a, r) => a + r.calls, 0),
        latency: {
          turnP50Ms: turnCurrent?.p50 ?? null,
          turnP95Ms: turnCurrent?.p95 ?? null,
          stepP50Ms: stepLatency[0]?.p50 ?? null,
          stepP95Ms: stepLatency[0]?.p95 ?? null,
        },
        costBySource: [...costBySource.entries()]
          .map(([name, cost]) => ({ source: name, cost }))
          .sort((a, b) => b.cost - a.cost),
        costByModel: [...costByModel.entries()]
          .map(([modelId, cost]) => ({ modelId, cost }))
          .sort((a, b) => b.cost - a.cost),
        unpricedModels: [...unpriced],
        judgeStats: buildJudgeStats(judgeRows[0], current.settled),
        configVersions: configVersionRows.map(
          (r, i, arr): ConfigVersionBreakdown => ({
            hash: r.config_hash,
            label: `v${arr.length - i}`,
            modelSlug: r.model_slug,
            tasks: r.tasks,
            settled: r.settled,
            successRate: pct(r.succeeded, r.settled),
            judgeSuccessRate: pct(r.judge_passed, r.judged),
            judgeCoverage: pct(r.judged, r.settled),
            latestTaskAt: Number(r.latest_task_at),
          }),
        ),
      };
    },

    async listEvaluationTasks(query: {
      days: number;
      source: EvaluationSource;
      signal: EvaluationSignal;
    }): Promise<EvaluationTaskList> {
      const { days, source, signal } = query;
      const cohort = cohortSql(days, source);

      // costly / slow use a P75 threshold computed from the cohort rather than TRUE.
      // A separate pre-query is cheaper than embedding a correlated percentile subquery.
      let signalPredicate: SQL;
      if (signal === "costly") {
        const thresh = await db.execute<{ threshold: number | null }>(sql`
          WITH ${cohort}
          SELECT percentile_cont(0.75) WITHIN GROUP (ORDER BY task_cost) AS threshold
            FROM (
              SELECT u.task_id, sum(u.cost_usd) AS task_cost
                FROM model_usage u JOIN cohort c ON u.task_id = c.id::text
               WHERE c.period = 'current' AND u.cost_usd IS NOT NULL
               GROUP BY u.task_id
            ) sub`);
        const t = thresh[0]?.threshold;
        signalPredicate =
          t != null && t > 0
            ? sql`id::text IN (
                SELECT u.task_id FROM model_usage u
                 WHERE u.cost_usd IS NOT NULL
                 GROUP BY u.task_id HAVING sum(u.cost_usd) >= ${t}
              )`
            : sql`EXISTS (SELECT 1 FROM model_usage u WHERE u.task_id = id::text AND u.cost_usd IS NOT NULL)`;
      } else if (signal === "slow") {
        const thresh = await db.execute<{ threshold: number | null }>(sql`
          WITH ${cohort}
          SELECT percentile_cont(0.75) WITHIN GROUP (ORDER BY max_turn_ms) AS threshold
            FROM (
              SELECT task_id, max(turn_ms) AS max_turn_ms
                FROM (
                  SELECT s.task_id, s.message_id, sum(s.duration_ms) AS turn_ms
                    FROM task_step_info s JOIN cohort c ON s.task_id = c.id
                   WHERE c.period = 'current' AND s.duration_ms IS NOT NULL
                   GROUP BY s.task_id, s.message_id
                ) turns
               GROUP BY task_id
            ) sub`);
        const t = thresh[0]?.threshold;
        signalPredicate =
          t != null && t > 0
            ? sql`id IN (
                SELECT task_id
                  FROM (
                    SELECT s.task_id, max(turn_ms) AS max_turn_ms
                      FROM (
                        SELECT task_id, message_id, sum(duration_ms) AS turn_ms
                          FROM task_step_info WHERE duration_ms IS NOT NULL
                         GROUP BY task_id, message_id
                      ) turns
                     GROUP BY task_id
                  ) ts WHERE ts.max_turn_ms >= ${t}
              )`
            : sql`EXISTS (SELECT 1 FROM task_step_info s WHERE s.task_id = id AND s.duration_ms IS NOT NULL)`;
      } else {
        signalPredicate = SIGNAL_PREDICATE[signal];
      }

      const [rows, costs] = await Promise.all([
        db.execute<TaskDrillRow>(sql`
          WITH ${cohort}, ${FACTS_SQL},
          turn AS (
            SELECT s.task_id, s.message_id, count(*)::int AS steps, sum(s.duration_ms)::float8 AS duration_ms
              FROM task_step_info s JOIN cohort c ON c.id = s.task_id
             WHERE c.period = 'current'
             GROUP BY s.task_id, s.message_id
          ),
          turn_stats AS (
            SELECT task_id, count(*)::int AS turns, sum(steps)::int AS steps, max(duration_ms) AS max_turn_ms
              FROM turn GROUP BY task_id
          ),
          -- Predicates use bare facts columns, so evaluate them before joining task (which shares names).
          matched AS (
            SELECT id, last_finish_reason, is_active, abnormal, loop_detected,
                   ${SUCCEEDED} AS succeeded, ${INTERVENED} AS intervened, ${USER_ABORT} AS user_abort,
                   ${SIGNAL_PREDICATE.clarify} AS clarify, ${SIGNAL_PREDICATE.approval} AS approval,
                   ${SIGNAL_PREDICATE.negativeFeedback} AS negative
              FROM facts
             WHERE period = 'current' AND ${signalPredicate}
          )
          SELECT m.*, t.title, t.created_at, (t.schedule_id IS NOT NULL) AS scheduled,
                 coalesce(ts.turns, 0) AS turns, coalesce(ts.steps, 0) AS steps, ts.max_turn_ms,
                 te.verdict AS eval_verdict, te.confidence AS eval_confidence,
                 te.reason AS eval_reason, te.model_id AS eval_model_id,
                 (extract(epoch from te.judged_at) * 1000)::float8 AS eval_judged_at_ms,
                 te.source AS eval_source
            FROM matched m
            JOIN task t ON t.id = m.id
            LEFT JOIN turn_stats ts ON ts.task_id = m.id
            LEFT JOIN task_eval te ON te.task_id = m.id`),
        db.execute<TaskCostRow>(sql`
          WITH ${cohort}
          SELECT u.task_id, u.model_id, (u.cost_usd IS NOT NULL) AS priced,
                 coalesce(sum(u.cost_usd), 0)::float8 AS stored_cost,
                 sum(u.input_tokens)::float8 AS input_tokens,
                 sum(u.output_tokens)::float8 AS output_tokens,
                 coalesce(sum(u.cache_read_tokens), 0)::float8 AS cache_read_tokens,
                 coalesce(sum(u.cache_write_tokens), 0)::float8 AS cache_write_tokens
            FROM model_usage u JOIN cohort c ON u.task_id = c.id::text
           WHERE c.period = 'current'
           GROUP BY u.task_id, u.model_id, priced`),
      ]);

      // Same pricing rule as the overview: stored write-time cost, legacy rows estimated.
      const costByTask = new Map<string, number>();
      for (const r of costs) {
        const cost = r.priced
          ? r.stored_cost
          : await prices.costFor(r.model_id, {
              inputTokens: r.input_tokens,
              outputTokens: r.output_tokens,
              cacheReadTokens: r.cache_read_tokens,
              cacheWriteTokens: r.cache_write_tokens,
            });
        if (cost != null) costByTask.set(r.task_id, (costByTask.get(r.task_id) ?? 0) + cost);
      }

      const items = rows.map((r) => toEvaluationTaskRow(r, costByTask.get(r.id) ?? null));
      const byNewest = (a: EvaluationTaskRow, b: EvaluationTaskRow) => b.createdAt - a.createdAt;
      const sorter =
        signal === "costly"
          ? (a: EvaluationTaskRow, b: EvaluationTaskRow) => (b.cost ?? -1) - (a.cost ?? -1)
          : signal === "slow"
            ? (a: EvaluationTaskRow, b: EvaluationTaskRow) => (b.maxTurnMs ?? -1) - (a.maxTurnMs ?? -1)
            : byNewest;

      return { signal, total: items.length, items: items.sort(sorter).slice(0, DRILL_DOWN_LIMIT) };
    },

    async listTasksByVersion(query: {
      days: number;
      source: EvaluationSource;
      configHash: string;
      modelSlug?: string;
    }): Promise<EvaluationVersionTaskList> {
      const { days, source, configHash, modelSlug } = query;
      const cohort = cohortSql(days, source);
      const modelFilter = modelSlug != null ? sql`AND t.model_slug = ${modelSlug}` : sql``;

      const [rows, costs] = await Promise.all([
        db.execute<TaskDrillRow>(sql`
          WITH ${cohort}, ${FACTS_SQL},
          budget_latest AS (
            SELECT DISTINCT ON (task_id)
              task_id, LEFT(md5(instructions), 12) AS config_hash
            FROM task_budget WHERE instructions IS NOT NULL
            ORDER BY task_id, measured_at DESC
          ),
          turn AS (
            SELECT s.task_id, s.message_id, count(*)::int AS steps, sum(s.duration_ms)::float8 AS duration_ms
              FROM task_step_info s JOIN cohort c ON c.id = s.task_id
             WHERE c.period = 'current'
             GROUP BY s.task_id, s.message_id
          ),
          turn_stats AS (
            SELECT task_id, count(*)::int AS turns, sum(steps)::int AS steps, max(duration_ms) AS max_turn_ms
              FROM turn GROUP BY task_id
          ),
          matched AS (
            SELECT f.id, f.last_finish_reason, f.is_active, f.abnormal, f.loop_detected,
                   ${SUCCEEDED} AS succeeded, ${INTERVENED} AS intervened, ${USER_ABORT} AS user_abort,
                   ${SIGNAL_PREDICATE.clarify} AS clarify, ${SIGNAL_PREDICATE.approval} AS approval,
                   ${SIGNAL_PREDICATE.negativeFeedback} AS negative
              FROM facts f
              LEFT JOIN budget_latest bl ON bl.task_id = f.id
             WHERE f.period = 'current'
               AND COALESCE(bl.config_hash, 'unknown') = ${configHash}
          )
          SELECT m.*, t.title, t.created_at, (t.schedule_id IS NOT NULL) AS scheduled,
                 coalesce(ts.turns, 0) AS turns, coalesce(ts.steps, 0) AS steps, ts.max_turn_ms,
                 te.verdict AS eval_verdict, te.confidence AS eval_confidence,
                 te.reason AS eval_reason, te.model_id AS eval_model_id,
                 (extract(epoch from te.judged_at) * 1000)::float8 AS eval_judged_at_ms,
                 te.source AS eval_source
            FROM matched m
            JOIN task t ON t.id = m.id
            LEFT JOIN turn_stats ts ON ts.task_id = m.id
            LEFT JOIN task_eval te ON te.task_id = m.id
           WHERE 1=1 ${modelFilter}
           ORDER BY t.created_at DESC
           LIMIT ${DRILL_DOWN_LIMIT}`),
        db.execute<TaskCostRow>(sql`
          WITH ${cohort}
          SELECT u.task_id, u.model_id, (u.cost_usd IS NOT NULL) AS priced,
                 coalesce(sum(u.cost_usd), 0)::float8 AS stored_cost,
                 sum(u.input_tokens)::float8 AS input_tokens,
                 sum(u.output_tokens)::float8 AS output_tokens,
                 coalesce(sum(u.cache_read_tokens), 0)::float8 AS cache_read_tokens,
                 coalesce(sum(u.cache_write_tokens), 0)::float8 AS cache_write_tokens
            FROM model_usage u JOIN cohort c ON u.task_id = c.id::text
           WHERE c.period = 'current'
           GROUP BY u.task_id, u.model_id, priced`),
      ]);

      const costByTask = new Map<string, number>();
      for (const r of costs) {
        const cost = r.priced
          ? r.stored_cost
          : await prices.costFor(r.model_id, {
              inputTokens: r.input_tokens,
              outputTokens: r.output_tokens,
              cacheReadTokens: r.cache_read_tokens,
              cacheWriteTokens: r.cache_write_tokens,
            });
        if (cost != null) costByTask.set(r.task_id, (costByTask.get(r.task_id) ?? 0) + cost);
      }

      const items = rows
        .map((r) => toEvaluationTaskRow(r, costByTask.get(r.id) ?? null))
        .sort((a, b) => b.createdAt - a.createdAt);

      return { configHash, modelSlug: modelSlug ?? null, total: items.length, items };
    },

    getTaskEvaluationEvidence: evidence.getSnapshot,

    async getTaskRunEval(taskId: string): Promise<TaskRunEvalDetail | null> {
      return loadTaskRunEval(taskId);
    },

    async requestTaskRunJudge(taskId: string): Promise<{ status: "queued" | "pending" }> {
      await evidence.getReviewSnapshot(taskId);
      const existing = await loadTaskRunEval(taskId);
      if (existing?.status === "pending") return { status: "pending" };
      // Fire-and-forget: insert pending row + run judge async (re-evaluation always allowed)
      void judgeTaskRun(taskId).catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        void import("@/lib/logger").then(({ createLogger }) =>
          createLogger("admin-eval").error("run_eval.request_failed", { taskId, err: msg }, "Run eval failed"),
        );
      });
      return { status: "queued" as const };
    },

    async judgeTasksBatch(): Promise<{ queued: number }> {
      const pendingRows = await db.execute<{ id: string }>(sql`
        SELECT t.id
          FROM task t
         WHERE t.is_benchmark = true
           AND t.is_active = false
           AND t.last_finish_reason IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM task_eval te WHERE te.task_id = t.id)
         ORDER BY t.created_at DESC
         LIMIT 100
      `);
      const ids = pendingRows.map((r) => r.id);
      void (async () => {
        for (const id of ids) {
          try {
            await judgeTaskById(id);
          } catch {
            // single-task failure doesn't stop the batch
          }
        }
      })();
      return { queued: ids.length };
    },
  };
}

type TaskDrillRow = {
  id: string;
  title: string | null;
  created_at: Date | string;
  scheduled: boolean;
  last_finish_reason: string | null;
  is_active: boolean;
  succeeded: boolean;
  intervened: boolean;
  user_abort: boolean;
  clarify: boolean;
  approval: boolean;
  negative: boolean;
  abnormal: boolean;
  loop_detected: boolean;
  turns: number;
  steps: number;
  max_turn_ms: number | null;
  eval_verdict: string | null;
  eval_confidence: number | null;
  eval_reason: string | null;
  eval_model_id: string | null;
  eval_judged_at_ms: number | null;
  eval_source: string | null;
};

type TaskCostRow = {
  task_id: string;
  model_id: string;
  priced: boolean;
  stored_cost: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
};

function toEvaluationTaskRow(r: TaskDrillRow, cost: number | null): EvaluationTaskRow {
  const signals: EvaluationSignal[] = [];
  if (!r.is_active && !r.succeeded) signals.push("unsuccessful");
  if (r.intervened) signals.push("intervened");
  if (r.clarify) signals.push("clarify");
  if (r.approval) signals.push("approval");
  if (r.user_abort) signals.push("userAbort");
  if (r.negative) signals.push("negativeFeedback");
  if (r.abnormal) signals.push("abnormalFinish");
  if (r.loop_detected) signals.push("loop");

  const evalResult: TaskEvalResult | null =
    r.eval_verdict && r.eval_model_id && r.eval_judged_at_ms
      ? {
          verdict: r.eval_verdict as TaskEvalVerdict,
          confidence: r.eval_confidence ?? 0,
          reason: r.eval_reason,
          modelId: r.eval_model_id,
          judgedAt: r.eval_judged_at_ms,
          source: (r.eval_source ?? "auto_judge") as TaskEvalSource,
        }
      : null;

  return {
    id: r.id,
    title: r.title,
    createdAt: new Date(r.created_at).getTime(),
    scheduled: r.scheduled,
    finishReason: r.is_active ? null : (r.last_finish_reason ?? "completed"),
    isActive: r.is_active,
    turns: r.turns,
    steps: r.steps,
    maxTurnMs: r.max_turn_ms,
    cost,
    signals,
    evalResult,
  };
}
