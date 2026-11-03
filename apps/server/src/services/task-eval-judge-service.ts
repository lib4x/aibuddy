/**
 * Task eval judge service — background job that runs LLM-as-judge on finished tasks.
 *
 * Sampling strategy:
 *   - Tasks with 👎 feedback or abnormal finish (error / aborted) → 100% judged.
 *   - Normal completed tasks → NORMAL_SAMPLE_RATE random sample.
 *
 * Each batch collects minimal context: task title + finish reason + turn/step counts +
 * the first 500 characters of the last agent reply. The judge model returns a structured
 * verdict (passed / partial / failed), confidence (0–1), and a 1–2 sentence reason.
 *
 * The job runs every INTERVAL_MS. It is idempotent: tasks already in `task_eval` are
 * skipped by the pickup query.
 */

import { desc, eq, sql } from "drizzle-orm";
import { z } from "zod";

import type { TaskEvalResult, TaskEvalSource, TaskEvalVerdict } from "@aibuddy/common";
import { aiGenerateStructured } from "@aibuddy/ai";
import { AppError } from "@aibuddy/errors";

import { createLogger } from "@/lib/logger";
import { db } from "@/db";
import { taskEval } from "@/db/schemas/task-eval";

const log = createLogger("task-eval-judge");

const JUDGE_MODEL = "anthropic/claude-haiku-4-5-20251001";
const BATCH_SIZE = 10;
const INTERVAL_MS = 5 * 60 * 1000;
const NORMAL_SAMPLE_RATE = 0.1;

const judgeResultSchema = z.object({
  verdict: z.enum(["passed", "partial", "failed"]),
  confidence: z.number().min(0).max(1),
  reason: z.string(),
});

type PickupRow = {
  id: string;
  title: string | null;
  last_finish_reason: string;
  turns: number;
  steps: number;
  has_negative: boolean;
  has_abnormal: boolean;
  last_reply: string | null;
};

const JUDGE_INSTRUCTIONS = `You are a quality evaluator for an AI agent system. Your job is to assess whether an AI agent successfully completed its assigned task.

You receive minimal information: the task title, outcome, execution stats, and the agent's last response. Based on this limited context, assess the quality:

- "passed": The agent clearly accomplished what the user needed. The response demonstrates the goal was met.
- "partial": Progress was made but the goal wasn't fully delivered — incomplete answer, partial solution, or some requirements unmet.
- "failed": The agent failed to meaningfully help — aborted without delivering, gave an irrelevant response, repeated itself without progress, or produced an error.

Set confidence lower when the task title is vague or the last response gives little signal. Set it higher when outcome and response clearly confirm or contradict the goal.

Provide a 1–2 sentence reason for your verdict. Be direct and honest.`;

function finishReasonLabel(reason: string): string {
  switch (reason) {
    case "completed":
      return "agent declared completion";
    case "failed":
      return "agent reported failure";
    case "aborted":
      return "user stopped the run";
    case "length":
      return "hit context length limit";
    case "error":
      return "execution error";
    case "content-filter":
      return "content policy stop";
    default:
      return reason;
  }
}

function buildJudgePrompt(row: PickupRow): string {
  const title = row.title?.trim() || "Untitled task";
  const outcomeDesc = finishReasonLabel(row.last_finish_reason);
  const replySection = row.last_reply
    ? `Last agent response:\n${row.last_reply.slice(0, 500)}`
    : "Last agent response: (not available)";

  return [
    `Task: ${title}`,
    `Outcome: ${row.last_finish_reason} (${outcomeDesc})`,
    `Turns: ${row.turns} | Steps: ${row.steps}`,
    "",
    replySection,
  ].join("\n");
}

