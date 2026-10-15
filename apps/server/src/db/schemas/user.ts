import { relations } from "drizzle-orm";
import { boolean, index, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";

import { rbacRole, rbacUserRole } from "./rbac";

// ============================================================================
// better-auth core tables (must match better-auth expected schemas)
// ============================================================================

export const user = pgTable(
  "user",
  {
    id: text("id").primaryKey(),
    email: varchar("email", { length: 255 }).notNull().unique(),
    emailVerified: boolean("email_verified").default(false).notNull(),
    name: varchar("name", { length: 255 }).notNull(),
    image: text("image"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    // Extended fields (app-specific, beyond better-auth core)
    username: varchar("username", { length: 100 }).unique(),
    isInvited: boolean("is_invited").default(false).notNull(),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    // RBAC extensions
    /** Org membership — links user into the org tree for rule-based role grants. */
    orgId: varchar("org_id", { length: 64 }),
    /** "active" | "disabled" — mirrors rbac_user_role engine status. */
    rbacStatus: varchar("rbac_status", { length: 20 }).notNull().default("active"),
  },
  (t) => [
    index("user_email_idx").on(t.email),
    index("user_username_idx").on(t.username),
    index("user_org_idx").on(t.orgId),
  ],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("account_user_id_idx").on(t.userId)],
);

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("session_user_id_idx").on(t.userId), index("session_token_idx").on(t.token)],
);

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const jwks = pgTable("jwks", {
  id: text("id").primaryKey(),
  publicKey: text("public_key").notNull(),
  privateKey: text("private_key").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// ============================================================================
// App-specific tables (subscription — not managed by better-auth)
// ============================================================================

export const userSubscription = pgTable(
  "user_subscription",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .unique()
      .references(() => user.id, { onDelete: "cascade" }),
    tier: varchar("tier", { length: 20 }).default("free").notNull(),
    source: varchar("source", { length: 20 }).default("default").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("subscription_user_id_idx").on(t.userId), index("subscription_tier_idx").on(t.tier)],
);

// ============================================================================
// Relations
// ============================================================================

export const userRelations = relations(user, ({ many, one }) => ({
  accounts: many(account),
  sessions: many(session),
  /** RBAC role assignments (replaces legacy role_mappings). */
  roleGrants: many(rbacUserRole, { relationName: "userRoleGrants" }),
  subscription: one(userSubscription, { fields: [user.id], references: [userSubscription.userId] }),
}));

export const accountRelations = relations(account, ({ one }) => ({
  user: one(user, { fields: [account.userId], references: [user.id] }),
}));

export const sessionRelations = relations(session, ({ one }) => ({
  user: one(user, { fields: [session.userId], references: [user.id] }),
}));

export const userSubscriptionRelations = relations(userSubscription, ({ one }) => ({
  user: one(user, { fields: [userSubscription.userId], references: [user.id] }),
}));

// Defined here (not in rbac.ts) to avoid circular imports — user.ts already imports rbacUserRole.
export const rbacUserRoleRelations = relations(rbacUserRole, ({ one }) => ({
  role: one(rbacRole, { fields: [rbacUserRole.roleId], references: [rbacRole.id] }),
  user: one(user, { relationName: "userRoleGrants", fields: [rbacUserRole.userId], references: [user.id] }),
}));
