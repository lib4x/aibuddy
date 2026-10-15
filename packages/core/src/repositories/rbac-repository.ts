// RBAC data access — SPEC v2 (person-centric). Row types mirror the DB shape;
// the service assembles them into domain objects. No FK in the DB — service
// layer enforces integrity (cascades happen in repository transactions).

// ── Row types ──────────────────────────────────────────────────────────────

export interface RbacRoleRow {
  /** Code key, e.g. "admin" */
  id: string;
  /** Human-readable display name */
  name: string;
  description: string;
  status: string;
  isSystem: boolean;
  updatedAt: Date;
}

export interface RbacPermissionRow {
  /** Code key, e.g. "users:read" */
  id: string;
  name: string;
  /** First segment of id */
  module: string;
  riskLevel: string;
}

export interface RbacRolePermissionRow {
  roleId: string;
  permissionId: string;
}

export interface RbacUserRoleRow {
  id: number;
  userId: string;
  roleId: string;
  source: string;
  ruleId: string | null;
  expiresAt: Date | null;
  reason: string | null;
  grantedBy: string | null;
  grantedAt: Date;
  reviewStatus: string;
}

export interface RbacOrgRow {
  id: string;
  name: string;
  parentId: string | null;
  path: string;
  sort: number;
}

export interface RbacRuleRow {
  id: string;
  name: string;
  orgId: string;
  includeChildren: boolean;
  roleId: string;
  enabled: boolean;
  excludedUserIds: string[];
}

export interface RbacUserSummaryRow {
  id: string;
  name: string;
  orgId: string | null;
  /** "active" | "disabled" */
  status: string;
}

export interface RbacAuditEntryRow {
  id: number;
  actorId: string;
  actorName: string | null;
  action: string;
  targetType: string;
  targetId: string;
  before: unknown;
  after: unknown;
  at: Date;
}

export interface RbacDraftRow {
  userId: string;
  draft: unknown;
  baseVersion: number;
  updatedAt: Date;
}

export interface RbacChangeRequestRow {
  id: number;
  authorId: string;
  authorName: string | null;
  status: string;
  baseVersion: number;
  reason: string;
  notifyUsers: boolean;
  approverGroup: string | null;
  itemCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface RbacChangeItemRow {
  id: number;
  requestId: number;
  type: string;
  payload: unknown;
  status: string;
}

// ── Repository interface ────────────────────────────────────────────────────

export interface RbacRepository {
  // ── Roles ──
  listRoles(): Promise<RbacRoleRow[]>;
  findRoleById(id: string): Promise<RbacRoleRow | null>;
  createRole(input: {
    id: string;
    name: string;
    description: string;
    isSystem?: boolean;
  }): Promise<RbacRoleRow>;
  updateRole(id: string, patch: { name?: string; description?: string; status?: string }): Promise<void>;
  /** Returns false if role is protected (isSystem) or has members. */
  deleteRole(id: string): Promise<boolean>;

  // ── Permissions ──
  listPermissions(): Promise<RbacPermissionRow[]>;
  /**
   * Idempotent bulk upsert — inserts rows or updates name/riskLevel on conflict.
   * Used by bootstrap seed to synchronize the static catalog.
   */
  upsertPermissions(permissions: RbacPermissionRow[]): Promise<void>;

  // ── Role ↔ permission grants ──
  listRolePermissions(): Promise<RbacRolePermissionRow[]>;
  listPermissionsForRole(roleId: string): Promise<string[]>;
  /** Replace the full grant set for a role in one transaction. */
  setRolePermissions(roleId: string, permissionIds: string[]): Promise<void>;

