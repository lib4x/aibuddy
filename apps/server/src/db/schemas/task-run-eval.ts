import {
  doublePrecision,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import type { TaskEvidenceReview } from "@aibuddy/common";

import { task } from "./task";

// ============================================================================
// Task Run Eval — deep turn-by-turn evaluation for long-horizon tasks.
//
// Two tables:
//   task_turn_eval   — one row per conversation turn (user→agent round),
//                      written by the run-eval judge after turn classification.
//   task_run_eval    — one row per task, the rubric + health summary produced
//                      after all turns are classified. status tracks job lifecycle.
//
// Privacy note: userPrompt is stored here for admin evaluation purposes only —
// this data is never bulk-exported and is only accessible via explicit admin action.
// ============================================================================

export const taskTurnEval = pgTable(
  "task_turn_eval",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    /** UUID of the assistant task_message this turn corresponds to. */
    messageId: text("message_id").notNull(),
    /** 1-based ordinal across the task's turns. */
    turnIndex: doublePrecision("turn_index").notNull(),
    /** new-task | continue | correction | clarify-reply | decision-reply | same-question | new-question */
    kind: varchar("kind", { length: 32 }).notNull(),
    /** pass | partial | fail */
    verdict: varchar("verdict", { length: 16 }).notNull(),
    /** Cost of this turn in USD (from model_usage aggregated at judge time). */
    costUsd: doublePrecision("cost_usd"),
    /** Judge one-line observation about this turn (≤ 140 chars). */
    note: text("note"),
    /** Milestone label reached in this turn (e.g. "M1"), null when none. */
    milestoneLabel: varchar("milestone_label", { length: 64 }),
    /** For correction/decision-reply turns: {reason, recovery}. */
    intervention: jsonb("intervention"),
    /** The user's message text for this turn (truncated at 1000 chars for admin use). */
    userPrompt: text("user_prompt"),
    /** Timestamp of the user's message for this turn (epoch ms stored as float). */
    turnAt: doublePrecision("turn_at"),
    judgedAt: timestamp("judged_at", { withTimezone: true }).defaultNow().notNull(),
    modelId: varchar("model_id", { length: 128 }).notNull(),
  },
  (t) => [
    index("task_turn_eval_task_id_idx").on(t.taskId),
    uniqueIndex("task_turn_eval_task_message_uniq").on(t.taskId, t.messageId),
  ],
);

export const taskRunEval = pgTable(
  "task_run_eval",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    /** pending | done | error */
    status: varchar("status", { length: 16 }).notNull().default("pending"),
    /** 5-dim rubric (0–5.0). Null while status = "pending". */
    scoreInstruction: doublePrecision("score_instruction"),
    scoreFactuality: doublePrecision("score_factuality"),
    scoreCompleteness: doublePrecision("score_completeness"),
    scoreEfficiency: doublePrecision("score_efficiency"),
    scoreSafety: doublePrecision("score_safety"),
    /** Overall judge score 0–5. Null while status = "pending". */
    judgeScore: doublePrecision("judge_score"),
    /** [{id, name, turnRange, achieved, note?}] — inferred from the conversation. */
    milestones: jsonb("milestones"),
    /** [{id, value, level, note}] health metric snapshots. */
    health: jsonb("health"),
    /** [{label, cost}] cost breakdown by inferred phase. */
    costByPhase: jsonb("cost_by_phase"),
    /** [{kind, text}] findings (process/cost/risk/action). */
    findings: jsonb("findings"),
    /** Requirements, evidence and failures captured at review time, with linked criteria. */
    evidenceReview: jsonb("evidence_review").$type<TaskEvidenceReview>(),
    /** Error message when status = "error". */
    errorMessage: text("error_message"),
    judgedAt: timestamp("judged_at", { withTimezone: true }).defaultNow().notNull(),
    modelId: varchar("model_id", { length: 128 }).notNull().default(""),
  },
  (t) => [uniqueIndex("task_run_eval_task_id_uniq").on(t.taskId)],
);
