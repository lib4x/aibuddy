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
import type { RequestFn } from "@aibuddy/app/api/request";

export function createRbacModule(request: RequestFn) {
  return {
    getDirectory: () => request<RbacDirectory>("/api/admin/rbac/directory"),
    previewRule: (input: RbacRulePreviewInput) =>
      request<RbacRulePreview>("/api/admin/rbac/rules/preview", { method: "POST", body: JSON.stringify(input) }),
    changeMembership: (input: RbacMembershipInput) =>
      request<void>("/api/admin/rbac/memberships", { method: "POST", body: JSON.stringify(input) }),
    // ── catalog ─────────────────────────────────────────────────────────────
    listPermissionGroups: () => request<PermissionGroupWithPermissions[]>("/api/admin/rbac/permission-groups"),

    // ── roles ────────────────────────────────────────────────────────────────
    listRoles: () => request<Role[]>("/api/admin/rbac/roles"),
    listAssignableRoles: () =>
      request<Pick<Role, "id" | "name" | "isSystem" | "translations">[]>("/api/admin/rbac/assignable-roles"),
    createRole: (input: NewRole) =>
      request<Role>("/api/admin/rbac/roles", { method: "POST", body: JSON.stringify(input) }),
    updateRole: (id: string, input: RoleUpdate) =>
      request<void>(`/api/admin/rbac/roles/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
    deleteRole: (id: string) => request<void>(`/api/admin/rbac/roles/${id}`, { method: "DELETE" }),

    // ── user role grants ─────────────────────────────────────────────────────
    listUserRoles: (userId: string) => request<RbacUserRoleView[]>(`/api/admin/rbac/users/${userId}/roles`),
    grantRole: (userId: string, roleId: string, opts?: { expiresAt?: string; reason?: string }) =>
      request<void>(`/api/admin/rbac/users/${userId}/roles`, {
        method: "POST",
        body: JSON.stringify({ roleId, ...opts }),
      }),
    revokeRole: (userId: string, roleId: string) =>
      request<void>(`/api/admin/rbac/users/${userId}/roles/${roleId}`, { method: "DELETE" }),
    confirmGrantReview: (userId: string, roleId: string, expectedVersion: number) =>
      request<void>(`/api/admin/rbac/users/${userId}/roles/${roleId}/review`, {
        method: "POST",
        body: JSON.stringify({ expectedVersion }),
      }),

    // ── org tree ─────────────────────────────────────────────────────────────
    listOrgs: () => request<RbacOrg[]>("/api/admin/rbac/orgs"),
    createOrg: (input: NewOrg) =>
      request<RbacOrg>("/api/admin/rbac/orgs", { method: "POST", body: JSON.stringify(input) }),
    updateOrg: (id: string, input: OrgUpdate) =>
      request<void>(`/api/admin/rbac/orgs/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
    deleteOrg: (id: string) => request<void>(`/api/admin/rbac/orgs/${id}`, { method: "DELETE" }),
    listOrgMembers: (orgId: string) => request<RbacOrgMember[]>(`/api/admin/rbac/orgs/${orgId}/members`),
    addOrgMember: (orgId: string, userId: string) =>
      request<void>(`/api/admin/rbac/orgs/${orgId}/members`, { method: "POST", body: JSON.stringify({ userId }) }),
    removeOrgMember: (orgId: string, userId: string) =>
      request<void>(`/api/admin/rbac/orgs/${orgId}/members/${userId}`, { method: "DELETE" }),

    // ── rules ─────────────────────────────────────────────────────────────────
    listRules: () => request<RbacRuleView[]>("/api/admin/rbac/rules"),
    createRule: (input: NewRbacRule) =>
      request<RbacRule>("/api/admin/rbac/rules", { method: "POST", body: JSON.stringify(input) }),
    updateRule: (id: string, input: RuleUpdate) =>
      request<void>(`/api/admin/rbac/rules/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
    deleteRule: (id: string) => request<void>(`/api/admin/rbac/rules/${id}`, { method: "DELETE" }),

    // ── audit log ─────────────────────────────────────────────────────────────
    listAuditLog: (params?: Partial<RbacAuditQuery>) => {
      const qs = new URLSearchParams();
      if (params?.page) qs.set("page", String(params.page));
      if (params?.pageSize) qs.set("pageSize", String(params.pageSize));
      if (params?.targetType) qs.set("targetType", params.targetType);
      for (const [key, value] of Object.entries(params ?? {}))
        if (value !== undefined && value !== "") qs.set(key, String(value));
      const query = qs.toString();
      return request<RbacAuditPage>(`/api/admin/rbac/audit-log${query ? `?${query}` : ""}`);
    },

    // ── draft ──────────────────────────────────────────────────────────────────
    getDraft: () => request<RbacDraft | null>("/api/admin/rbac/draft"),
    saveDraft: (draft: unknown, baseVersion: number, roleId?: string) =>
      request<void>("/api/admin/rbac/draft", {
        method: "PUT",
        body: JSON.stringify({ draft, baseVersion, roleId }),
      }),
    clearDraft: (roleId?: string) =>
      request<void>(`/api/admin/rbac/draft${roleId ? "?roleId=" + encodeURIComponent(roleId) : ""}`, {
        method: "DELETE",
      }),
    submitDraft: (reason: string, options?: { roleId?: string; expectedDraftUpdatedAt?: string }) =>
      request<RbacChangeRequestDetail>("/api/admin/rbac/draft/submit", {
        method: "POST",
        body: JSON.stringify({ reason, ...options }),
      }),

    // ── change requests ────────────────────────────────────────────────────────
    listChangeRequests: (params?: Partial<RbacChangeRequestQuery>) => {
      const qs = new URLSearchParams();
      if (params?.page) qs.set("page", String(params.page));
      if (params?.pageSize) qs.set("pageSize", String(params.pageSize));
      if (params?.status) qs.set("status", params.status);
      if (params?.search) qs.set("search", params.search);
      if (params?.authorId) qs.set("authorId", params.authorId);
      if (params?.excludeAuthorId) qs.set("excludeAuthorId", params.excludeAuthorId);
      const query = qs.toString();
      return request<RbacChangeRequestPage>(`/api/admin/rbac/change-requests${query ? `?${query}` : ""}`);
    },
    getChangeRequest: (id: number) => request<RbacChangeRequestDetail>(`/api/admin/rbac/change-requests/${id}`),
    approveChangeRequest: (id: number, review: RbacApprove) =>
      request<void>(`/api/admin/rbac/change-requests/${id}/approve`, { method: "POST", body: JSON.stringify(review) }),
    rejectChangeRequest: (id: number, reason: string) =>
      request<void>(`/api/admin/rbac/change-requests/${id}/reject`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      }),
    withdrawChangeRequest: (id: number) =>
      request<void>(`/api/admin/rbac/change-requests/${id}/withdraw`, { method: "POST" }),

    // ── overview read APIs ─────────────────────────────────────────────────────
    getSummary: () => request<RbacSummary>("/api/admin/rbac/summary"),
    getUserAccess: (userId: string) => request<RbacUserAccess>(`/api/admin/rbac/users/${userId}/access`),
    getMatrix: () => request<RbacMatrix>("/api/admin/rbac/matrix"),
    checkPermission: (userId: string, permissionId: string) =>
      request<RbacCheckResult>(
        `/api/admin/rbac/check?userId=${encodeURIComponent(userId)}&permissionId=${encodeURIComponent(permissionId)}`,
      ),
    getOrgsTree: (parentId?: string | null) => {
      const qs = parentId ? `?parentId=${encodeURIComponent(parentId)}` : "";
      return request<RbacOrgTreeNode[]>(`/api/admin/rbac/orgs/tree${qs}`);
    },
    previewChangeRequest: (id: number) =>
      request<RbacChangeSetPreview>(`/api/admin/rbac/change-requests/${id}/preview`),
  };
}