  // ── User roles ──
  listUserRoles(userId: string): Promise<RbacUserRoleRow[]>;
  getAllUserRoles(): Promise<RbacUserRoleRow[]>;
  /** Insert a manual grant; silently no-ops on duplicate. */
  grantRoleManual(input: {
    userId: string;
    roleId: string;
    grantedBy?: string;
    expiresAt?: Date | null;
    reason?: string | null;
  }): Promise<void>;
  revokeRoleManual(userId: string, roleId: string): Promise<void>;
  /** Insert a rule grant; silently no-ops on duplicate. */
  grantRoleByRule(userId: string, roleId: string, ruleId: string): Promise<void>;
  /** Remove all user_role rows produced by this rule. Returns removed count. */
  revokeRolesByRule(ruleId: string): Promise<number>;
  /** Remove all grants for a user (used when disabling a user). Returns count. */
  revokeAllUserRoles(userId: string): Promise<number>;
  /** Mark all manual grants for a user as needs_review (called on org move). */
  markManualGrantsNeedsReview(userId: string): Promise<void>;
  /** Delete expired manual grants. Returns removed count. */
  expireManualGrants(now: Date): Promise<number>;

  // ── Auth check (critical path — called on every authenticated request) ──
  /**
   * Returns the effective permission IDs for the user: union of all non-expired
   * role grants. Returns ["*:*"] if the user holds the "admin" system role.
   */
  getEffectivePermissions(userId: string): Promise<string[]>;
  /** Role IDs (codes) the user currently holds. */
  getUserRoleIds(userId: string): Promise<string[]>;

  // ── Orgs ──
  listOrgs(): Promise<RbacOrgRow[]>;
  findOrgById(id: string): Promise<RbacOrgRow | null>;
  createOrg(input: { id: string; name: string; parentId?: string | null; sort?: number }): Promise<RbacOrgRow>;
  updateOrg(id: string, patch: { name?: string; parentId?: string | null; sort?: number }): Promise<void>;
  deleteOrg(id: string): Promise<boolean>;

  // ── Rules ──
  listRules(): Promise<RbacRuleRow[]>;
  findRuleById(id: string): Promise<RbacRuleRow | null>;
  upsertRule(rule: RbacRuleRow): Promise<void>;
  disableRule(ruleId: string): Promise<void>;
  deleteRule(id: string): Promise<void>;

  // ── Users (minimal shape for rule engine and canManage) ──
  listUserSummaries(): Promise<RbacUserSummaryRow[]>;
  findUserSummary(userId: string): Promise<RbacUserSummaryRow | null>;

  // ── Rollups ──
  /** roleId → member count (from non-expired rbac_user_role). */
  roleUserCounts(): Promise<Record<string, number>>;

  // ── Version (optimistic concurrency) ──
  getVersion(): Promise<number>;
  /** Atomically increment + return new version. */
  bumpVersion(): Promise<number>;

  // ── Draft ──
  getDraft(userId: string): Promise<RbacDraftRow | null>;
  upsertDraft(userId: string, draft: unknown, baseVersion: number): Promise<void>;
  deleteDraft(userId: string): Promise<void>;

  // ── Change requests ──
  createChangeRequest(input: {
    authorId: string;
    baseVersion: number;
    reason: string;
    notifyUsers: boolean;
  }): Promise<RbacChangeRequestRow>;
  createChangeItems(items: { requestId: number; type: string; payload: unknown }[]): Promise<void>;
  listChangeRequests(params: {
    page: number;
    pageSize: number;
    status?: string;
  }): Promise<{ items: RbacChangeRequestRow[]; total: number }>;
  getChangeRequestWithItems(id: number): Promise<{ request: RbacChangeRequestRow; items: RbacChangeItemRow[] } | null>;
  updateChangeRequestStatus(id: number, status: string): Promise<void>;

  // ── Audit log ──
  writeAuditLog(entry: {
    actorId: string;
    action: string;
    targetType: string;
    targetId: string;
    before?: unknown;
    after?: unknown;
  }): Promise<void>;
  queryAuditLog(params: {
    page: number;
    pageSize: number;
    actorId?: string;
    targetType?: string;
  }): Promise<{ items: RbacAuditEntryRow[]; total: number }>;
}
