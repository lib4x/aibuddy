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
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("user_skill_setting_user_id_idx").on(t.userId),
    index("user_skill_setting_source_idx").on(t.source),
    uniqueIndex("user_skill_setting_unique_idx").on(t.userId, t.name, t.source),
  ],
);

// ============================================================================
// System Skill Setting — admin-managed mirror of the system skill library
//
// One row per system skill in R2 — this is the DB-side mirror of what lives
// in storage. Admin list reads this table directly (fast, no R2 round-trip);
// click-to-detail still goes to R2 for SKILL.md body + tree.
//
// `enabled` is the publishing flag (default true). `uploadedBy` / `uploadedAt`
// capture who/when first uploaded the skill; repeated upload of the same
// name keeps the original `uploadedAt` and refreshes the cached metadata
// columns. `updatedAt` tracks any row mutation (toggle or re-upload).
//
// Out-of-band R2 mutations (CI publish, manual rclone) are reconciled into
// this table by `adminService.refreshSystemSkillCache()` and at server boot
// — R2 stays source of truth for content, DB is the searchable index.
// ============================================================================

export const systemSkillSetting = pgTable(
  "system_skill_setting",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: varchar("name", { length: 64 }).notNull(),
    enabled: boolean("enabled").default(true).notNull(),
    // Cached metadata mirror — avoids R2 round-trip on list. Re-populated on
    // upload and on reconcile. Nullable so a freshly-migrated row
    // (pre-reconcile) is still valid even before backfill runs.
    description: text("description"),
    descriptionZh: text("description_zh"),
    minTier: varchar("min_tier", { length: 16 }),
    // Provenance. `uploadedBy` is a plain text reference
    // (no FK — code-enforced integrity per project rules). Null = legacy / vendored
    // upload predating this column.
    uploadedBy: text("uploaded_by"),
    // Admin-uploaded cover image. `coverImageUrl` is what clients render;
    // `coverImagePath` is the FileStorage handle (kept for future deletion).
    // Null → fall back to the frontmatter `cover` or a procedural cover.
    coverImageUrl: text("cover_image_url"),
    coverImagePath: text("cover_image_path"),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("system_skill_setting_name_idx").on(t.name)],
);

// ============================================================================
// Relations
// ============================================================================

export const userSkillSettingRelations = relations(userSkillSetting, ({ one }) => ({
  user: one(user, { fields: [userSkillSetting.userId], references: [user.id] }),
}));
