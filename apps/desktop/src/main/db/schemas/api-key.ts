import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const apiKey = sqliteTable("api_key", {
  id: text("id").primaryKey(),
  provider: text("provider").notNull().unique(),
  encryptedKey: text("encrypted_key").notNull(),
  baseUrl: text("base_url"),
  enabled: integer("enabled").default(1).notNull(),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});
