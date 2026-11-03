import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import type { TaskRatingReason } from "@aibuddy/common";

import { task } from "./task";
import { user } from "./user";

/** One interval per actual execution/resume; waiting for user input has no open interval. */
export const taskExecution = pgTable(
  "task_execution",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    messageId: text("message_id").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
    heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }).defaultNow().notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    endReason: varchar("end_reason", { length: 20 }),
  },
  (t) => [
    index("task_execution_task_idx").on(t.taskId),
    uniqueIndex("task_execution_open_uniq")
      .on(t.taskId)
      .where(sql`${t.endedAt} is null`),
  ],
);

export const taskRating = pgTable(
  "task_rating",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .unique()
      .references(() => task.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    executionId: uuid("execution_id").references(() => taskExecution.id),
    messageId: text("message_id"),
    resultAt: timestamp("result_at", { withTimezone: true }),
    score: integer("score").notNull(),
    allowTaskDataUsage: boolean("allow_task_data_usage").default(false).notNull(),
    reasons: jsonb("reasons").$type<TaskRatingReason[]>().default([]).notNull(),
    comment: text("comment").default("").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [check("task_rating_score_check", sql`${t.score} between 1 and 5`)],
);
