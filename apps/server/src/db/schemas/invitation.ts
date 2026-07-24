import { relations } from "drizzle-orm";
import { boolean, index, integer, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";

import { user } from "./user";

// ============================================================================
// Invitation Code
// ============================================================================

export const invitationCode = pgTable(
  "invitation_code",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: varchar("code", { length: 32 }).notNull().unique(),
    type: varchar("type", { length: 50 }).default("general").notNull(),
    maxUses: integer("max_uses").default(1).notNull(),
    currentUses: integer("current_uses").default(0).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    isActive: boolean("is_active").default(true).notNull(),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    note: text("note"),
  },
  (t) => [
    index("invitation_code_idx").on(t.code),
    index("invitation_type_idx").on(t.type),
    index("invitation_is_active_idx").on(t.isActive),
    index("invitation_expires_at_idx").on(t.expiresAt),
  ],
);

// ============================================================================
// Invitation Code Usage
// ============================================================================

export const invitationCodeUsage = pgTable(
  "invitation_code_usage",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    invitationCodeId: uuid("invitation_code_id")
      .notNull()
      .references(() => invitationCode.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    usedAt: timestamp("used_at", { withTimezone: true }).defaultNow().notNull(),
    ipAddress: varchar("ip_address", { length: 45 }),
    userAgent: text("user_agent"),
  },
  (t) => [
    index("invitation_usage_code_id_idx").on(t.invitationCodeId),
    index("invitation_usage_user_id_idx").on(t.userId),
    index("invitation_usage_used_at_idx").on(t.usedAt),
    uniqueIndex("invitation_usage_unique_idx").on(t.userId, t.invitationCodeId),
  ],
);

// ============================================================================
// Relations
// ============================================================================

export const invitationCodeRelations = relations(invitationCode, ({ one, many }) => ({
  creator: one(user, { fields: [invitationCode.createdBy], references: [user.id] }),
  usages: many(invitationCodeUsage),
}));

export const invitationCodeUsageRelations = relations(invitationCodeUsage, ({ one }) => ({
  invitationCode: one(invitationCode, {
    fields: [invitationCodeUsage.invitationCodeId],
    references: [invitationCode.id],
  }),
  user: one(user, { fields: [invitationCodeUsage.userId], references: [user.id] }),
}));
