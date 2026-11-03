// ============================================================================
// RBAC — enterprise role-based access control (SPEC v2: person-centric)
//
// Org tree answers "where is someone". Permissions are granted exclusively
// through user_roles (source = manual | rule). The org tree is never a
// permission-holder — it is only used by onboarding rules and scope checks.
// ============================================================================

export type RbacRiskLevel = "low" | "medium" | "high";
export type RbacStatus = "active" | "disabled";
export type RbacUserRoleSource = "manual" | "rule";
export type RbacReviewStatus = "ok" | "needs_review";
export type RbacChangeRequestStatus = "submitted" | "conflict" | "pending" | "applied" | "rejected" | "withdrawn";
export type RbacChangeItemType =
  | "create_role"
  | "create_permission"
  | "grant"
  | "revoke"
  | "rule_create"
  | "rule_update"
  | "rule_disable"
  | "assign"
  | "unassign";

// ── Core entities ──────────────────────────────────────────────────────────

/** Hierarchical org node. Only used for rule matching and admin scope. */
export interface RbacOrg {
  id: string;
  name: string;
  parentId: string | null;
  /** Ancestor chain stored as path, e.g. /root/child/ */
  path: string;
  sort: number;
}

/** User membership in an org (many-to-many). */
export interface RbacOrgMember {
  orgId: string;
  userId: string;
  displayName: string | null;
  joinedAt: string;
  addedBy: string | null;
}

export interface RbacRoleTranslation {
  name?: string;
  purpose?: string;
  description?: string;
}
export type RbacRoleTranslations = Partial<Record<"en" | "zh", RbacRoleTranslation>>;

/** A named set of permissions; id is a code string, e.g. "admin". */
export interface RbacRole {
  translations?: RbacRoleTranslations;
  purpose?: string;
  id: string;
  name: string;
  description: string;
  status: RbacStatus;
  isSystem: boolean;
}

/** Role enriched with permission grants and member count — the shape returned by the API. */
export interface RbacRoleView extends RbacRole {
  /** Permission code IDs assigned to this role, e.g. ["users:read", "tasks:manage"]. */
  permissionIds: string[];
  userCount: number;
}

/** Alias used throughout the admin UI. */
export type Role = RbacRoleView;

/** A single capability; id is a code, e.g. "users:read". */
export interface RbacPermission {
  id: string;
  name: string;
  /** First segment of id, e.g. "users" for "users:read". */
  module: string;
  riskLevel: RbacRiskLevel;
}

/** One user ↔ role relationship with provenance (server-internal, with Date fields). */
export interface RbacUserRole {
  id: number;
  userId: string;
  roleId: string;
  source: RbacUserRoleSource;
  ruleId: string | null;
  expiresAt: Date | null;
  reason: string | null;
  grantedBy: string | null;
  grantedAt: Date;
  reviewStatus: RbacReviewStatus;
}

/** API-facing user-role grant (dates serialized to ISO strings). */
export interface RbacUserRoleView {
  id: number;
  userId: string;
  roleId: string;
  source: RbacUserRoleSource;
  ruleId: string | null;
  expiresAt: string | null;
  reason: string | null;
  grantedBy: string | null;
  grantedAt: string;
  reviewStatus: RbacReviewStatus;
}

/** An onboarding rule: member of org → auto-grant role. */
export interface RbacRule {
  id: string;
  name: string;
  orgId: string;
  includeChildren: boolean;
  roleId: string;
  enabled: boolean;
  excludedUserIds: string[];
}

// ── Service-layer lightweight types ────────────────────────────────────────

/** Minimal user shape used by the rule engine and canManage check. */
export interface RbacUserSummary {
  id: string;
  name: string;
  orgIds: string[];
  status: RbacStatus;
}

/** One path through which a permission is held. */
export interface RbacPermissionPath {
  roleId: string;
  source: RbacUserRoleSource;
  ruleId: string | null;
}

export interface RbacExplainResult {
  allowed: boolean;
  paths: RbacPermissionPath[];
  /** Role ids that include the permission — populated when denied. */
  candidates: string[];
}

export interface RbacSummary {
  users: number;
  activeUsers: number;
  rules: number;
  ruleGrants: number;
  roles: number;
  permissions: number;
  highRiskUsers: number;
  manualGrants: number;
  activeWithoutRoles: number;
}

export interface RbacRoleOwners {
  total: number;
  manual: number;
  /** ruleId → count of users holding this role via that rule. */
  rules: Record<string, number>;
}

// ── Change set ─────────────────────────────────────────────────────────────

export interface RbacChangeSet {
  baseVersion: number;
  reason: string;
  createdRoles?: Pick<RbacRole, "id" | "name" | "description" | "purpose" | "translations">[];
  createdPermissions?: Pick<RbacPermission, "id" | "name" | "module" | "riskLevel">[];
  rolePermissions?: {
    grant: { roleId: string; permissionId: string }[];
    revoke: { roleId: string; permissionId: string }[];
  };
  rules?: {
    create: (Omit<RbacRule, "id" | "excludedUserIds"> & { id?: string; excludedUserIds?: string[] })[];
    update: RbacRule[];
    disable: string[];
  };
  manualGrants?: {
    assign: { userId: string; roleId: string; expiresAt?: string | null }[];
    unassign: { userId: string; roleId: string }[];
  };
}

