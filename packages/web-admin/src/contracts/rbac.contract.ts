import type {
  NewOrg,
  NewRbacRule,
  NewRole,
  OrgUpdate,
  PermissionGroupWithPermissions,
  RbacApprove,
  RbacAuditPage,
  RbacAuditQuery,
  RbacChangeRequestDetail,
  RbacChangeRequestPage,
  RbacChangeRequestQuery,
  RbacChangeSetPreview,
  RbacCheckResult,
  RbacDirectory,
  RbacDraft,
  RbacMatrix,
  RbacMembershipInput,
  RbacOrg,
  RbacOrgMember,
  RbacOrgTreeNode,
  RbacRule,
  RbacRulePreview,
  RbacRulePreviewInput,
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
  getDirectory(): Promise<RbacDirectory>;
  previewRule(input: RbacRulePreviewInput): Promise<RbacRulePreview>;
  changeMembership(input: RbacMembershipInput): Promise<void>;
  // ── Permission catalog (read-only) ─────────────────────────────────────────
  listPermissionGroups(): Promise<PermissionGroupWithPermissions[]>;

  // ── Roles ──────────────────────────────────────────────────────────────────
  listRoles(): Promise<Role[]>;
  listAssignableRoles(): Promise<Pick<Role, "id" | "name" | "isSystem" | "translations">[]>;
  createRole(input: NewRole): Promise<Role>;
  updateRole(id: string, input: RoleUpdate): Promise<void>;
  deleteRole(id: string): Promise<void>;

  // ── User role grants ────────────────────────────────────────────────────────
  listUserRoles(userId: string): Promise<RbacUserRoleView[]>;
  grantRole(userId: string, roleId: string, opts?: { expiresAt?: string; reason?: string }): Promise<void>;
  revokeRole(userId: string, roleId: string): Promise<void>;
  confirmGrantReview(userId: string, roleId: string, expectedVersion: number): Promise<void>;

  // ── Org tree ────────────────────────────────────────────────────────────────
  listOrgs(): Promise<RbacOrg[]>;
  createOrg(input: NewOrg): Promise<RbacOrg>;
  updateOrg(id: string, input: OrgUpdate): Promise<void>;
  deleteOrg(id: string): Promise<void>;
  listOrgMembers(orgId: string): Promise<RbacOrgMember[]>;
  addOrgMember(orgId: string, userId: string): Promise<void>;
  removeOrgMember(orgId: string, userId: string): Promise<void>;

  // ── Rules ──────────────────────────────────────────────────────────────────
  listRules(): Promise<RbacRuleView[]>;
  createRule(input: NewRbacRule): Promise<RbacRule>;
  updateRule(id: string, input: RuleUpdate): Promise<void>;
  deleteRule(id: string): Promise<void>;

  // ── Audit log ──────────────────────────────────────────────────────────────
  listAuditLog(params?: Partial<RbacAuditQuery>): Promise<RbacAuditPage>;

  // ── Draft ───────────────────────────────────────────────────────────────────
  getDraft(): Promise<RbacDraft | null>;
  saveDraft(draft: unknown, baseVersion: number, roleId?: string): Promise<void>;
  clearDraft(roleId?: string): Promise<void>;
  submitDraft(
    reason: string,
    options?: { roleId?: string; expectedDraftUpdatedAt?: string },
  ): Promise<RbacChangeRequestDetail>;

  // ── Change requests ─────────────────────────────────────────────────────────
  listChangeRequests(params?: Partial<RbacChangeRequestQuery>): Promise<RbacChangeRequestPage>;
  getChangeRequest(id: number): Promise<RbacChangeRequestDetail>;
  approveChangeRequest(id: number, review: RbacApprove): Promise<void>;
  rejectChangeRequest(id: number, reason: string): Promise<void>;
  withdrawChangeRequest(id: number): Promise<void>;

  // ── Overview read APIs ───────────────────────────────────────────────────────
  getSummary(): Promise<RbacSummary>;
  getUserAccess(userId: string): Promise<RbacUserAccess>;
  getMatrix(): Promise<RbacMatrix>;
  checkPermission(userId: string, permissionId: string): Promise<RbacCheckResult>;
  getOrgsTree(parentId?: string | null): Promise<RbacOrgTreeNode[]>;
  previewChangeRequest(id: number): Promise<RbacChangeSetPreview>;
}
