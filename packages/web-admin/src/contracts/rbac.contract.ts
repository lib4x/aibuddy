import type {
  NewOrg,
  NewRbacRule,
  NewRole,
  OrgUpdate,
  PermissionGroupWithPermissions,
  RbacAuditPage,
  RbacChangeRequestDetail,
  RbacChangeRequestPage,
  RbacChangeSetPreview,
  RbacCheckResult,
  RbacDraft,
  RbacMatrix,
  RbacOrg,
  RbacOrgTreeNode,
  RbacRule,
  RbacRuleView,
  RbacSummary,
  RbacUserAccess,
  RbacUserRoleView,
  Role,
  RoleUpdate,
  RuleUpdate,
} from "@aibuddy/common";

/** Client contract for RBAC v2 administration. */
export interface RbacClient {
  // ── Permission catalog (read-only) ─────────────────────────────────────────
  listPermissionGroups(): Promise<PermissionGroupWithPermissions[]>;

  // ── Roles ──────────────────────────────────────────────────────────────────
  listRoles(): Promise<Role[]>;
  listAssignableRoles(): Promise<Pick<Role, "id" | "name">[]>;
  createRole(input: NewRole): Promise<Role>;
  updateRole(id: string, input: RoleUpdate): Promise<void>;
  deleteRole(id: string): Promise<void>;

  // ── User role grants ────────────────────────────────────────────────────────
  listUserRoles(userId: string): Promise<RbacUserRoleView[]>;
  grantRole(userId: string, roleId: string, opts?: { expiresAt?: string; reason?: string }): Promise<void>;
  revokeRole(userId: string, roleId: string): Promise<void>;

  // ── Org tree ────────────────────────────────────────────────────────────────
  listOrgs(): Promise<RbacOrg[]>;
  createOrg(input: NewOrg): Promise<RbacOrg>;
  updateOrg(id: string, input: OrgUpdate): Promise<void>;
  deleteOrg(id: string): Promise<void>;

  // ── Rules ──────────────────────────────────────────────────────────────────
  listRules(): Promise<RbacRuleView[]>;
  createRule(input: NewRbacRule): Promise<RbacRule>;
  updateRule(id: string, input: RuleUpdate): Promise<void>;
  deleteRule(id: string): Promise<void>;

  // ── Audit log ──────────────────────────────────────────────────────────────
  listAuditLog(params?: { page?: number; pageSize?: number; targetType?: string }): Promise<RbacAuditPage>;

  // ── Draft ───────────────────────────────────────────────────────────────────
  getDraft(): Promise<RbacDraft | null>;
  saveDraft(draft: unknown, baseVersion: number): Promise<void>;
  clearDraft(): Promise<void>;
  submitDraft(reason: string, notifyUsers?: boolean): Promise<RbacChangeRequestDetail>;

  // ── Change requests ─────────────────────────────────────────────────────────
  listChangeRequests(params?: { page?: number; pageSize?: number; status?: string }): Promise<RbacChangeRequestPage>;
  getChangeRequest(id: number): Promise<RbacChangeRequestDetail>;
  approveChangeRequest(id: number): Promise<void>;
  rejectChangeRequest(id: number): Promise<void>;
  withdrawChangeRequest(id: number): Promise<void>;

  // ── Overview read APIs ───────────────────────────────────────────────────────
  getSummary(): Promise<RbacSummary>;
  getUserAccess(userId: string): Promise<RbacUserAccess>;
  getMatrix(): Promise<RbacMatrix>;
  checkPermission(userId: string, permissionId: string): Promise<RbacCheckResult>;
  getOrgsTree(parentId?: string | null): Promise<RbacOrgTreeNode[]>;
  previewChangeRequest(id: number): Promise<RbacChangeSetPreview>;
}
