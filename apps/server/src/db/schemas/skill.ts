import { relations } from "drizzle-orm";
import { boolean, index, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";

import { user } from "./user";

// ============================================================================
// User Skill
// ============================================================================

export const userSkill = pgTable(
  "user_skill",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 64 }).notNull(),
    enabled: boolean("enabled").default(true).notNull(),
    source: varchar("source", { length: 20 }).default("user").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [
    index("user_skill_user_id_idx").on(t.userId),
    index("user_skill_source_idx").on(t.source),
    uniqueIndex("user_skill_unique_idx").on(t.userId, t.name, t.source),
  ],
);

// ============================================================================
// Relations
// ============================================================================

export const userSkillRelations = relations(userSkill, ({ one }) => ({
  user: one(user, { fields: [userSkill.userId], references: [user.id] }),
}));
