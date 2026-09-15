import { boolean, index, jsonb, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";

// ============================================================================
// Agent Team ("专家团") — a curated, browsable team of catalogue experts.
// Mirrors `agent`'s system-vs-personal model (owner_id / is_builtin). Members
// are a small ordered jsonb list of { agentSlug, roleLabel } referencing
// catalogue agents by slug (resolved at read time in the service).
// ============================================================================

export const agentTeam = pgTable(
  "agent_team",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: varchar("slug", { length: 80 }).notNull().unique(),
    name: varchar("name", { length: 100 }).notNull(),
    description: text("description"),
    avatar: text("avatar"),
    category: varchar("category", { length: 30 }),
    highlights: jsonb("highlights"), // string[] value tags
    examplePrompts: jsonb("example_prompts"), // string[] "团队帮你做"
    leadAgentSlug: varchar("lead_agent_slug", { length: 50 }),
    members: jsonb("members"), // [{ agentSlug, roleLabel }]
    // null = system team (admin-curated, shared); a userId = personal team.
    ownerId: text("owner_id"),
    isBuiltin: boolean("is_builtin").default(false).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("agent_team_slug_idx").on(t.slug),
    index("agent_team_is_active_idx").on(t.isActive),
    index("agent_team_owner_id_idx").on(t.ownerId),
  ],
);
