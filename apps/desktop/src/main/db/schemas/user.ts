import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const userProfile = sqliteTable("user_profile", {
  id: text("id").primaryKey(),
  email: text("email").notNull(),
  username: text("username"),
  name: text("name"),
  avatar: text("avatar"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});
