import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import type { ProactiveAssessment, ProactiveValidationIssue } from "@aibuddy/common";

import { chatConversation } from "./chat";
import { proactiveEvaluation } from "./proactive-evaluation";

/** Durable business reservation. The first adapter only publishes a local reminder in a DB transaction. */
export const proactiveAction = pgTable(
  "proactive_action",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    evaluationId: uuid("evaluation_id")
      .notNull()
      .references(() => proactiveEvaluation.id),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => chatConversation.id, { onDelete: "cascade" }),
    scenarioId: text("scenario_id").notNull(),
    deduplicationKey: text("deduplication_key").notNull(),
    adapter: text("adapter").$type<"chat.reminder.v1">().notNull(),
    contract: jsonb("contract").$type<NonNullable<ProactiveAssessment["action_contract"]>>().notNull(),
    stateKey: text("state_key").notNull(),
    status: text("status").$type<"pending" | "succeeded" | "cancelled" | "failed">().notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    issues: jsonb("issues").$type<ProactiveValidationIssue[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("proactive_action_business_idx").on(t.conversationId, t.scenarioId, t.deduplicationKey),
    uniqueIndex("proactive_action_evaluation_idx").on(t.evaluationId),
    index("proactive_action_status_idx").on(t.status, t.nextAttemptAt, t.createdAt),
  ],
);
