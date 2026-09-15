import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const agent = sqliteTable("agent", {
  id: text("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  persona: text("persona"),
  description: text("description"),
  avatar: text("avatar"),
  highlights: text("highlights"), // JSON string[]
  category: text("category"),
  modelId: text("model_id"),
  instructions: text("instructions"),
  tools: text("tools"), // JSON string[]
  config: text("config"), // JSON AgentConfig
  ownerId: text("owner_id"), // null = system expert; a userId = personal (see @aibuddy/common Agent)
  isBuiltin: integer("is_builtin").default(0).notNull(),
  isActive: integer("is_active").default(1).notNull(),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});
