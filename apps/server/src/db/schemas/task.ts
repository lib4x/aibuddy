import { relations } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";

import type { LoadoutTool } from "@zapvol/common";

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
    /** Model the task is bound to — captured from the first message, then
     *  immutable. Drives the locked composer selector + authoritative model
     *  resolution at run time (the orchestrator ignores per-message modelId). */
    modelSlug: varchar("model_slug", { length: 255 }),
    modelProvider: varchar("model_provider", { length: 64 }),
    /** Approval mode the task is bound to (`ask` / `auto` / `full`) — captured
     *  at create, immutable. Drives the run-time loadout filter (which "ask the
     *  human" tools get injected) + the locked composer selector. Null ⇒ `ask`. */
    approvalMode: varchar("approval_mode", { length: 16 }),
    /** Planning mode the task is bound to (`classic` / `metronome`) — captured
     *  at create, immutable. Drives which planning tool is injected at run time
     *  + the locked composer selector. Null ⇒ `classic`. */
    planningMode: varchar("planning_mode", { length: 16 }),
    /** Knowledge-base document ids attached to the task — captured at create,
     *  immutable. Scopes the knowledge subagent's visible docs at run time. Null
     *  ⇒ no knowledge attached (subagent not offered). */
    knowledgeIds: jsonb("knowledge_ids").$type<string[]>(),
    metadata: jsonb("metadata"),
    /** Denormalized: when set, this task was created by a fire of this Schedule.
     *  FK without `references()` to break circular dep with schedule.lastTaskId. */
    scheduleId: uuid("schedule_id"),
    /** Set when this task is parked in a HITL prompt waiting for user response.
     *  Drives the sidebar "needs input" badge and (future) idle notifications.
     *  Cleared at next round start and at terminal states (abort/error/finish-without-HITL). */
    awaitingUserInputAt: timestamp("awaiting_user_input_at", { withTimezone: true }),
    /** Terminal verdict (`completed` / `failed` / `aborted`) written by finalizeTurn
     *  when the task lands inactive. Null while active or for legacy rows. Lets the
     *  admin dashboard distinguish succeeded-vs-failed instead of collapsing every
     *  `isActive=false` task into one bucket. */
    lastFinishReason: varchar("last_finish_reason", { length: 16 }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }),
  },
  (t) => [
    index("task_user_id_idx").on(t.userId),
    index("task_project_id_idx").on(t.projectId),
    index("task_is_active_idx").on(t.isActive),
    index("task_updated_at_idx").on(t.updatedAt),
    index("task_schedule_id_idx").on(t.scheduleId),
    index("task_awaiting_user_input_at_idx").on(t.awaitingUserInputAt),
    index("task_last_finish_reason_idx").on(t.lastFinishReason),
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
    totalUsage: jsonb("total_usage"),
    /** User's 👍/👎 rating on this (assistant) message. `up` / `down` / null.
     *  Written post-hoc by the operator; queryable for response-quality metrics. */
    feedback: varchar("feedback", { length: 8 }),
    sequenceNumber: integer("sequence_number").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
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
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("token_usage_task_id_idx").on(t.taskId)],
);

// ============================================================================
// Task Step Info — per-LLM-step process telemetry for agent observability.
// One row per step within a turn. Pairs prepareStep's "plan" (predicted tokens,
// active tools, compaction savings, reminder) with onStepEnd's "reality"
// (actual usage, cache split, tool calls, finish reason). Metrics only — never
// message/prompt content. Written fire-and-forget at turn end.
// ============================================================================

