import type {
  NewPermission,
  NewPermissionGroup,
  NewRole,
  Permission,
  PermissionGroup,
  PermissionGroupWithPermissions,
  PermissionGroupUpdate,
  PermissionUpdate,
  Role,
  RoleUpdate,
} from "@aibuddy/common";

import type { RequestFn } from "@aibuddy/app/api/request";

/** HTTP implementation of RbacClient. Endpoints land in the backend phase. */
export function createRbacModule(request: RequestFn) {
  return {
    listPermissionGroups: () =>
      request<PermissionGroupWithPermissions[]>("/api/admin/rbac/permission-groups"),
    createPermissionGroup: (input: NewPermissionGroup) =>
      request<PermissionGroup>("/api/admin/rbac/permission-groups", { method: "POST", body: JSON.stringify(input) }),
    updatePermissionGroup: (id: string, input: PermissionGroupUpdate) =>
      request<void>(`/api/admin/rbac/permission-groups/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
    deletePermissionGroup: (id: string) =>
      request<void>(`/api/admin/rbac/permission-groups/${id}`, { method: "DELETE" }),

    createPermission: (input: NewPermission) =>
      request<Permission>("/api/admin/rbac/permissions", { method: "POST", body: JSON.stringify(input) }),
    updatePermission: (id: string, input: PermissionUpdate) =>
      request<void>(`/api/admin/rbac/permissions/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
    deletePermission: (id: string) =>
      request<void>(`/api/admin/rbac/permissions/${id}`, { method: "DELETE" }),

    listRoles: () => request<Role[]>("/api/admin/rbac/roles"),
    createRole: (input: NewRole) =>
      request<Role>("/api/admin/rbac/roles", { method: "POST", body: JSON.stringify(input) }),
    updateRole: (id: string, input: RoleUpdate) =>
      request<void>(`/api/admin/rbac/roles/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
    deleteRole: (id: string) => request<void>(`/api/admin/rbac/roles/${id}`, { method: "DELETE" }),
  };
}