export interface RbacChangeSetPreview {
  version: number;
  stale: boolean;
  addedPermissionIds: string[];
  removedPermissionIds: string[];
  members: { userId: string; name: string; addedPermissionIds: string[]; removedPermissionIds: string[] }[];
  items: number;
  affectedUsers: number;
  affectedUserIds: string[];
  highRiskItems: number;
  /** Advisory only; approval authorization uses rbac:manage. */
  approver: "security" | "rbac_manager";
}

/** RbacRule enriched with display data for admin views. */
export interface RbacRuleView extends RbacRule {
  /** Display name of the org this rule applies to. */
  orgName: string | null;
  /** Display name of the role this rule grants. */
  roleName: string;
  /** Number of active grants produced by this rule. */
  grantCount: number;
}

/** One entry from the RBAC audit trail. */
export interface RbacAuditEntry {
  id: number;
  actorId: string;
  actorName: string | null;
  action: string;
  targetType: string;
  targetId: string;
  before: unknown;
  after: unknown;
  requestId: number | null;
  at: string;
}

export interface RbacAuditPage {
  items: RbacAuditEntry[];
  total: number;
  page: number;
  pageSize: number;
}

/** Current draft belonging to one admin user. */
export interface RbacDraft {
  userId: string;
  draft: RbacChangeSet;
  baseVersion: number;
  updatedAt: string;
}

/** Change request summary for list views. */
export interface RbacChangeRequestSummary {
  id: number;
  authorId: string;
  authorName: string | null;
  status: RbacChangeRequestStatus;
  baseVersion: number;
  reason: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewReason: string | null;
  itemCount: number;
  createdAt: string;
  updatedAt: string;
  impact: Pick<RbacChangeSetPreview, "affectedUsers" | "addedPermissionIds" | "removedPermissionIds"> | null;
}

/** One item within a change request. */
export interface RbacChangeRequestItem {
  id: number;
  type: RbacChangeItemType;
  payload: unknown;
  status: string;
}

/** Full change request detail — summary + items. */
export interface RbacChangeRequestDetail extends RbacChangeRequestSummary {
  items: RbacChangeRequestItem[];
}

export interface RbacChangeRequestPage {
  items: RbacChangeRequestSummary[];
  total: number;
  page: number;
  pageSize: number;
}

// ── New read endpoints (overview page + matrix + check + orgs tree) ─────────

/** User role grant enriched with human-readable names for the access detail view. */
export interface RbacUserRoleDetail {
  id: number;
  roleId: string;
  roleName: string;
  source: RbacUserRoleSource;
  ruleId: string | null;
  /** Display name of the rule that produced this grant, if source = rule. */
  ruleName: string | null;
  expiresAt: string | null;
  reason: string | null;
  grantedAt: string;
  reviewStatus: RbacReviewStatus;
}

/** Full access picture for one user: their role grants + the effective permission set. */
export interface RbacUserAccess {
  roles: RbacUserRoleDetail[];
  /** Effective permission code IDs (union of all roles, or ["*:*"] for admin). */
  permissions: string[];
}

/** Role × permission matrix for the matrix view. */
export interface RbacMatrix {
  roles: Pick<RbacRole, "id" | "name" | "isSystem" | "description">[];
  permissions: RbacPermission[];
  grants: { roleId: string; permissionId: string }[];
}

/** One org node in the lazy-loaded tree. */
export interface RbacOrgTreeNode {
  id: string;
  name: string;
  parentId: string | null;
  /** Number of direct children (0 = leaf, >0 = expandable). */
  childCount: number;
  /** Number of directly-assigned active users. */
  memberCount: number;
}

/** Permission check result — enriched for display (paths include names). */
export interface RbacCheckResult {
  allowed: boolean;
  paths: Array<{
    roleId: string;
    roleName: string;
    source: RbacUserRoleSource;
    ruleId: string | null;
    ruleName: string | null;
  }>;
  /** Roles that include the queried permission — populated when denied. */
  candidateRoles: Array<{ id: string; name: string }>;
}

/** Minimal person directory for organization and role administration. */
export interface RbacDirectory {
  version: number;
  users: { id: string; name: string; email?: string; orgIds: string[]; status: string }[];
  grants: RbacUserRoleView[];
}

export interface RbacRulePreview {
  version: number;
  matchedUserIds: string[];
  grantedUserIds: string[];
  addedUserIds: string[];
  removedUserIds: string[];
  retainedUserIds: string[];
  memberChanges: { userId: string; addedPermissionIds: string[]; removedPermissionIds: string[] }[];
}
