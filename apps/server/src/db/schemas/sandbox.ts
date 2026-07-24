import { relations } from "drizzle-orm";
import { boolean, index, jsonb, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";

import { user } from "./user";

// ============================================================================
// Sandbox
// ============================================================================

export const sandbox = pgTable(
  "sandbox",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 255 }),
    type: varchar("type", { length: 50 }).notNull(),
    remoteId: varchar("remote_id", { length: 255 }),
    status: varchar("status", { length: 50 }).default("stopped").notNull(),
    image: varchar("image", { length: 255 }),
    resources: jsonb("resources"),
    config: jsonb("config"),
    metadata: jsonb("metadata"),
    isEphemeral: boolean("is_ephemeral").default(false).notNull(),
    lastStartedAt: timestamp("last_started_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("sandbox_user_id_idx").on(t.userId),
    index("sandbox_type_idx").on(t.type),
    index("sandbox_status_idx").on(t.status),
    index("sandbox_remote_id_idx").on(t.remoteId),
  ],
);

// ============================================================================
// Relations
// ============================================================================

export const sandboxRelations = relations(sandbox, ({ one }) => ({
  user: one(user, { fields: [sandbox.userId], references: [user.id] }),
}));
