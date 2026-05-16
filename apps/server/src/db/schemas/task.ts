import { relations } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";

import { project } from "./project";
import { user } from "./user";

// ============================================================================
// Task
// ============================================================================

export const task = pgTable(
  "task",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => project.id, { onDelete: "set null" }),
    title: varchar("title", { length: 255 }),
    messageCount: integer("message_count").default(0).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    isPinned: boolean("is_pinned").default(false).notNull(),
    metadata: jsonb("metadata"),
    /** Denormalized: when set, this task was created by a fire of this Schedule.
     *  FK without `references()` to break circular dep with schedule.lastTaskId. */
    scheduleId: uuid("schedule_id"),
    /** Set when this task is parked in a HITL prompt waiting for user response.
     *  Drives the sidebar "needs input" badge and (future) idle notifications.
     *  Cleared at next round start and at terminal states (abort/error/finish-without-HITL). */
    awaitingUserInputAt: timestamp("awaiting_user_input_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
    lastMessageAt: timestamp("last_message_at"),
  },
  (t) => [
    index("task_user_id_idx").on(t.userId),
    index("task_project_id_idx").on(t.projectId),
    index("task_is_active_idx").on(t.isActive),
    index("task_updated_at_idx").on(t.updatedAt),
    index("task_schedule_id_idx").on(t.scheduleId),
    index("task_awaiting_user_input_at_idx").on(t.awaitingUserInputAt),
  ],
);

// ============================================================================
// Task Message
// ============================================================================

export const taskMessage = pgTable(
  "task_message",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    role: varchar("role", { length: 50 }).notNull(),
    parts: jsonb("parts").notNull(),
    metadata: jsonb("metadata"),
    compression: jsonb("compression"),
    totalUsage: jsonb("total_usage"),
    sequenceNumber: integer("sequence_number").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    index("task_message_task_id_idx").on(t.taskId),
    index("task_message_created_at_idx").on(t.createdAt),
    index("task_message_task_sequence_idx").on(t.taskId, t.sequenceNumber),
  ],
);

// ============================================================================
// Task Token Usage
// ============================================================================

export const taskTokenUsage = pgTable(
  "task_token_usage",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    messageId: text("message_id"),
    model: varchar("model", { length: 255 }),
    totalTokens: integer("total_tokens"),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    inputTokenDetails: jsonb("input_token_details"),
    outputTokenDetails: jsonb("output_token_details"),
    raw: jsonb("raw"),
    stepIndex: integer("step_index"),
    finishReason: varchar("finish_reason", { length: 64 }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("token_usage_task_id_idx").on(t.taskId)],
);

// ============================================================================
// Relations
// ============================================================================

export const taskRelations = relations(task, ({ one, many }) => ({
  user: one(user, { fields: [task.userId], references: [user.id] }),
  project: one(project, { fields: [task.projectId], references: [project.id] }),
  messages: many(taskMessage),
  tokenUsages: many(taskTokenUsage),
}));

export const taskMessageRelations = relations(taskMessage, ({ one }) => ({
  task: one(task, { fields: [taskMessage.taskId], references: [task.id] }),
}));

export const taskTokenUsageRelations = relations(taskTokenUsage, ({ one }) => ({
  task: one(task, { fields: [taskTokenUsage.taskId], references: [task.id] }),
}));
