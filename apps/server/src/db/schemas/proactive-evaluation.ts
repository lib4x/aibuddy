import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import type { ProactiveAssessmentResult, ProactiveEvaluationInput, ProactiveValidationIssue } from "@aibuddy/common";

export const proactiveEvaluation = pgTable(
  "proactive_evaluation",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    occurrenceId: uuid("occurrence_id").notNull(),
    scenarioId: text("scenario_id").notNull(),
    scenarioVersion: text("scenario_version").notNull(),
    promptVersion: text("prompt_version").notNull(),
    modelId: text("model_id").notNull(),
    mode: text("mode").$type<"observe" | "active">().notNull().default("observe"),
    status: text("status")
      .$type<"pending" | "running" | ProactiveAssessmentResult["status"]>()
      .notNull()
      .default("pending"),
    dispatchStatus: text("dispatch_status").$type<"enqueued" | "duplicate" | "blocked" | "not_applicable" | "failed">(),
    dispatchIssues: jsonb("dispatch_issues").$type<ProactiveValidationIssue[]>(),
    disposition: text("disposition").$type<"recorded_only">().notNull().default("recorded_only"),
    input: jsonb("input").$type<ProactiveEvaluationInput>().notNull(),
    result: jsonb("result").$type<ProactiveAssessmentResult>(),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    dispatchAttempts: integer("dispatch_attempts").notNull().default(0),
    dispatchNextAttemptAt: timestamp("dispatch_next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    leaseToken: uuid("lease_token"),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("proactive_evaluation_identity_idx").on(
      t.occurrenceId,
      t.scenarioId,
      t.scenarioVersion,
      t.promptVersion,
    ),
    index("proactive_evaluation_status_idx").on(t.status, t.nextAttemptAt, t.createdAt),
    index("proactive_evaluation_dispatch_idx").on(t.mode, t.status, t.dispatchStatus, t.dispatchNextAttemptAt),
  ],
);
