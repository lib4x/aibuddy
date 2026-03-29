import { relations } from "drizzle-orm";
import { boolean, index, jsonb, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";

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

export const agentRelations = relations(agent, () => ({}));
