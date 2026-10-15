import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { NewRole, RoleUpdate } from "@aibuddy/common";
import { useRbacClient } from "@aibuddy/web-admin/context/admin-clients";

const CATALOG_KEY = ["rbac", "catalog"];
const ROLES_KEY = ["rbac", "roles"];

export function useAssignableRoles(enabled: boolean) {
  const rbac = useRbacClient();
  return useQuery({ enabled, queryKey: ["rbac", "assignable-roles"], queryFn: () => rbac.listAssignableRoles() });
}

/** The permission catalog: groups with their permissions. Drives the Permissions tab. */
export function useRbacCatalog() {
  const rbac = useRbacClient();
  return useQuery({ queryKey: CATALOG_KEY, queryFn: () => rbac.listPermissionGroups() });
}

/** All roles with their granted permission ids + user counts. */
export function useRoles(enabled = true) {
  const rbac = useRbacClient();
  return useQuery({ enabled, queryKey: ROLES_KEY, queryFn: () => rbac.listRoles() });
}

/** Active role grants for a single user. */
export function useUserRoles(userId: string) {
  const rbac = useRbacClient();
  return useQuery({
    queryKey: ["rbac", "user-roles", userId],
    queryFn: () => rbac.listUserRoles(userId),
  });
}

// ── role mutations ────────────────────────────────────────────────────────────

export function useCreateRole() {
  const rbac = useRbacClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: NewRole) => rbac.createRole(input),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["rbac"] });
      await qc.invalidateQueries({ queryKey: ["auth", "session"] });
    },
  });
}
export function useUpdateRole() {
  const rbac = useRbacClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: RoleUpdate }) => rbac.updateRole(id, data),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["rbac"] });
      await qc.invalidateQueries({ queryKey: ["auth", "session"] });
    },
  });
}
export function useDeleteRole() {
  const rbac = useRbacClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => rbac.deleteRole(id),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["rbac"] });
      await qc.invalidateQueries({ queryKey: ["auth", "session"] });
    },
  });
}

// ── user-role grant mutations ─────────────────────────────────────────────────

export function useGrantRole(userId: string) {
  const rbac = useRbacClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (params: { roleId: string; expiresAt?: string; reason?: string }) =>
      rbac.grantRole(userId, params.roleId, { expiresAt: params.expiresAt, reason: params.reason }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["rbac", "user-roles", userId] });
      await qc.invalidateQueries({ queryKey: ROLES_KEY });
    },
  });
}

export function useRevokeRole(userId: string) {
  const rbac = useRbacClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (roleId: string) => rbac.revokeRole(userId, roleId),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["rbac", "user-roles", userId] });
      await qc.invalidateQueries({ queryKey: ROLES_KEY });
    },
  });
}
