import { index, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";

import { chatConversation } from "./chat";
import { task } from "./task";

/** Actor IDs deliberately have no user FK: account deletion must not erase a stop or its audit identity. */
export const proactiveHold = pgTable(
  "proactive_hold",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => chatConversation.id, { onDelete: "cascade" }),
    requirement: varchar("requirement", { length: 16 }).$type<"stop" | "wait">().notNull(),
    reason: text("reason").notNull(),
    requestId: uuid("request_id").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    releasedBy: text("released_by"),
    releasedAt: timestamp("released_at", { withTimezone: true }),
    releaseReason: text("release_reason"),
  },
  (t) => [
    index("proactive_hold_conversation_idx").on(t.conversationId),
    uniqueIndex("proactive_hold_request_idx").on(t.createdBy, t.requestId),
  ],
);

/** Explicit ownership only. Registration grants no routing or execution permission. */
export const proactiveTaskOwnership = pgTable(
  "proactive_task_ownership",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => chatConversation.id, { onDelete: "cascade" }),
    taskId: uuid("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    registeredBy: text("registered_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("proactive_task_ownership_pair_idx").on(t.conversationId, t.taskId)],
);

/** Append-only human coverage attestations, never execution grants or hold releases. */
export const proactiveCoverageReview = pgTable(
  "proactive_coverage_review",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => chatConversation.id, { onDelete: "cascade" }),
    stateKey: varchar("state_key", { length: 64 }).notNull(),
    coverageKey: varchar("coverage_key", { length: 64 }),
    reviewedBy: text("reviewed_by").notNull(),
    note: text("note").notNull(),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("proactive_coverage_review_lookup_idx").on(t.conversationId, t.coverageKey, t.expiresAt)],
);
