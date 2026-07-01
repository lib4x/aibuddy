import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const task = sqliteTable("task", {
  id: text("id").primaryKey(),
  title: text("title"),
  messageCount: integer("message_count").default(0).notNull(),
  isActive: integer("is_active").default(1).notNull(),
  isPinned: integer("is_pinned").default(0).notNull(),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
  lastMessageAt: integer("last_message_at"),
  projectId: text("project_id"),
  metadata: text("metadata"),
  scheduleId: text("schedule_id"),
  /** Model the task is bound to (slug + provider) — captured at create, then
   *  immutable. Drives the locked selector + run-time model resolution. */
  modelSlug: text("model_slug"),
  modelProvider: text("model_provider"),
  /** Approval mode the task is bound to (`ask` / `auto` / `full`) — captured at
   *  create, immutable. Drives the run-time loadout filter + locked selector.
   *  Null ⇒ `ask`. Parity with PG schema. */
  approvalMode: text("approval_mode"),
  /** Compaction engine the task is bound to (`rolling` / `segmented`) — captured at
   *  create, immutable. The read path and write path must agree on one engine.
   *  Null ⇒ `rolling`. Parity with PG schema. */
  compactionEngine: text("compaction_engine"),
  /** Set when this task is parked in a HITL prompt (epoch ms). Cleared at next round /
   *  terminal state. Drives sidebar "needs input" badge — parity with PG schema. */
  awaitingUserInputAt: integer("awaiting_user_input_at"),
  /** Terminal verdict (`completed` / `failed` / `aborted`) written when the task
   *  lands inactive. Null while active / for legacy rows. Parity with PG schema. */
  lastFinishReason: text("last_finish_reason"),
});

export const taskMessage = sqliteTable(
  "task_message",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id").notNull(),
    role: text("role").notNull(),
    parts: text("parts"),
    metadata: text("metadata"),
    totalUsage: text("total_usage"),
    /** User's 👍/👎 rating on this (assistant) message. `up` / `down` / null.
     *  Parity with PG schema. */
    feedback: text("feedback"),
    sequenceNumber: integer("sequence_number").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("task_message_task_sequence_idx").on(t.taskId, t.sequenceNumber)],
);
