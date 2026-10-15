import type {
  NewOrg,
  NewRbacRule,
  NewRole,
  OrgUpdate,
  PermissionGroupWithPermissions,
  RbacAuditPage,
  RbacOrg,
  RbacRule,
  RbacRuleView,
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
  };
}
