import { boolean, index, integer, jsonb, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";

// ============================================================================
// Featured Scenario ("精选场景") — curated themed entry cards on the experts
// discovery page. `items` is a small ordered jsonb list of { kind, slug }
// referencing agents / agent-teams; the client resolves them for display.
// ============================================================================

export const featuredScenario = pgTable(
  "featured_scenario",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: varchar("slug", { length: 80 }).notNull().unique(),
    title: varchar("title", { length: 100 }).notNull(),
    coverImage: text("cover_image"),
    items: jsonb("items"), // [{ kind: "agent" | "team", slug }]
    sortOrder: integer("sort_order").default(0).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("featured_scenario_active_order_idx").on(t.isActive, t.sortOrder)],
);
