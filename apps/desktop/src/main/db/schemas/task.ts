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
  /** Set when this task is parked in a HITL prompt (epoch ms). Cleared at next round /
   *  terminal state. Drives sidebar "needs input" badge — parity with PG schema. */
  awaitingUserInputAt: integer("awaiting_user_input_at"),
});

export const taskMessage = sqliteTable(
  "task_message",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id").notNull(),
    role: text("role").notNull(),
    parts: text("parts"),
    metadata: text("metadata"),
    compression: text("compression"),
    totalUsage: text("total_usage"),
    sequenceNumber: integer("sequence_number").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("task_message_task_sequence_idx").on(t.taskId, t.sequenceNumber)],
);
