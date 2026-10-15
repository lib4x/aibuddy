import type {
  NewRole,
  PermissionGroupWithPermissions,
  RbacUserRoleView,
  Role,
  RoleUpdate,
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
  };
}
