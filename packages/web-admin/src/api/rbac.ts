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
import type { RequestFn } from "@aibuddy/app/api/request";

export function createRbacModule(request: RequestFn) {
  return {
    // ── catalog ─────────────────────────────────────────────────────────────
    listPermissionGroups: () =>
      request<PermissionGroupWithPermissions[]>("/api/admin/rbac/permission-groups"),

    // ── roles ────────────────────────────────────────────────────────────────
    listRoles: () => request<Role[]>("/api/admin/rbac/roles"),
    listAssignableRoles: () =>
      request<Pick<Role, "id" | "name">[]>("/api/admin/rbac/assignable-roles"),
    createRole: (input: NewRole) =>
      request<Role>("/api/admin/rbac/roles", { method: "POST", body: JSON.stringify(input) }),
    updateRole: (id: string, input: RoleUpdate) =>
      request<void>(`/api/admin/rbac/roles/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
    deleteRole: (id: string) =>
      request<void>(`/api/admin/rbac/roles/${id}`, { method: "DELETE" }),

    // ── user role grants ─────────────────────────────────────────────────────
    listUserRoles: (userId: string) =>
      request<RbacUserRoleView[]>(`/api/admin/rbac/users/${userId}/roles`),
    grantRole: (userId: string, roleId: string, opts?: { expiresAt?: string; reason?: string }) =>
      request<void>(`/api/admin/rbac/users/${userId}/roles`, {
        method: "POST",
        body: JSON.stringify({ roleId, ...opts }),
      }),
    revokeRole: (userId: string, roleId: string) =>
      request<void>(`/api/admin/rbac/users/${userId}/roles/${roleId}`, { method: "DELETE" }),

    // ── org tree ─────────────────────────────────────────────────────────────
    listOrgs: () => request<RbacOrg[]>("/api/admin/rbac/orgs"),
    createOrg: (input: NewOrg) =>
      request<RbacOrg>("/api/admin/rbac/orgs", { method: "POST", body: JSON.stringify(input) }),
    updateOrg: (id: string, input: OrgUpdate) =>
      request<void>(`/api/admin/rbac/orgs/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
    deleteOrg: (id: string) =>
      request<void>(`/api/admin/rbac/orgs/${id}`, { method: "DELETE" }),

    // ── rules ─────────────────────────────────────────────────────────────────
    listRules: () => request<RbacRuleView[]>("/api/admin/rbac/rules"),
    createRule: (input: NewRbacRule) =>
      request<RbacRule>("/api/admin/rbac/rules", { method: "POST", body: JSON.stringify(input) }),
    updateRule: (id: string, input: RuleUpdate) =>
      request<void>(`/api/admin/rbac/rules/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
    deleteRule: (id: string) =>
      request<void>(`/api/admin/rbac/rules/${id}`, { method: "DELETE" }),

    // ── audit log ─────────────────────────────────────────────────────────────
    listAuditLog: (params?: { page?: number; pageSize?: number; targetType?: string }) => {
      const qs = new URLSearchParams();
      if (params?.page) qs.set("page", String(params.page));
      if (params?.pageSize) qs.set("pageSize", String(params.pageSize));
      if (params?.targetType) qs.set("targetType", params.targetType);
      const query = qs.toString();
      return request<RbacAuditPage>(`/api/admin/rbac/audit-log${query ? `?${query}` : ""}`);
    },

    // ── draft ──────────────────────────────────────────────────────────────────
    getDraft: () => request<RbacDraft | null>("/api/admin/rbac/draft"),
    saveDraft: (draft: unknown, baseVersion: number) =>
      request<void>("/api/admin/rbac/draft", {
        method: "PUT",
        body: JSON.stringify({ draft, baseVersion }),
      }),
    clearDraft: () => request<void>("/api/admin/rbac/draft", { method: "DELETE" }),
    submitDraft: (reason: string, notifyUsers?: boolean) =>
      request<RbacChangeRequestDetail>("/api/admin/rbac/draft/submit", {
        method: "POST",
        body: JSON.stringify({ reason, notifyUsers }),
      }),

    // ── change requests ────────────────────────────────────────────────────────
    listChangeRequests: (params?: { page?: number; pageSize?: number; status?: string }) => {
      const qs = new URLSearchParams();
      if (params?.page) qs.set("page", String(params.page));
      if (params?.pageSize) qs.set("pageSize", String(params.pageSize));
      if (params?.status) qs.set("status", params.status);
      const query = qs.toString();
      return request<RbacChangeRequestPage>(`/api/admin/rbac/change-requests${query ? `?${query}` : ""}`);
    },
    getChangeRequest: (id: number) =>
      request<RbacChangeRequestDetail>(`/api/admin/rbac/change-requests/${id}`),
    approveChangeRequest: (id: number) =>
      request<void>(`/api/admin/rbac/change-requests/${id}/approve`, { method: "POST" }),
    rejectChangeRequest: (id: number) =>
      request<void>(`/api/admin/rbac/change-requests/${id}/reject`, { method: "POST" }),
    withdrawChangeRequest: (id: number) =>
      request<void>(`/api/admin/rbac/change-requests/${id}/withdraw`, { method: "POST" }),

    // ── overview read APIs ─────────────────────────────────────────────────────
    getSummary: () => request<RbacSummary>("/api/admin/rbac/summary"),
    getUserAccess: (userId: string) =>
      request<RbacUserAccess>(`/api/admin/rbac/users/${userId}/access`),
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
