import { doublePrecision, index, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";

import { task } from "./task";

// ============================================================================
// Task Eval — async LLM-judge verdicts for finished tasks.
//
// One row per task; written by the background judge job in
// services/task-eval-judge-service.ts. The verdict (passed / partial /
// failed) and confidence are produced by a lightweight judge model that
// reads the task title, terminal status, execution stats, and the last
// agent reply. Source tracks whether the verdict was auto-generated or
// supplied by a human admin.
// ============================================================================

export const taskEval = pgTable(
  "task_eval",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    /** "passed" | "partial" | "failed" */
    verdict: varchar("verdict", { length: 16 }).notNull(),
    /** 0–1 judge self-reported confidence (lower = less context available) */
    confidence: doublePrecision("confidence").notNull(),
    /** 1–2 sentence rationale from the judge */
    reason: text("reason"),
    /** Model ID used for judging */
    modelId: varchar("model_id", { length: 128 }).notNull(),
    judgedAt: timestamp("judged_at", { withTimezone: true }).defaultNow().notNull(),
    /** "auto_judge" | "human" */
    source: varchar("source", { length: 16 }).notNull().default("auto_judge"),
  },
  (t) => [
    index("task_eval_task_id_idx").on(t.taskId),
    index("task_eval_judged_at_idx").on(t.judgedAt),
  ],
);
