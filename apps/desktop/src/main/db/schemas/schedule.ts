import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const schedule = sqliteTable(
  "schedule",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    projectId: text("project_id"),
    name: text("name").notNull(),

    kind: text("kind").notNull().default("new_task"),
    prompt: text("prompt").notNull(),
    modelSlug: text("model_slug"),
    modelProvider: text("model_provider"),
    planningMode: text("planning_mode"),
    parentTaskId: text("parent_task_id"),
    runsRemaining: integer("runs_remaining"),

    cronExpr: text("cron_expr").notNull(),
    cronPreset: text("cron_preset").notNull(),
    cronPresetData: text("cron_preset_data"),
    timezone: text("timezone").notNull(),

    enabled: integer("enabled").notNull().default(1),
    nextRunAt: integer("next_run_at").notNull(),
    lastRunAt: integer("last_run_at"),
    lastStatus: text("last_status"),
    lastTaskId: text("last_task_id"),
    lastError: text("last_error"),
    failureCount: integer("failure_count").notNull().default(0),
    failureThreshold: integer("failure_threshold"),

    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [index("schedule_enabled_next_run_at_idx").on(t.enabled, t.nextRunAt)],
);

export const scheduleRun = sqliteTable(
  "schedule_run",
  {
    id: text("id").primaryKey(),
    scheduleId: text("schedule_id").notNull(),
    ranAt: integer("ran_at").notNull(),
    status: text("status").notNull(),
    taskId: text("task_id"),
    errorMessage: text("error_message"),
  },
  (t) => [index("schedule_run_schedule_id_ran_at_idx").on(t.scheduleId, t.ranAt)],
);
