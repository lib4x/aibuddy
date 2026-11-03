import { index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

import type { ChatWakeActionStatus } from "@aibuddy/common";

/** One durable continuation per Nudge occurrence; id is also the agent response message id. */
export const chatWakeAction = pgTable(
  "chat_wake_action",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id").notNull(),
    userId: text("user_id").notNull(),
    agentId: uuid("agent_id").notNull(),
    reminder: text("reminder").notNull(),
    sourceMessageId: uuid("source_message_id").notNull().unique(),
    status: text("status").$type<ChatWakeActionStatus>().notNull().default("pending"),
    failureCount: integer("failure_count").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    leaseToken: uuid("lease_token"),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    index("chat_wake_action_due_idx").on(t.status, t.nextAttemptAt),
    index("chat_wake_action_conversation_idx").on(t.conversationId, t.status),
  ],
);
