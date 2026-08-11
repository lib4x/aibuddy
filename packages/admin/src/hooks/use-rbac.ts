import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type {
  NewPermission,
  NewPermissionGroup,
  NewRole,
  PermissionGroupUpdate,
  PermissionUpdate,
  RoleUpdate,
} from "@aibuddy/common";

import { useRbacClient } from "@aibuddy/web-admin/context/admin-clients";

const CATALOG_KEY = ["rbac", "catalog"];
const ROLES_KEY = ["rbac", "roles"];

/** The permission catalog: groups (routes) with their permissions (functions). */
export function useRbacCatalog() {
  const rbac = useRbacClient();
  return useQuery({ queryKey: CATALOG_KEY, queryFn: () => rbac.listPermissionGroups() });
}

/** All roles with their granted permission keys + user counts. */
export function useRoles() {
  const rbac = useRbacClient();
  return useQuery({ queryKey: ROLES_KEY, queryFn: () => rbac.listRoles() });
}

// ── permission-group mutations ────────────────────────────────────────────
export function useCreatePermissionGroup() {
  const rbac = useRbacClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: NewPermissionGroup) => rbac.createPermissionGroup(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: CATALOG_KEY }),
  });
}
export function useUpdatePermissionGroup() {
  const rbac = useRbacClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: PermissionGroupUpdate }) => rbac.updatePermissionGroup(id, data),
    onSuccess: () => qc.invalidateQueries({ queryKey: CATALOG_KEY }),
  });
}
export function useDeletePermissionGroup() {
  const rbac = useRbacClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => rbac.deletePermissionGroup(id),
    // Deleting a group also strips its keys from roles.
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: CATALOG_KEY });
      qc.invalidateQueries({ queryKey: ROLES_KEY });
    },
  });
}

// ── permission mutations ──────────────────────────────────────────────────
export function useCreatePermission() {
  const rbac = useRbacClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: NewPermission) => rbac.createPermission(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: CATALOG_KEY }),
  });
}
export function useUpdatePermission() {
  const rbac = useRbacClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: PermissionUpdate }) => rbac.updatePermission(id, data),
    onSuccess: () => qc.invalidateQueries({ queryKey: CATALOG_KEY }),
  });
}
export function useDeletePermission() {
  const rbac = useRbacClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => rbac.deletePermission(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: CATALOG_KEY });
      qc.invalidateQueries({ queryKey: ROLES_KEY });
    },
  });
}

// ── role mutations ────────────────────────────────────────────────────────
export function useCreateRole() {
  const rbac = useRbacClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: NewRole) => rbac.createRole(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ROLES_KEY }),
  });
}
export function useUpdateRole() {
  const rbac = useRbacClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: RoleUpdate }) => rbac.updateRole(id, data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ROLES_KEY }),
  });
}
export function useDeleteRole() {
  const rbac = useRbacClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => rbac.deleteRole(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ROLES_KEY }),
  });
}
