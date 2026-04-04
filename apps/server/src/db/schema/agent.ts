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
    description: text("description"),
    avatar: text("avatar"),
    modelId: varchar("model_id", { length: 100 }),
    instructions: text("instructions"),
    tools: jsonb("tools"),
    config: jsonb("config"),
    activePromptId: uuid("active_prompt_id"),
    isBuiltin: boolean("is_builtin").default(false).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [
    index("agent_slug_idx").on(t.slug),
    index("agent_is_active_idx").on(t.isActive),
    index("agent_is_builtin_idx").on(t.isBuiltin),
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
    score: integer("score"),
    status: varchar("status", { length: 20 }).notNull().default("draft"),
    note: text("note"),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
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
