import { index, integer, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";

// ============================================================================
// RBAC — permission catalog (groups → permissions) + role↔permission grants.
//
// `rbac_` prefix groups these in the DB. No FK — referential integrity is
// enforced in the service layer (deleting a group cascades its permissions +
// their role grants), matching the project's no-FK convention.
//
// Roles live in the pre-existing `role` / `user_role` tables (schemas/user.ts).
// A role's grants = rbac_role_permission rows keyed by role_id + permission_key.
// ============================================================================

export const rbacPermissionGroup = pgTable("rbac_permission_group", {
  // key prefix, e.g. "users" — permission keys read `${id}:${action}`.
  id: varchar("id", { length: 64 }).primaryKey(),
  name: varchar("name", { length: 120 }).notNull(),
  route: varchar("route", { length: 200 }).notNull(),
  category: varchar("category", { length: 16 }).notNull(),
  description: text("description"),
  warn: text("warn"),
  sort: integer("sort").default(0).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const rbacPermission = pgTable(
  "rbac_permission",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    groupId: varchar("group_id", { length: 64 }).notNull(),
    // the identifier guards check, e.g. "users:read". Unique + immutable.
    key: varchar("key", { length: 128 }).notNull().unique(),
    name: varchar("name", { length: 120 }).notNull(),
    description: text("description"),
    sort: integer("sort").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("rbac_permission_group_idx").on(t.groupId)],
);

export const rbacRolePermission = pgTable(
  "rbac_role_permission",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    roleId: uuid("role_id").notNull(),
    permissionKey: varchar("permission_key", { length: 128 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("rbac_role_permission_unique_idx").on(t.roleId, t.permissionKey),
    index("rbac_role_permission_role_idx").on(t.roleId),
    index("rbac_role_permission_key_idx").on(t.permissionKey),
  ],
);
