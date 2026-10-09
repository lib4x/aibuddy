import { relations } from "drizzle-orm";
import {
  boolean,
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

import { task } from "./task";
import { user } from "./user";

// ============================================================================
// Agent
// ============================================================================

export const agent = pgTable(
  "agent",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: varchar("slug", { length: 50 }).notNull().unique(),
    name: varchar("name", { length: 100 }).notNull(),
    persona: varchar("persona", { length: 50 }),
    description: text("description"),
    avatar: text("avatar"),
    // Curated user-facing value tags (string[]) — see @aibuddy/common Agent.highlights.
    highlights: jsonb("highlights"),
    category: varchar("category", { length: 30 }),
    modelId: varchar("model_id", { length: 100 }),
    instructions: text("instructions"),
    tools: jsonb("tools"),
    config: jsonb("config"),
    activePromptId: uuid("active_prompt_id"),
    // null = system expert (admin-curated, shared); a userId = personal expert.
    // No FK constraint (matches knowledge_document.owner_id) — enforced in the service.
    ownerId: text("owner_id"),
    isBuiltin: boolean("is_builtin").default(false).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("agent_slug_idx").on(t.slug),
    index("agent_is_active_idx").on(t.isActive),
    index("agent_is_builtin_idx").on(t.isBuiltin),
    index("agent_owner_id_idx").on(t.ownerId),
  ],
);

export const agentRelations = relations(agent, ({ many, one }) => ({
  prompts: many(agentPrompt),
  activePrompt: one(agentPrompt, {
    fields: [agent.activePromptId],
    references: [agentPrompt.id],
  }),
}));

// ============================================================================
// Agent Prompt (versioned prompt management)
// ============================================================================

export const agentPrompt = pgTable(
  "agent_prompt",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agent.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    content: text("content").notNull(),
    contentZh: text("content_zh"),
    score: integer("score"),
    status: varchar("status", { length: 20 }).notNull().default("draft"),
    note: text("note"),
    modelId: varchar("model_id", { length: 100 }),
    tools: jsonb("tools"),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("agent_prompt_agent_version_idx").on(t.agentId, t.version),
    index("agent_prompt_agent_id_idx").on(t.agentId),
    index("agent_prompt_status_idx").on(t.status),
  ],
);

export const agentPromptRelations = relations(agentPrompt, ({ one }) => ({
  agent: one(agent, {
    fields: [agentPrompt.agentId],
    references: [agent.id],
  }),
  creator: one(user, {
    fields: [agentPrompt.createdBy],
    references: [user.id],
  }),
}));

// ============================================================================
// Agent Execution (subagent run records for tracking and billing)
// ============================================================================

export const agentExecution = pgTable(
  "agent_execution",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    messageId: text("message_id"),

    // Agent identity
    agentType: varchar("agent_type", { length: 50 }).notNull(),
    modelId: varchar("model_id", { length: 100 }).notNull(),

    // Execution context (LLM-generated, cannot be reconstructed)
    toolCallId: text("tool_call_id"),
    description: text("description"),
    instructions: text("instructions"),

    // Results
    steps: integer("steps").default(0).notNull(),
    inputTokens: integer("input_tokens").default(0).notNull(),
    outputTokens: integer("output_tokens").default(0).notNull(),
    totalTokens: integer("total_tokens").default(0).notNull(),
    status: varchar("status", { length: 20 }).default("completed").notNull(),

    // Timing
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("agent_execution_task_id_idx").on(t.taskId),
    index("agent_execution_user_id_idx").on(t.userId),
    index("agent_execution_agent_type_idx").on(t.agentType),
    index("agent_execution_created_at_idx").on(t.createdAt),
  ],
);

export const agentExecutionRelations = relations(agentExecution, ({ one }) => ({
  task: one(task, { fields: [agentExecution.taskId], references: [task.id] }),
  user: one(user, { fields: [agentExecution.userId], references: [user.id] }),
}));