function extractReplyText(parts: unknown): string {
  if (!Array.isArray(parts)) return "";
  return parts
    .map((p) => {
      if (typeof p === "object" && p !== null) {
        const entry = p as { type?: string; text?: string };
        if (entry.type === "text" && typeof entry.text === "string") return entry.text;
      }
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

async function pickBatch(): Promise<PickupRow[]> {
  // Fetch candidates: priority tasks first (negative feedback or abnormal finish),
  // then normal ones. We over-fetch to have enough after applying the sample rate.
  const candidates = await db.execute<{
    id: string;
    title: string | null;
    last_finish_reason: string;
    turns: number;
    steps: number;
    has_negative: boolean;
    has_abnormal: boolean;
    last_reply_parts: unknown;
  }>(sql`
    SELECT
      t.id,
      t.title,
      t.last_finish_reason,
      (SELECT count(DISTINCT s.message_id)::int FROM task_step_info s WHERE s.task_id = t.id) AS turns,
      (SELECT count(*)::int FROM task_step_info s WHERE s.task_id = t.id) AS steps,
      EXISTS(SELECT 1 FROM task_message m WHERE m.task_id = t.id AND m.feedback = 'down') AS has_negative,
      (t.last_finish_reason IN ('error', 'aborted')) AS has_abnormal,
      (SELECT m.parts FROM task_message m
        WHERE m.task_id = t.id AND m.role = 'assistant'
        ORDER BY m.sequence_number DESC LIMIT 1) AS last_reply_parts
    FROM task t
    WHERE t.is_active = false
      AND t.last_finish_reason IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM task_eval te WHERE te.task_id = t.id)
    ORDER BY
      (EXISTS(SELECT 1 FROM task_message m WHERE m.task_id = t.id AND m.feedback = 'down')
       OR t.last_finish_reason IN ('error', 'aborted')) DESC,
      t.created_at DESC
    LIMIT ${BATCH_SIZE * Math.ceil(1 / NORMAL_SAMPLE_RATE)}
  `);

  const selected: PickupRow[] = [];
  for (const c of candidates) {
    if (selected.length >= BATCH_SIZE) break;
    const isPriority = c.has_negative || c.has_abnormal;
    if (!isPriority && Math.random() > NORMAL_SAMPLE_RATE) continue;
    selected.push({
      id: c.id,
      title: c.title,
      last_finish_reason: c.last_finish_reason,
      turns: c.turns,
      steps: c.steps,
      has_negative: c.has_negative,
      has_abnormal: c.has_abnormal,
      last_reply: extractReplyText(c.last_reply_parts),
    });
  }
  return selected;
}

async function judgeTask(row: PickupRow): Promise<TaskEvalResult | null> {
  const prompt = buildJudgePrompt(row);
  const { output } = await aiGenerateStructured({
    modelId: JUDGE_MODEL,
    instructions: JUDGE_INSTRUCTIONS,
    prompt,
    schema: judgeResultSchema,
    usageSource: "eval",
    functionId: "task-eval.judge",
  });

  if (!output) {
    log.warn("task_eval.judge_no_output", { taskId: row.id });
    return null;
  }

  const now = new Date();
  await db.insert(taskEval).values({
    taskId: row.id,
    verdict: output.verdict,
    confidence: output.confidence,
    reason: output.reason,
    modelId: JUDGE_MODEL,
    source: "auto_judge",
    judgedAt: now,
  });

  log.info("task_eval.judged", { taskId: row.id, verdict: output.verdict, confidence: output.confidence });

  return {
    verdict: output.verdict as TaskEvalVerdict,
    confidence: output.confidence,
    reason: output.reason,
    modelId: JUDGE_MODEL,
    judgedAt: now.getTime(),
    source: "auto_judge" as TaskEvalSource,
  };
}

/**
 * On-demand judge for a single finished task.
 * Idempotent: returns the existing result when the task has already been judged.
 * Throws AppError.notFound / AppError.validation for callers that need HTTP errors.
 */
export async function judgeTaskById(taskId: string): Promise<TaskEvalResult> {
  // Return existing verdict if already judged (latest by judgedAt).
  const existing = await db
    .select()
    .from(taskEval)
    .where(eq(taskEval.taskId, taskId))
    .orderBy(desc(taskEval.judgedAt))
    .limit(1);
  if (existing.length > 0) {
    const row = existing[0];
    return {
      verdict: row.verdict as TaskEvalVerdict,
      confidence: row.confidence,
      reason: row.reason,
      modelId: row.modelId,
      judgedAt: row.judgedAt.getTime(),
      source: row.source as TaskEvalSource,
    };
  }

  // Fetch task context (finished tasks only — no judging active tasks).
  const candidates = await db.execute<{
    id: string;
    title: string | null;
    last_finish_reason: string;
    turns: number;
    steps: number;
    has_negative: boolean;
    has_abnormal: boolean;
    last_reply_parts: unknown;
  }>(sql`
    SELECT
      t.id,
      t.title,
      t.last_finish_reason,
      (SELECT count(DISTINCT s.message_id)::int FROM task_step_info s WHERE s.task_id = t.id) AS turns,
      (SELECT count(*)::int FROM task_step_info s WHERE s.task_id = t.id) AS steps,
      EXISTS(SELECT 1 FROM task_message m WHERE m.task_id = t.id AND m.feedback = 'down') AS has_negative,
      (t.last_finish_reason IN ('error', 'aborted')) AS has_abnormal,
      (SELECT m.parts FROM task_message m
        WHERE m.task_id = t.id AND m.role = 'assistant'
        ORDER BY m.sequence_number DESC LIMIT 1) AS last_reply_parts
    FROM task t
    WHERE t.id = ${taskId}
      AND t.is_active = false
      AND t.last_finish_reason IS NOT NULL
  `);

  if (candidates.length === 0) {
    // Distinguish "not found at all" from "still active" is not worth an extra query here.
    throw AppError.validation("Task not found or still active — cannot judge yet.");
  }

  const c = candidates[0];
  const row: PickupRow = {
    id: c.id,
    title: c.title,
    last_finish_reason: c.last_finish_reason,
    turns: c.turns,
    steps: c.steps,
    has_negative: c.has_negative,
    has_abnormal: c.has_abnormal,
    last_reply: extractReplyText(c.last_reply_parts),
  };

  const result = await judgeTask(row);
  if (!result) throw AppError.validation("Judge produced no output — try again.");
  return result;
}

async function runBatch(): Promise<void> {
  const batch = await pickBatch();
  if (batch.length === 0) return;

  log.info("task_eval.batch_start", { count: batch.length });
  for (const row of batch) {
    try {
      await judgeTask(row);
    } catch (err) {
      log.error(
        "task_eval.judge_failed",
        { taskId: row.id, error: err instanceof Error ? err.message : String(err) },
        "Judge failed for task",
      );
    }
  }
  log.info("task_eval.batch_done", { count: batch.length });
}

export function createTaskEvalJudgeJob() {
  let timer: ReturnType<typeof setInterval> | null = null;

  return {
    start() {
      // Delay first run by 60s to let the server fully boot before making AI calls.
      const firstRun = setTimeout(() => {
        void runBatch();
        timer = setInterval(() => void runBatch(), INTERVAL_MS);
      }, 60_000);

      return () => {
        clearTimeout(firstRun);
        if (timer) clearInterval(timer);
      };
    },

    stop() {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    },
  };
}
