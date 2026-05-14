import { relations } from "drizzle-orm";
import { boolean, index, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";

import { user } from "./user";

// ============================================================================
// User Skill Setting — per-user enable/disable preference
// ============================================================================

export const userSkillSetting = pgTable(
  "user_skill_setting",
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
    index("user_skill_setting_user_id_idx").on(t.userId),
    index("user_skill_setting_source_idx").on(t.source),
    uniqueIndex("user_skill_setting_unique_idx").on(t.userId, t.name, t.source),
  ],
);

// ============================================================================
// System Skill Setting — admin-controlled global publish/unpublish
//
// One row per system skill name. Existence + `enabled = false` means admin
// has hidden this skill from users; absence means published (default-on).
// Admin UI flips this; user-facing skillService.list and the agent runtime
// filter by it. Storage (R2/FS) is untouched — the underlying SKILL.md
// remains so admin can re-publish without re-uploading.
// ============================================================================

export const systemSkillSetting = pgTable(
  "system_skill_setting",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: varchar("name", { length: 64 }).notNull(),
    enabled: boolean("enabled").default(true).notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [uniqueIndex("system_skill_setting_name_idx").on(t.name)],
);

// ============================================================================
// Relations
// ============================================================================

export const userSkillSettingRelations = relations(userSkillSetting, ({ one }) => ({
  user: one(user, { fields: [userSkillSetting.userId], references: [user.id] }),
}));
