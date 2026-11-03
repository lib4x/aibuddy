import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { NewOrg, NewRbacRule, NewRole, OrgUpdate, RbacApprove, RoleUpdate, RuleUpdate } from "@aibuddy/common";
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

// ── orgs ─────────────────────────────────────────────────────────────────────

const ORGS_KEY = ["rbac", "orgs"];

export function useOrgs(enabled = true) {
  const rbac = useRbacClient();
  return useQuery({ enabled, queryKey: ORGS_KEY, queryFn: () => rbac.listOrgs() });
}

export function useCreateOrg() {
  const rbac = useRbacClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: NewOrg) => rbac.createOrg(input),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ORGS_KEY });
    },
  });
}

export function useUpdateOrg() {
  const rbac = useRbacClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: OrgUpdate }) => rbac.updateOrg(id, data),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ORGS_KEY });
    },
  });
}

export function useDeleteOrg() {
  const rbac = useRbacClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => rbac.deleteOrg(id),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ORGS_KEY });
      await qc.invalidateQueries({ queryKey: ["rbac", "rules"] });
    },
  });
}

export function useOrgMembers(orgId: string | null) {
  const rbac = useRbacClient();
  return useQuery({
    enabled: Boolean(orgId),
    queryKey: ["rbac", "org-members", orgId],
    queryFn: () => rbac.listOrgMembers(orgId!),
  });
}

export function useAddOrgMember(orgId: string) {
  const rbac = useRbacClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => rbac.addOrgMember(orgId, userId),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["rbac", "org-members", orgId] });
    },
  });
}

export function useRemoveOrgMember(orgId: string) {
  const rbac = useRbacClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => rbac.removeOrgMember(orgId, userId),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["rbac", "org-members", orgId] });
    },
  });
}

// ── rules ─────────────────────────────────────────────────────────────────────

const RULES_KEY = ["rbac", "rules"];

export function useRules(enabled = true) {
  const rbac = useRbacClient();
  return useQuery({ enabled, queryKey: RULES_KEY, queryFn: () => rbac.listRules() });
}

export function useCreateRule() {
  const rbac = useRbacClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: NewRbacRule) => rbac.createRule(input),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: RULES_KEY });
    },
  });
}

export function useUpdateRule() {
  const rbac = useRbacClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: RuleUpdate }) => rbac.updateRule(id, data),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: RULES_KEY });
    },
  });
}

export function useDeleteRule() {
  const rbac = useRbacClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => rbac.deleteRule(id),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: RULES_KEY });
    },
  });
}

// ── audit log ─────────────────────────────────────────────────────────────────

export function useAuditLog(params?: { page?: number; pageSize?: number; targetType?: string }) {
  const rbac = useRbacClient();
  return useQuery({
    queryKey: ["rbac", "audit-log", params],
    queryFn: () => rbac.listAuditLog(params),
    placeholderData: (prev) => prev,
  });
}

// ── draft ──────────────────────────────────────────────────────────────────────

export function useDraft() {
  const rbac = useRbacClient();
  return useQuery({ queryKey: ["rbac", "draft"], queryFn: () => rbac.getDraft() });
}

export function useSaveDraft() {
  const rbac = useRbacClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ draft, baseVersion, roleId }: { draft: unknown; baseVersion: number; roleId?: string }) =>
      rbac.saveDraft(draft, baseVersion, roleId),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["rbac", "draft"] });
    },
  });
}

export function useClearDraft() {
  const rbac = useRbacClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => rbac.clearDraft(),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["rbac", "draft"] });
    },
  });
}

export function useSubmitDraft() {
  const rbac = useRbacClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ reason }: { reason: string }) => rbac.submitDraft(reason),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["rbac", "draft"] });
      await qc.invalidateQueries({ queryKey: ["rbac", "change-requests"] });
    },
  });
}

// ── change requests ────────────────────────────────────────────────────────────

export function useChangeRequests(params?: { page?: number; pageSize?: number; status?: string }) {
  const rbac = useRbacClient();
  return useQuery({
    queryKey: ["rbac", "change-requests", params],
    queryFn: () => rbac.listChangeRequests(params),
    placeholderData: (prev) => prev,
  });
}

export function useChangeRequest(id: number) {
  const rbac = useRbacClient();
  return useQuery({
    queryKey: ["rbac", "change-requests", id],
    queryFn: () => rbac.getChangeRequest(id),
  });
}

export function useApproveChangeRequest() {
  const rbac = useRbacClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...review }: RbacApprove & { id: number }) => rbac.approveChangeRequest(id, review),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["rbac", "change-requests"] });
      await qc.invalidateQueries({ queryKey: ["rbac"] });
    },
  });
}

export function useRejectChangeRequest() {
  const rbac = useRbacClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: number; reason: string }) => rbac.rejectChangeRequest(id, reason),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["rbac", "change-requests"] });
    },
  });
}

export function useWithdrawChangeRequest() {
  const rbac = useRbacClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => rbac.withdrawChangeRequest(id),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["rbac", "change-requests"] });
    },
  });
}

// ── overview read hooks ───────────────────────────────────────────────────────

export function useRbacSummary() {
  const rbac = useRbacClient();
  return useQuery({ queryKey: ["rbac", "summary"], queryFn: () => rbac.getSummary() });
}

export function useUserAccess(userId: string | null) {
  const rbac = useRbacClient();
  return useQuery({
    enabled: Boolean(userId),
    queryKey: ["rbac", "user-access", userId],
    queryFn: () => rbac.getUserAccess(userId!),
  });
}

export function useRbacMatrix() {
  const rbac = useRbacClient();
  return useQuery({ queryKey: ["rbac", "matrix"], queryFn: () => rbac.getMatrix() });
}

export function useRbacOrgsTree(parentId?: string | null) {
  const rbac = useRbacClient();
  return useQuery({
    queryKey: ["rbac", "orgs-tree", parentId ?? null],
    queryFn: () => rbac.getOrgsTree(parentId),
  });
}

export function useCheckPermission(userId: string | null, permissionId: string | null) {
  const rbac = useRbacClient();
  return useQuery({
    enabled: Boolean(userId) && Boolean(permissionId),
    queryKey: ["rbac", "check", userId, permissionId],
    queryFn: () => rbac.checkPermission(userId!, permissionId!),
  });
}