export const taskStepInfo = pgTable(
  "task_step_info",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    messageId: text("message_id"),
    stepIndex: integer("step_index").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    durationMs: integer("duration_ms"),
    model: varchar("model", { length: 100 }),
    finishReason: varchar("finish_reason", { length: 32 }),
    // Cost (from onStepEnd usage)
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    totalTokens: integer("total_tokens"),
    reasoningTokens: integer("reasoning_tokens"),
    cacheReadTokens: integer("cache_read_tokens"),
    cacheCreationTokens: integer("cache_creation_tokens"),
    // Estimator calibration — predicted is a raw measurement; the err% is derived
    // on read from (predicted − input)/input, not stored.
    predictedTokens: integer("predicted_input_tokens"),
    // Char estimate of this step's tool-execution results — the only estimated part of the
    // prediction (it feeds the next step's predicted_input_tokens as the increment).
    toolResultTokensEst: integer("tool_result_tokens_est"),
    // Context-engineering effect — raw post-compaction size (reduce landing = the estimated
    // effective input), set only when a reduce fired. Pre-compaction size reuses
    // predicted_input_tokens; `saved` (= predicted − compacted) and the compacted-input
    // estimate error are derived on read, not stored (migration 0022).
    compactedTokens: integer("compacted_tokens"),
    // Legacy: derived saved amount stored before the compacted-tokens split (migration 0022).
    // New rows leave it null; kept so pre-migration rows still render `saved`.
    compactionSavedTokens: integer("compaction_saved_tokens"),
    reminderFired: boolean("reminder_fired").default(false).notNull(),
    // Tool face
    activeToolCount: integer("active_tool_count"),
    toolCallCount: integer("tool_call_count"),
    toolNames: jsonb("tool_names"),
    // Diagnostics
    warnings: jsonb("warnings"),
    responseId: text("response_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("task_step_info_task_id_idx").on(t.taskId, t.stepIndex)],
);

// ============================================================================
// Task Budget — per-task compaction-budget snapshot for admin oversight.
// Written by agentLoop at turn start (computeBudget over the measured system +
// tools tokens and the model's context window). Append-on-change: a new row only
// when the budget inputs (window / system / tools / model) differ from the latest,
// so a stable task keeps one row and a mid-life model change leaves a trail. The
// admin detail page reads the latest row to draw the trigger line against per-step
// input tokens. Metrics only — never message/prompt content.
// ============================================================================

export const taskBudget = pgTable(
  "task_budget",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    contextWindow: integer("context_window").notNull(),
    instructionsTokens: integer("instructions_tokens").notNull(),
    toolsTokens: integer("tools_tokens").notNull(),
    wEff: integer("w_eff").notNull(),
    trigger: integer("trigger").notNull(),
    stop: integer("stop").notNull(),
    modelId: varchar("model_id", { length: 255 }),
    // 该 token 开销背后的内容原文 —— 与 instructionsTokens / toolsTokens 同点写入(saveBudgetSnapshot)。
    // nullable:legacy 行(本列落地前)无内容;append-on-change 下一任务通常一行,大文本存量可忽略。
    instructions: text("instructions"),
    tools: jsonb("tools").$type<LoadoutTool[]>(),
    measuredAt: timestamp("measured_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("task_budget_task_id_idx").on(t.taskId, t.measuredAt)],
);

// ============================================================================
// Relations
// ============================================================================

export const taskRelations = relations(task, ({ one, many }) => ({
  user: one(user, { fields: [task.userId], references: [user.id] }),
  project: one(project, { fields: [task.projectId], references: [project.id] }),
  messages: many(taskMessage),
  tokenUsages: many(taskTokenUsage),
  stepInfos: many(taskStepInfo),
  budgets: many(taskBudget),
}));

export const taskBudgetRelations = relations(taskBudget, ({ one }) => ({
  task: one(task, { fields: [taskBudget.taskId], references: [task.id] }),
}));

export const taskMessageRelations = relations(taskMessage, ({ one }) => ({
  task: one(task, { fields: [taskMessage.taskId], references: [task.id] }),
}));

export const taskTokenUsageRelations = relations(taskTokenUsage, ({ one }) => ({
  task: one(task, { fields: [taskTokenUsage.taskId], references: [task.id] }),
}));

export const taskStepInfoRelations = relations(taskStepInfo, ({ one }) => ({
  task: one(task, { fields: [taskStepInfo.taskId], references: [task.id] }),
}));
