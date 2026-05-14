import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const userSkillSetting = sqliteTable(
  "user_skill_setting",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    source: text("source").default("user").notNull(),
    enabled: integer("enabled").default(1).notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [index("user_skill_setting_name_source_idx").on(t.name, t.source)],
);
