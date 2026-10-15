import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";

// ============================================================================
// RBAC — enterprise role-based access control (SPEC v2: person-centric).
//
// Org tree = "where is someone". Permissions flow exclusively through
// rbac_user_role (source = manual | rule). No FK — service layer enforces
// integrity. All 12 tables prefixed rbac_.
// ============================================================================

/** Hierarchical org node. Used only for rule matching and admin scope. */
export const rbacOrg = pgTable("rbac_org", {
  /** Code, e.g. "engineering" or "root" */
  id: varchar("id", { length: 64 }).primaryKey(),
  name: varchar("name", { length: 120 }).notNull(),
  parentId: varchar("parent_id", { length: 64 }),
  /** Materialized ancestor path, e.g. "/root/engineering/" */
  path: varchar("path", { length: 500 }).notNull().default("/"),
  sort: smallint("sort").default(0).notNull(),
});

/** Role — id is the code key (e.g. "admin", "user"). */
export const rbacRole = pgTable("rbac_role", {
  /** Immutable code key, e.g. "admin" */
  id: varchar("id", { length: 64 }).primaryKey(),
  /** Human-readable display name, unique */
  name: varchar("name", { length: 120 }).notNull().unique(),
  description: text("description").notNull().default(""),
  status: varchar("status", { length: 20 }).notNull().default("active"),
  /** System roles (admin, user) cannot be deleted */
  isSystem: boolean("is_system").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

/** Permission — id is the code key (e.g. "users:read"). */
export const rbacPermission = pgTable("rbac_permission", {
  /** Permission code, e.g. "users:read" */
  id: varchar("id", { length: 128 }).primaryKey(),
  name: varchar("name", { length: 120 }).notNull(),
  /** First segment of id, e.g. "users" */
  module: varchar("module", { length: 64 }).notNull(),
  riskLevel: varchar("risk_level", { length: 16 }).notNull().default("low"),
});

/** Role ↔ permission junction. */
export const rbacRolePermission = pgTable(
  "rbac_role_permission",
  {
    roleId: varchar("role_id", { length: 64 }).notNull(),
    permissionId: varchar("permission_id", { length: 128 }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.roleId, t.permissionId] }),
    index("rbac_role_permission_role_idx").on(t.roleId),
  ],
);

/** One user ↔ role assignment with full provenance. */
export const rbacUserRole = pgTable(
  "rbac_user_role",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: text("user_id").notNull(),
    roleId: varchar("role_id", { length: 64 }).notNull(),
    /** "manual" = admin-assigned, "rule" = auto-assigned by onboarding rule */
    source: varchar("source", { length: 16 }).notNull(),
    /** Set only when source = "rule" */
    ruleId: varchar("rule_id", { length: 64 }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    reason: text("reason"),
    grantedBy: text("granted_by"),
    grantedAt: timestamp("granted_at", { withTimezone: true }).defaultNow().notNull(),
    /** "ok" | "needs_review" — set to needs_review when user moves org */
    reviewStatus: varchar("review_status", { length: 20 }).notNull().default("ok"),
  },
  (t) => [
    index("rbac_user_role_user_idx").on(t.userId),
    index("rbac_user_role_role_idx").on(t.roleId),
    // One manual grant per (user, role) — PostgreSQL treats NULL≠NULL so the
    // partial constraint only covers source='manual' rows.
    uniqueIndex("rbac_user_role_manual_uniq")
      .on(t.userId, t.roleId)
      .where(sql`source = 'manual'`),
    // One rule grant per (user, role, rule).
    uniqueIndex("rbac_user_role_rule_uniq")
      .on(t.userId, t.roleId, t.ruleId)
      .where(sql`source = 'rule'`),
  ],
);

/** Onboarding rule: being a member of org → auto-grant role. */
export const rbacRule = pgTable("rbac_rule", {
  id: varchar("id", { length: 64 }).primaryKey(),
  name: varchar("name", { length: 120 }).notNull(),
  orgId: varchar("org_id", { length: 64 }).notNull(),
  includeChildren: boolean("include_children").notNull().default(true),
  roleId: varchar("role_id", { length: 64 }).notNull(),
  enabled: boolean("enabled").notNull().default(true),
  excludedUserIds: jsonb("excluded_user_ids").$type<string[]>().notNull().default([]),
});

/** Which user is an admin of which org (for canManage scope check). */
export const rbacOrgAdmin = pgTable(
  "rbac_org_admin",
  {
    userId: text("user_id").notNull(),
    orgId: varchar("org_id", { length: 64 }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.orgId] })],
);

/** Singleton monotonic version counter for optimistic concurrency (id always = 1). */
export const rbacVersion = pgTable("rbac_version", {
  id: integer("id").primaryKey().default(1),
  version: bigint("version", { mode: "number" }).notNull().default(0),
});

/** A change request grouping one or more change items awaiting approval. */
export const rbacChangeRequest = pgTable("rbac_change_request", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  authorId: text("author_id").notNull(),
  /** submitted | conflict | pending | applied | rejected | withdrawn */
  status: varchar("status", { length: 20 }).notNull().default("submitted"),
  baseVersion: bigint("base_version", { mode: "number" }).notNull(),
  reason: text("reason").notNull(),
  notifyUsers: boolean("notify_users").notNull().default(false),
  /** security | org_admin */
  approverGroup: varchar("approver_group", { length: 20 }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

/** A single atomic change within a change request. */
export const rbacChangeItem = pgTable(
  "rbac_change_item",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    requestId: bigint("request_id", { mode: "number" }).notNull(),
    /** create_role | create_permission | grant | revoke | rule_create | rule_update | rule_disable | assign | unassign */
    type: varchar("type", { length: 30 }).notNull(),
    payload: jsonb("payload").notNull(),
    status: varchar("status", { length: 20 }).notNull().default("pending"),
  },
  (t) => [index("rbac_change_item_request_idx").on(t.requestId)],
);

/** Per-user draft change set (one per user, upserted). */
export const rbacDraft = pgTable("rbac_draft", {
  userId: text("user_id").primaryKey(),
  draft: jsonb("draft").notNull(),
  baseVersion: bigint("base_version", { mode: "number" }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

/** Append-only audit trail for all RBAC mutations. */
export const rbacAuditLog = pgTable(
  "rbac_audit_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    actorId: text("actor_id").notNull(),
    action: varchar("action", { length: 30 }).notNull(),
    targetType: varchar("target_type", { length: 30 }).notNull(),
    targetId: text("target_id").notNull(),
    before: jsonb("before"),
    after: jsonb("after"),
    requestId: bigint("request_id", { mode: "number" }),
    at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("rbac_audit_actor_idx").on(t.actorId),
    index("rbac_audit_target_idx").on(t.targetType, t.targetId),
  ],
);

// ============================================================================
// Relations
// ============================================================================

// rbacUserRoleRelations lives in user.ts to avoid circular imports (user.ts already imports rbacUserRole).
