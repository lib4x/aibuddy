import { relations } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";

import { agent } from "./agent";
import { project } from "./project";
import { task } from "./task";
import { user } from "./user";

// ============================================================================
// Schedule — 用户级定时触发 agent task
// ============================================================================

export const schedule = pgTable(
  "schedule",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => project.id, { onDelete: "set null" }),
    name: varchar("name", { length: 100 }).notNull(),

    kind: varchar("kind", { length: 32 }).notNull().default("new_task"),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agent.id, { onDelete: "cascade" }),
    prompt: text("prompt").notNull(),
    modelId: varchar("model_id", { length: 100 }),
    /** Required for kind=continuation: parent task to continue when this fires. */
    parentTaskId: uuid("parent_task_id"),
    /** null = unlimited; finite N = decrements on success, auto-disable at 0. */
    runsRemaining: integer("runs_remaining"),

    cronExpr: varchar("cron_expr", { length: 120 }).notNull(),
    cronPreset: varchar("cron_preset", { length: 16 }).notNull(),
    cronPresetData: jsonb("cron_preset_data"),
    timezone: varchar("timezone", { length: 64 }).notNull(),

    enabled: boolean("enabled").notNull().default(true),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }).notNull(),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    lastStatus: varchar("last_status", { length: 32 }),
    lastTaskId: uuid("last_task_id").references(() => task.id, { onDelete: "set null" }),
    lastError: text("last_error"),
    failureCount: integer("failure_count").notNull().default(0),
    failureThreshold: integer("failure_threshold"),

    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("schedule_user_id_idx").on(t.userId),
    index("schedule_enabled_next_run_at_idx").on(t.enabled, t.nextRunAt),
  ],
);

export const scheduleRelations = relations(schedule, ({ one, many }) => ({
  user: one(user, { fields: [schedule.userId], references: [user.id] }),
  project: one(project, { fields: [schedule.projectId], references: [project.id] }),
  agent: one(agent, { fields: [schedule.agentId], references: [agent.id] }),
  lastTask: one(task, { fields: [schedule.lastTaskId], references: [task.id] }),
  runs: many(scheduleRun),
}));

// ============================================================================
// Schedule Run — append-only audit log of fires
// ============================================================================

export const scheduleRun = pgTable(
  "schedule_run",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    scheduleId: uuid("schedule_id")
      .notNull()
      .references(() => schedule.id, { onDelete: "cascade" }),
    ranAt: timestamp("ran_at", { withTimezone: true }).notNull().defaultNow(),
    status: varchar("status", { length: 32 }).notNull(),
    taskId: uuid("task_id").references(() => task.id, { onDelete: "set null" }),
    errorMessage: text("error_message"),
  },
  (t) => [index("schedule_run_schedule_id_ran_at_idx").on(t.scheduleId, t.ranAt)],
);

export const scheduleRunRelations = relations(scheduleRun, ({ one }) => ({
  schedule: one(schedule, { fields: [scheduleRun.scheduleId], references: [schedule.id] }),
  task: one(task, { fields: [scheduleRun.taskId], references: [task.id] }),
}));
