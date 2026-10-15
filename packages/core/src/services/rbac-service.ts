// RBAC service — TypeScript port of docs/rbac/reference/rbac-core.mjs.
// Core principle: org tree = "where is someone"; permissions flow only through
// user_roles (source = manual | rule). Auth check never reads the org tree.

import {
  ADMIN_PERMISSION_CATALOG,
  expandAdminPermissions,
  type NewOrg,
  type NewPermission,
  type NewPermissionGroup,
  type NewRbacRule,
  type NewRole,
  type OrgUpdate,
  type PermissionGroup,
  type PermissionGroupUpdate,
  type PermissionGroupWithPermissions,
  type PermissionUpdate,
  type RbacAuditPage,
  type RbacAuditQuery,
  type RbacChangeItemType,
  type RbacChangeRequestDetail,
  type RbacChangeRequestPage,
  type RbacChangeRequestQuery,
  type RbacChangeRequestStatus,
  type RbacChangeRequestSummary,
  type RbacChangeSet,
  type RbacChangeSetPreview,
  type RbacCheckResult,
  type RbacDraft,
  type RbacMatrix,
  type RbacOrg,
  type RbacOrgTreeNode,
  type RbacRole,
  type RbacRule,
  type RbacRuleView,
  type RbacSubmitDraft,
  type RbacSummary,
  type RbacUserAccess,
  type RbacUserRoleSource,
  type RbacReviewStatus,
  type RoleUpdate,
  type RuleUpdate,
} from "@aibuddy/common";
import type { Permission } from "@aibuddy/common";
import { AppError } from "@aibuddy/errors";
import { getLogger } from "@aibuddy/logger";

import type { RbacRepository, RbacRoleRow, RbacRuleRow, RbacUserRoleRow } from "../repositories/rbac-repository";

const log = getLogger("rbac-service");

// ── View type used by the admin UI ──────────────────────────────────────────

/** RbacRole enriched with permission grants and member count for admin views. */
export interface RbacRoleView extends RbacRole {
  permissionIds: string[];
  userCount: number;
}

// ── Public service interface ────────────────────────────────────────────────

export interface RbacService {
  // ── Static permission catalog (application-owned; mutations throw 403) ──
  listPermissionGroups(): Promise<PermissionGroupWithPermissions[]>;
  createPermissionGroup(input: NewPermissionGroup): Promise<PermissionGroup>;
  updatePermissionGroup(id: string, input: PermissionGroupUpdate): Promise<void>;
  deletePermissionGroup(id: string): Promise<void>;
  createPermission(input: NewPermission): Promise<Permission>;
  updatePermission(key: string, input: PermissionUpdate): Promise<void>;
  deletePermission(key: string): Promise<void>;

  // ── Role management ──
  listRoles(): Promise<RbacRoleView[]>;
  listAssignableRoles(isAdmin: boolean): Promise<Pick<RbacRole, "id" | "name">[]>;
  createRole(input: NewRole, actorId: string): Promise<RbacRoleView>;
  updateRole(id: string, input: RoleUpdate, actorId: string): Promise<void>;
  deleteRole(id: string, actorId: string): Promise<void>;

  // ── Auth enforcement (called on every request) ──
  /** Returns effective permission IDs for the user (["*:*"] for admins). */
  getUserPermissions(userId: string): Promise<string[]>;
  /** Returns the role IDs (code strings) the user currently holds. */
  getUserRoleIds(userId: string): Promise<string[]>;

  // ── Manual grant management (admin UI) ──
  /** Active role grants for a user (not expired). */
  listUserRoles(userId: string): Promise<RbacUserRoleRow[]>;
  /** Grant a role manually; idempotent. */
  grantRoleManual(
    userId: string,
    roleId: string,
    opts: { grantedBy: string; expiresAt?: Date | null; reason?: string | null },
  ): Promise<void>;
  /** Revoke a manual role grant. */
  revokeRoleManual(userId: string, roleId: string, actor: string): Promise<void>;

  // ── Org management ──
  listOrgs(): Promise<RbacOrg[]>;
  createOrg(input: NewOrg, actorId: string): Promise<RbacOrg>;
  updateOrg(id: string, input: OrgUpdate, actorId: string): Promise<void>;
  deleteOrg(id: string, actorId: string): Promise<void>;

  // ── Rule management (admin CRUD — distinct from the rule engine ops below) ──
  listRulesAdmin(): Promise<RbacRuleView[]>;
  createRuleAdmin(input: NewRbacRule, actorId: string): Promise<RbacRule>;
  updateRuleAdmin(id: string, input: RuleUpdate, actorId: string): Promise<void>;
  deleteRuleAdmin(id: string, actorId: string): Promise<void>;

  // ── Rule engine ──
  /** Apply or re-enable a rule, granting the role to all matching users. */
  applyRule(rule: RbacRule, actor?: string): Promise<number>;
  /** Disable a rule and revoke all grants it produced. */
  disableRule(ruleId: string, actor?: string): Promise<number>;
  /** Update a rule: revoke old grants, re-apply with new definition. */
  updateRule(rule: RbacRule, actor?: string): Promise<number>;
  /** Called when a new user joins — runs all matching rules. */
  onUserJoin(userId: string, actor?: string): Promise<void>;
  /** Called when user moves org — drops stale rule grants, re-applies, marks manual grants for review. */
  onUserMove(userId: string, newOrgId: string, actor?: string): Promise<void>;
  /** Called when a user is disabled — revokes all role grants. Returns revoked count. */
  onUserDisable(userId: string, actor?: string): Promise<number>;
  /** Periodic cleanup: removes expired manual grants. */
  expireManual(actor?: string): Promise<number>;

  // ── Audit log ──
  /** Paginated audit trail of RBAC mutations. */
  queryAuditLog(params: RbacAuditQuery): Promise<RbacAuditPage>;

  // ── Draft management ──
  getDraft(userId: string): Promise<RbacDraft | null>;
  saveDraft(userId: string, draft: RbacChangeSet, baseVersion: number): Promise<void>;
  clearDraft(userId: string): Promise<void>;
  /** Convert the user's draft into a change request. Clears the draft on success. */
  submitDraft(userId: string, opts: RbacSubmitDraft): Promise<RbacChangeRequestDetail>;

  // ── Change request lifecycle ──
  listChangeRequests(params: RbacChangeRequestQuery): Promise<RbacChangeRequestPage>;
  getChangeRequestDetail(id: number): Promise<RbacChangeRequestDetail>;
  /** Apply all items and mark as applied. Only valid when status is submitted or pending. */
  approveChangeRequest(id: number, actorId: string): Promise<void>;
  /** Mark as rejected. Only valid when status is submitted or pending. */
  rejectChangeRequest(id: number, actorId: string): Promise<void>;
  /** Withdraw. Only the author or an admin can do this. */
  withdrawChangeRequest(id: number, actorId: string): Promise<void>;

  // ── Overview endpoints (Phase B) ──
  /** KPI cards for the authorization overview page. */
  getSummary(): Promise<RbacSummary>;
  /** Full access picture for one user: role grants + effective permissions. */
  getUserAccess(userId: string): Promise<RbacUserAccess>;
  /** Full role × permission matrix for the matrix view. */
  getMatrix(): Promise<RbacMatrix>;
  /** Check whether a user holds a permission and explain how. */
  checkPermission(userId: string, permissionId: string): Promise<RbacCheckResult>;
  /** Lazy-loaded org tree nodes for the given parentId (top-level when absent). */
  getOrgsTree(parentId?: string | null): Promise<RbacOrgTreeNode[]>;
  /** Impact preview for a pending change request. */
  previewChangeRequest(id: number): Promise<RbacChangeSetPreview>;
}

// ── Helpers ─────────────────────────────────────────────────────────────────

const allCatalogKeys = ADMIN_PERMISSION_CATALOG.flatMap((g) => g.permissions.map((p) => p.key));

function toRbacRole(row: RbacRoleRow): RbacRole {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    status: row.status as RbacRole["status"],
    isSystem: row.isSystem,
  };
}

function toRbacRuleRow(rule: RbacRule): RbacRuleRow {
  return {
    id: rule.id,
    name: rule.name,
    orgId: rule.orgId,
    includeChildren: rule.includeChildren,
    roleId: rule.roleId,
    enabled: rule.enabled,
    excludedUserIds: rule.excludedUserIds ?? [],
  };
}

function ruleMatchesUser(
  rule: RbacRuleRow,
  user: { id: string; orgId: string | null; status: string },
  orgChain: (orgId: string) => string[],
): boolean {
  if (!rule.enabled || user.status !== "active") return false;
  if (!user.orgId) return false;
  if ((rule.excludedUserIds ?? []).includes(user.id)) return false;
  return rule.includeChildren
    ? orgChain(user.orgId).includes(rule.orgId)
    : user.orgId === rule.orgId;
}

// ── Factory ─────────────────────────────────────────────────────────────────

export function createRbacService(repo: RbacRepository): RbacService {
  // Materialise ancestor chain for an org (depth-first, root→leaf order).
  // This is a local in-memory helper because orgs are small and rarely change.
  // Phase 2 can move this to the DB via ltree if needed.
  async function orgAncestors(orgId: string): Promise<string[]> {
    // For Phase 1, org tree is queried from rbac_rule's orgId. Since we don't
    // store the org tree locally, we parse the path stored on the org row.
    // Without a full org query here, fall back to a flat match.
    return [orgId];
  }

  async function orgChainFor(orgId: string): Promise<string[]> {
    return orgAncestors(orgId);
  }

  function audit(entry: Parameters<typeof repo.writeAuditLog>[0]): void {
    void repo.writeAuditLog(entry).catch((err) => log.error("rbac.audit.write.failed", { err }));
  }

  // ── Catalog mutations (all forbidden — catalog is code-owned) ──────────────
  const catalogForbidden = AppError.forbidden("The permission catalog is maintained by the application");
  const catalogForbiddenFn = () => Promise.reject(catalogForbidden);

  return {
    // ── Static catalog ───────────────────────────────────────────────────────
    async listPermissionGroups(): Promise<PermissionGroupWithPermissions[]> {
      return structuredClone(ADMIN_PERMISSION_CATALOG);
    },
    createPermissionGroup: catalogForbiddenFn,
    updatePermissionGroup: catalogForbiddenFn,
    deletePermissionGroup: catalogForbiddenFn,
    createPermission: catalogForbiddenFn,
    updatePermission: catalogForbiddenFn,
    deletePermission: catalogForbiddenFn,

    // ── Roles ────────────────────────────────────────────────────────────────
    async listRoles(): Promise<RbacRoleView[]> {
      const [rows, grants, counts] = await Promise.all([
        repo.listRoles(),
        repo.listRolePermissions(),
        repo.roleUserCounts(),
      ]);
      const permsByRole = new Map<string, string[]>();
      for (const g of grants) {
        const list = permsByRole.get(g.roleId) ?? [];
        list.push(g.permissionId);
        permsByRole.set(g.roleId, list);
      }
      return rows.map((r) => ({
        ...toRbacRole(r),
        permissionIds: r.id === "admin" ? [...allCatalogKeys] : (permsByRole.get(r.id) ?? []),
        userCount: counts[r.id] ?? 0,
      }));
    },

    async listAssignableRoles(isAdmin: boolean): Promise<Pick<RbacRole, "id" | "name">[]> {
      const rows = await repo.listRoles();
      return rows
        .filter((r) => r.status === "active" && (isAdmin || r.id !== "admin"))
        .map((r) => ({ id: r.id, name: r.name }));
    },

    async createRole(input: NewRole, actorId: string): Promise<RbacRoleView> {
      if (["admin", "user"].includes(input.name)) throw AppError.forbidden("Reserved role name");
      const existing = await repo.findRoleById(input.name);
      if (existing) throw AppError.conflict("Role code already exists");
      // Validate permission keys (must be in the catalog)
      const permIds = input.permissionKeys ?? [];
      if (permIds.some((k) => !allCatalogKeys.includes(k))) throw AppError.validation("Unknown permission key");
      const expanded = expandAdminPermissions(permIds);
      const missing = expanded.filter((k) => !permIds.includes(k));
      if (missing.length) throw AppError.validation(`Missing permission dependencies: ${missing.join(", ")}`);
      const row = await repo.createRole({
        id: input.name, // code key (e.g. "billing-admin")
        name: input.displayName ?? input.name,
        description: input.description ?? "",
      });
      if (expanded.length) await repo.setRolePermissions(row.id, expanded);
      log.info("rbac.role.created", { actorId, roleId: row.id, permissionCount: expanded.length });
      audit({ actorId, action: "role.created", targetType: "role", targetId: row.id, after: { id: row.id, name: row.name } });
      return { ...toRbacRole(row), permissionIds: expanded, userCount: 0 };
    },

    async updateRole(id: string, input: RoleUpdate, actorId: string): Promise<void> {
      const row = await repo.findRoleById(id);
      if (!row) throw AppError.notFound(`Role "${id}" not found`);
      if (row.isSystem) throw AppError.forbidden("System roles are protected");
      // OCC via updatedAt — expectedVersion is ISO string of updatedAt
      if (input.expectedVersion && row.updatedAt.toISOString() !== input.expectedVersion) {
        throw AppError.conflict("This role changed. Reload before saving again.");
      }
      const patch: { name?: string; description?: string } = {};
      if (input.displayName !== undefined) patch.name = input.displayName;
      if (input.description !== undefined) patch.description = input.description ?? "";
      if (Object.keys(patch).length) await repo.updateRole(id, patch);
      if (input.permissionKeys !== undefined) {
        if (input.permissionKeys.some((k) => !allCatalogKeys.includes(k)))
          throw AppError.validation("Unknown permission key");
        const expanded = expandAdminPermissions(input.permissionKeys);
        const missing = expanded.filter((k) => !(input.permissionKeys ?? []).includes(k));
        if (missing.length) throw AppError.validation(`Missing permission dependencies: ${missing.join(", ")}`);
        await repo.setRolePermissions(id, expanded);
      }
      log.info("rbac.role.updated", { actorId, roleId: id });
    },

    async deleteRole(id: string, actorId: string): Promise<void> {
      const row = await repo.findRoleById(id);
      if (!row) throw AppError.notFound(`Role "${id}" not found`);
      if (row.isSystem) throw AppError.forbidden("System roles cannot be deleted");
      const counts = await repo.roleUserCounts();
      if ((counts[id] ?? 0) > 0) throw AppError.conflict("Remove role members before deleting this role");
      const deleted = await repo.deleteRole(id);
      if (!deleted) throw AppError.conflict("Role is in use or no longer exists");
      log.info("rbac.role.deleted", { actorId, roleId: id });
      audit({ actorId, action: "role.deleted", targetType: "role", targetId: id, before: { id: row.id, name: row.name } });
    },

    // ── Manual grant management ──────────────────────────────────────────────
    async listUserRoles(userId: string): Promise<RbacUserRoleRow[]> {
      return repo.listUserRoles(userId);
    },

    async grantRoleManual(userId, roleId, opts): Promise<void> {
      const role = await repo.findRoleById(roleId);
      if (!role) throw AppError.notFound(`Role "${roleId}" not found`);
      await repo.grantRoleManual({ userId, roleId, grantedBy: opts.grantedBy, expiresAt: opts.expiresAt ?? null, reason: opts.reason ?? null });
      log.info("rbac.grant.manual", { userId, roleId, grantedBy: opts.grantedBy });
      audit({ actorId: opts.grantedBy ?? "unknown", action: "grant.created", targetType: "user_role", targetId: `${userId}:${roleId}`, after: { userId, roleId } });
    },

    async revokeRoleManual(userId, roleId, actor): Promise<void> {
      await repo.revokeRoleManual(userId, roleId);
      log.info("rbac.revoke.manual", { userId, roleId, actor });
      audit({ actorId: actor, action: "grant.revoked", targetType: "user_role", targetId: `${userId}:${roleId}`, before: { userId, roleId } });
    },

    // ── Auth enforcement ─────────────────────────────────────────────────────
    async getUserPermissions(userId: string): Promise<string[]> {
      return repo.getEffectivePermissions(userId);
    },

    async getUserRoleIds(userId: string): Promise<string[]> {
      return repo.getUserRoleIds(userId);
    },

    // ── Org management ──────────────────────────────────────────────────────
    async listOrgs(): Promise<RbacOrg[]> {
      const rows = await repo.listOrgs();
      return rows.map((r) => ({ id: r.id, name: r.name, parentId: r.parentId ?? null, path: r.path, sort: r.sort }));
    },

    async createOrg(input: NewOrg, actorId: string): Promise<RbacOrg> {
      const existing = await repo.findOrgById(input.id);
      if (existing) throw AppError.conflict(`Org id "${input.id}" already exists`);
      if (input.parentId) {
        const parent = await repo.findOrgById(input.parentId);
        if (!parent) throw AppError.notFound(`Parent org "${input.parentId}" not found`);
      }
      const row = await repo.createOrg({ id: input.id, name: input.name, parentId: input.parentId ?? null, sort: input.sort ?? 0 });
      log.info("rbac.org.created", { actorId, orgId: row.id });
      audit({ actorId, action: "org.created", targetType: "org", targetId: row.id, after: { id: row.id, name: row.name } });
      return { id: row.id, name: row.name, parentId: row.parentId ?? null, path: row.path, sort: row.sort };
    },

    async updateOrg(id: string, input: OrgUpdate, actorId: string): Promise<void> {
      const row = await repo.findOrgById(id);
      if (!row) throw AppError.notFound(`Org "${id}" not found`);
      if (input.parentId !== undefined && input.parentId !== null) {
        const parent = await repo.findOrgById(input.parentId);
        if (!parent) throw AppError.notFound(`Parent org "${input.parentId}" not found`);
        if (input.parentId === id) throw AppError.validation("An org cannot be its own parent");
      }
      const patch: { name?: string; parentId?: string | null; sort?: number } = {};
      if (input.name !== undefined) patch.name = input.name;
      if (input.parentId !== undefined) patch.parentId = input.parentId ?? null;
      if (input.sort !== undefined) patch.sort = input.sort;
      await repo.updateOrg(id, patch);
      log.info("rbac.org.updated", { actorId, orgId: id });
    },

    async deleteOrg(id: string, actorId: string): Promise<void> {
      const row = await repo.findOrgById(id);
      if (!row) throw AppError.notFound(`Org "${id}" not found`);
      const deleted = await repo.deleteOrg(id);
      if (!deleted) throw AppError.conflict("Cannot delete an org that has members or child orgs");
      log.info("rbac.org.deleted", { actorId, orgId: id });
      audit({ actorId, action: "org.deleted", targetType: "org", targetId: id, before: { id: row.id, name: row.name } });
    },

    // ── Rule management ──────────────────────────────────────────────────────
    async listRulesAdmin(): Promise<RbacRuleView[]> {
      const [rules, roles, orgs, grantRows] = await Promise.all([
        repo.listRules(),
        repo.listRoles(),
        repo.listOrgs(),
        repo.getAllUserRoles(),
      ]);
      const roleMap = new Map(roles.map((r) => [r.id, r.name]));
      const orgMap = new Map(orgs.map((o) => [o.id, o.name]));
      const grantCounts: Record<string, number> = {};
      for (const g of grantRows) {
        if (g.source === "rule" && g.ruleId) grantCounts[g.ruleId] = (grantCounts[g.ruleId] ?? 0) + 1;
      }
      return rules.map((r) => ({
        id: r.id, name: r.name, orgId: r.orgId, includeChildren: r.includeChildren,
        roleId: r.roleId, enabled: r.enabled, excludedUserIds: r.excludedUserIds,
        orgName: orgMap.get(r.orgId) ?? null,
        roleName: roleMap.get(r.roleId) ?? r.roleId,
        grantCount: grantCounts[r.id] ?? 0,
      }));
    },

    async createRuleAdmin(input: NewRbacRule, actorId: string): Promise<RbacRule> {
      const org = await repo.findOrgById(input.orgId);
      if (!org) throw AppError.notFound(`Org "${input.orgId}" not found`);
      const role = await repo.findRoleById(input.roleId);
      if (!role) throw AppError.notFound(`Role "${input.roleId}" not found`);
      const id = input.id ?? [input.orgId, input.roleId, Date.now()].join("-");
      const ruleRow: Parameters<typeof repo.upsertRule>[0] = {
        id,
        name: input.name,
        orgId: input.orgId,
        includeChildren: input.includeChildren ?? true,
        roleId: input.roleId,
        enabled: true,
        excludedUserIds: input.excludedUserIds ?? [],
      };
      await repo.upsertRule(ruleRow);
      log.info("rbac.rule.created", { actorId, ruleId: id });
      audit({ actorId, action: "rule.created", targetType: "rule", targetId: id, after: { id, orgId: input.orgId, roleId: input.roleId } });
      return ruleRow;
    },

    async updateRuleAdmin(id: string, input: RuleUpdate, actorId: string): Promise<void> {
      const existing = await repo.findRuleById(id);
      if (!existing) throw AppError.notFound(`Rule "${id}" not found`);
      if (input.orgId !== undefined) {
        const org = await repo.findOrgById(input.orgId);
        if (!org) throw AppError.notFound(`Org "${input.orgId}" not found`);
      }
      if (input.roleId !== undefined) {
        const role = await repo.findRoleById(input.roleId);
        if (!role) throw AppError.notFound(`Role "${input.roleId}" not found`);
      }
      const updated: Parameters<typeof repo.upsertRule>[0] = {
        ...existing,
        name: input.name ?? existing.name,
        orgId: input.orgId ?? existing.orgId,
        includeChildren: input.includeChildren ?? existing.includeChildren,
        roleId: input.roleId ?? existing.roleId,
        enabled: input.enabled ?? existing.enabled,
        excludedUserIds: input.excludedUserIds ?? existing.excludedUserIds,
      };
      await repo.upsertRule(updated);
      log.info("rbac.rule.updated", { actorId, ruleId: id });
    },

    async deleteRuleAdmin(id: string, actorId: string): Promise<void> {
      const existing = await repo.findRuleById(id);
      if (!existing) throw AppError.notFound(`Rule "${id}" not found`);
      // Revoke all grants produced by this rule before deleting it.
      await repo.revokeRolesByRule(id);
      await repo.deleteRule(id);
      log.info("rbac.rule.deleted", { actorId, ruleId: id });
      audit({ actorId, action: "rule.deleted", targetType: "rule", targetId: id, before: { id: existing.id, orgId: existing.orgId, roleId: existing.roleId } });
    },

    // ── Rule engine ─────────────────────────────────────────────────────────
    async applyRule(rule: RbacRule, actor = "system"): Promise<number> {
      const ruleRow = toRbacRuleRow(rule);
      await repo.upsertRule(ruleRow);
      if (!rule.enabled) return 0;
      const users = await repo.listUserSummaries();
      const chain = await orgChainFor(rule.orgId);
      let count = 0;
      for (const u of users) {
        if (!ruleMatchesUser(ruleRow, u, () => chain)) continue;
        try {
          await repo.grantRoleByRule(u.id, rule.roleId, rule.id);
          count++;
        } catch {
          // idempotent — already granted
        }
      }
      log.info("rbac.rule.applied", { actor, ruleId: rule.id, granted: count });
      return count;
    },

    async disableRule(ruleId: string, actor = "system"): Promise<number> {
      await repo.disableRule(ruleId);
      const count = await repo.revokeRolesByRule(ruleId);
      log.info("rbac.rule.disabled", { actor, ruleId, revoked: count });
      return count;
    },

    async updateRule(rule: RbacRule, actor = "system"): Promise<number> {
      const revoked = await repo.revokeRolesByRule(rule.id);
      const granted = await createRbacService(repo).applyRule({ ...rule, enabled: rule.enabled !== false }, actor);
      log.info("rbac.rule.updated", { actor, ruleId: rule.id, revoked, granted });
      return granted;
    },

    async onUserJoin(userId: string, actor = "hr-sync"): Promise<void> {
      const user = await repo.findUserSummary(userId);
      if (!user || !user.orgId) return;
      const rules = await repo.listRules();
      for (const rule of rules) {
        if (!ruleMatchesUser(rule, user, (orgId) => [orgId])) continue;
        try {
          await repo.grantRoleByRule(userId, rule.roleId, rule.id);
        } catch {
          // idempotent
        }
      }
      log.info("rbac.user.joined", { actor, userId });
    },

    async onUserMove(userId: string, newOrgId: string, actor = "hr-sync"): Promise<void> {
      const user = await repo.findUserSummary(userId);
      if (!user) return;
      // Revoke rule grants that no longer apply
      const rules = await repo.listRules();
      const userRoles = await repo.getAllUserRoles();
      const updatedUser = { ...user, orgId: newOrgId };
      for (const ur of userRoles.filter((r) => r.userId === userId && r.source === "rule")) {
        const rule = rules.find((r) => r.id === ur.ruleId);
        if (!rule || !ruleMatchesUser(rule, updatedUser, (orgId) => [orgId])) {
          await repo.revokeRolesByRule(ur.ruleId ?? "");
        }
      }
      // Mark manual grants for review
      await repo.markManualGrantsNeedsReview(userId);
      // Apply rules for new org
      for (const rule of rules) {
        if (!ruleMatchesUser(rule, updatedUser, (orgId) => [orgId])) continue;
        try {
          await repo.grantRoleByRule(userId, rule.roleId, rule.id);
        } catch {
          // idempotent
        }
      }
      log.info("rbac.user.moved", { actor, userId, newOrgId });
    },

    async onUserDisable(userId: string, actor = "hr-sync"): Promise<number> {
      const count = await repo.revokeAllUserRoles(userId);
      log.info("rbac.user.disabled", { actor, userId, revoked: count });
      return count;
    },

    async expireManual(actor = "scheduler"): Promise<number> {
      const count = await repo.expireManualGrants(new Date());
      if (count > 0) log.info("rbac.grants.expired", { actor, count });
      return count;
    },

    async queryAuditLog(params: RbacAuditQuery): Promise<RbacAuditPage> {
      const { items, total } = await repo.queryAuditLog(params);
      return {
        items: items.map((r) => ({
          id: r.id,
          actorId: r.actorId,
          actorName: r.actorName,
          action: r.action,
          targetType: r.targetType,
          targetId: r.targetId,
          before: r.before,
          after: r.after,
          at: r.at.toISOString(),
        })),
        total,
        page: params.page,
        pageSize: params.pageSize,
      };
    },

    // ── Draft ────────────────────────────────────────────────────────────────
    async getDraft(userId: string): Promise<RbacDraft | null> {
      const row = await repo.getDraft(userId);
      if (!row) return null;
      return { userId: row.userId, draft: row.draft as RbacChangeSet, baseVersion: row.baseVersion, updatedAt: row.updatedAt.toISOString() };
    },

    async saveDraft(userId: string, draft: RbacChangeSet, baseVersion: number): Promise<void> {
      await repo.upsertDraft(userId, draft, baseVersion);
    },

    async clearDraft(userId: string): Promise<void> {
      await repo.deleteDraft(userId);
    },

    async submitDraft(userId: string, opts: RbacSubmitDraft): Promise<RbacChangeRequestDetail> {
      const draftRow = await repo.getDraft(userId);
      if (!draftRow) throw AppError.notFound("No draft to submit");
      const changeSet = draftRow.draft as RbacChangeSet;
      const items = changeSetToItems(changeSet);
      if (!items.length) throw AppError.validation("Draft has no changes");
      const request = await repo.createChangeRequest({
        authorId: userId,
        baseVersion: draftRow.baseVersion,
        reason: opts.reason,
        notifyUsers: opts.notifyUsers ?? false,
      });
      await repo.createChangeItems(items.map((item) => ({ requestId: request.id, type: item.type, payload: item.payload })));
      await repo.deleteDraft(userId);
      audit({ actorId: userId, action: "change_request.submitted", targetType: "change_request", targetId: String(request.id) });
      const detail = await repo.getChangeRequestWithItems(request.id);
      if (!detail) throw AppError.notFound("Change request not found after creation");
      return {
        ...toRequestSummary(request, detail.items.length),
        items: detail.items.map((it) => ({ id: it.id, type: it.type as RbacChangeItemType, payload: it.payload, status: it.status })),
      };
    },

    // ── Change requests ──────────────────────────────────────────────────────
    async listChangeRequests(params: RbacChangeRequestQuery): Promise<RbacChangeRequestPage> {
      const { items, total } = await repo.listChangeRequests(params);
      return { items: items.map((r) => toRequestSummary(r, r.itemCount)), total, page: params.page, pageSize: params.pageSize };
    },

    async getChangeRequestDetail(id: number): Promise<RbacChangeRequestDetail> {
      const result = await repo.getChangeRequestWithItems(id);
      if (!result) throw AppError.notFound(`Change request ${id} not found`);
      const { request, items } = result;
      return {
        ...toRequestSummary(request, items.length),
        items: items.map((it) => ({ id: it.id, type: it.type as RbacChangeItemType, payload: it.payload, status: it.status })),
      };
    },

    async approveChangeRequest(id: number, actorId: string): Promise<void> {
      const result = await repo.getChangeRequestWithItems(id);
      if (!result) throw AppError.notFound(`Change request ${id} not found`);
      const { request, items } = result;
      if (request.status !== "submitted" && request.status !== "pending") {
        throw AppError.conflict(`Change request is ${request.status} and cannot be approved`);
      }
      // Apply items in order; errors on individual items are logged but don't abort the batch
      for (const item of items) {
        try {
          await applyChangeItem(item.type, item.payload, actorId);
        } catch (err) {
          log.error("rbac.change_request.item.failed", { requestId: id, itemId: item.id, type: item.type, err });
        }
      }
      await repo.updateChangeRequestStatus(id, "applied");
      audit({ actorId, action: "change_request.approved", targetType: "change_request", targetId: String(id) });
      log.info("rbac.change_request.approved", { actorId, requestId: id });
    },

    async rejectChangeRequest(id: number, actorId: string): Promise<void> {
      const result = await repo.getChangeRequestWithItems(id);
      if (!result) throw AppError.notFound(`Change request ${id} not found`);
      if (result.request.status !== "submitted" && result.request.status !== "pending") {
        throw AppError.conflict(`Change request is ${result.request.status} and cannot be rejected`);
      }
      await repo.updateChangeRequestStatus(id, "rejected");
      audit({ actorId, action: "change_request.rejected", targetType: "change_request", targetId: String(id) });
    },

    async withdrawChangeRequest(id: number, actorId: string): Promise<void> {
      const result = await repo.getChangeRequestWithItems(id);
      if (!result) throw AppError.notFound(`Change request ${id} not found`);
      const { request } = result;
      const currentPerms = await repo.getEffectivePermissions(actorId);
      const isAdmin = currentPerms.includes("*:*");
      if (request.authorId !== actorId && !isAdmin) throw AppError.forbidden("Only the author or an admin can withdraw");
      if (request.status !== "submitted" && request.status !== "pending") {
        throw AppError.conflict(`Change request is ${request.status} and cannot be withdrawn`);
      }
      await repo.updateChangeRequestStatus(id, "withdrawn");
      audit({ actorId, action: "change_request.withdrawn", targetType: "change_request", targetId: String(id) });
    },

    // ── Overview endpoints (Phase B) ─────────────────────────────────────────

    async getSummary(): Promise<RbacSummary> {
      const [users, roles, perms, rules, grants, rolePerms] = await Promise.all([
        repo.listUserSummaries(),
        repo.listRoles(),
        repo.listPermissions(),
        repo.listRules(),
        repo.getAllUserRoles(),
        repo.listRolePermissions(),
      ]);

      const activeUsers = users.filter((u) => u.status === "active");
      const activeUserIds = new Set(activeUsers.map((u) => u.id));
      const ruleGrants = grants.filter((g) => g.source === "rule").length;
      const manualGrants = grants.filter((g) => g.source === "manual").length;

      const highRiskPermIds = new Set(perms.filter((p) => p.riskLevel === "high").map((p) => p.id));
      const rolesWithHighRisk = new Set(
        rolePerms.filter((rp) => highRiskPermIds.has(rp.permissionId)).map((rp) => rp.roleId),
      );
      const highRiskUserIds = new Set(
        grants.filter((g) => activeUserIds.has(g.userId) && rolesWithHighRisk.has(g.roleId)).map((g) => g.userId),
      );

      const userIdsWithRoles = new Set(grants.filter((g) => activeUserIds.has(g.userId)).map((g) => g.userId));
      const activeWithoutRoles = activeUsers.filter((u) => !userIdsWithRoles.has(u.id)).length;

      return {
        users: users.length,
        activeUsers: activeUsers.length,
        rules: rules.length,
        ruleGrants,
        roles: roles.filter((r) => r.status === "active").length,
        permissions: perms.length,
        highRiskUsers: highRiskUserIds.size,
        manualGrants,
        activeWithoutRoles,
      };
    },

    async getUserAccess(userId: string): Promise<RbacUserAccess> {
      const [grants, permissions, roles, rules] = await Promise.all([
        repo.listUserRoles(userId),
        repo.getEffectivePermissions(userId),
        repo.listRoles(),
        repo.listRules(),
      ]);
      const roleMap = new Map(roles.map((r) => [r.id, r.name]));
      const ruleMap = new Map(rules.map((r) => [r.id, r.name]));
      return {
        roles: grants.map((g) => ({
          id: g.id,
          roleId: g.roleId,
          roleName: roleMap.get(g.roleId) ?? g.roleId,
          source: g.source as RbacUserRoleSource,
          ruleId: g.ruleId,
          ruleName: g.ruleId ? (ruleMap.get(g.ruleId) ?? null) : null,
          expiresAt: g.expiresAt?.toISOString() ?? null,
          reason: g.reason,
          grantedAt: g.grantedAt.toISOString(),
          reviewStatus: g.reviewStatus as RbacReviewStatus,
        })),
        permissions,
      };
    },

    async getMatrix(): Promise<RbacMatrix> {
      const [roles, perms, grants] = await Promise.all([
        repo.listRoles(),
        repo.listPermissions(),
        repo.listRolePermissions(),
      ]);
      return {
        roles: roles.map((r) => ({ id: r.id, name: r.name, isSystem: r.isSystem, description: r.description })),
        permissions: perms.map((p) => ({ id: p.id, name: p.name, module: p.module, riskLevel: p.riskLevel as "low" | "medium" | "high" })),
        grants,
      };
    },

    async checkPermission(userId: string, permissionId: string): Promise<RbacCheckResult> {
      const userSummary = await repo.findUserSummary(userId);
      if (!userSummary || userSummary.status !== "active") {
        return { allowed: false, paths: [], candidateRoles: [] };
      }

      const [grants, roles, rolePerms, rules] = await Promise.all([
        repo.listUserRoles(userId),
        repo.listRoles(),
        repo.listRolePermissions(),
        repo.listRules(),
      ]);

      const roleMap = new Map(roles.map((r) => [r.id, r.name]));
      const ruleMap = new Map(rules.map((r) => [r.id, r.name]));
      const isAdmin = grants.some((g) => g.roleId === "admin");

      if (isAdmin) {
        const adminGrant = grants.find((g) => g.roleId === "admin")!;
        return {
          allowed: true,
          paths: [{ roleId: "admin", roleName: roleMap.get("admin") ?? "admin", source: adminGrant.source as RbacUserRoleSource, ruleId: adminGrant.ruleId, ruleName: null }],
          candidateRoles: [],
        };
      }

      const rolesWithPerm = new Set(rolePerms.filter((rp) => rp.permissionId === permissionId).map((rp) => rp.roleId));
      const paths = grants
        .filter((g) => rolesWithPerm.has(g.roleId))
        .map((g) => ({
          roleId: g.roleId,
          roleName: roleMap.get(g.roleId) ?? g.roleId,
          source: g.source as RbacUserRoleSource,
          ruleId: g.ruleId,
          ruleName: g.ruleId ? (ruleMap.get(g.ruleId) ?? null) : null,
        }));

      if (paths.length > 0) return { allowed: true, paths, candidateRoles: [] };

      return {
        allowed: false,
        paths: [],
        candidateRoles: roles.filter((r) => rolesWithPerm.has(r.id)).map((r) => ({ id: r.id, name: r.name })),
      };
    },

    async getOrgsTree(parentId?: string | null): Promise<RbacOrgTreeNode[]> {
      const [orgs, users] = await Promise.all([repo.listOrgs(), repo.listUserSummaries()]);

      const memberCounts: Record<string, number> = {};
      for (const u of users) {
        if (u.orgId && u.status === "active") memberCounts[u.orgId] = (memberCounts[u.orgId] ?? 0) + 1;
      }
      const childCounts: Record<string, number> = {};
      for (const o of orgs) {
        if (o.parentId) childCounts[o.parentId] = (childCounts[o.parentId] ?? 0) + 1;
      }

      const targetParentId = parentId === undefined ? null : parentId;
      return orgs
        .filter((o) => o.parentId === targetParentId)
        .map((o) => ({ id: o.id, name: o.name, parentId: o.parentId, childCount: childCounts[o.id] ?? 0, memberCount: memberCounts[o.id] ?? 0 }));
    },

    async previewChangeRequest(id: number): Promise<RbacChangeSetPreview> {
      const result = await repo.getChangeRequestWithItems(id);
      if (!result) throw AppError.notFound(`Change request ${id} not found`);
      const { items } = result;

      const perms = await repo.listPermissions();
      const highRiskPermIds = new Set(perms.filter((p) => p.riskLevel === "high").map((p) => p.id));

      const affectedUserIds = new Set<string>();
      let highRiskItems = 0;
      let hasRuleChange = false;

      for (const item of items) {
        const p = item.payload as Record<string, unknown>;
        if (item.type === "assign" || item.type === "unassign") {
          affectedUserIds.add(String(p.userId));
        } else if ((item.type === "grant" || item.type === "revoke") && highRiskPermIds.has(String(p.permissionId))) {
          highRiskItems++;
        } else if (item.type.startsWith("rule_")) {
          hasRuleChange = true;
        }
      }

      return {
        items: items.length,
        affectedUsers: affectedUserIds.size,
        affectedUserIds: [...affectedUserIds],
        highRiskItems,
        approver: highRiskItems > 0 || hasRuleChange ? "security" : "org_admin",
      };
    },
  };

  // ── Module-level helpers ──────────────────────────────────────────────────

  type ChangeItem = { type: string; payload: unknown };

  function changeSetToItems(cs: RbacChangeSet): ChangeItem[] {
    const items: ChangeItem[] = [];
    for (const role of cs.createdRoles ?? []) items.push({ type: "create_role", payload: role });
    for (const perm of cs.createdPermissions ?? []) items.push({ type: "create_permission", payload: perm });
    for (const g of cs.rolePermissions?.grant ?? []) items.push({ type: "grant", payload: g });
    for (const r of cs.rolePermissions?.revoke ?? []) items.push({ type: "revoke", payload: r });
    for (const rule of cs.rules?.create ?? []) items.push({ type: "rule_create", payload: rule });
    for (const rule of cs.rules?.update ?? []) items.push({ type: "rule_update", payload: rule });
    for (const ruleId of cs.rules?.disable ?? []) items.push({ type: "rule_disable", payload: { ruleId } });
    for (const g of cs.manualGrants?.assign ?? []) items.push({ type: "assign", payload: g });
    for (const u of cs.manualGrants?.unassign ?? []) items.push({ type: "unassign", payload: u });
    return items;
  }

  function toRequestSummary(row: { id: number; authorId: string; authorName: string | null; status: string; baseVersion: number; reason: string; notifyUsers: boolean; approverGroup: string | null; createdAt: Date; updatedAt: Date; itemCount: number }, itemCount: number): RbacChangeRequestSummary {
    return {
      id: row.id,
      authorId: row.authorId,
      authorName: row.authorName,
      status: row.status as RbacChangeRequestStatus,
      baseVersion: row.baseVersion,
      reason: row.reason,
      notifyUsers: row.notifyUsers,
      approverGroup: row.approverGroup,
      itemCount,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async function applyChangeItem(type: string, payload: unknown, actorId: string): Promise<void> {
    const p = payload as Record<string, unknown>;
    switch (type) {
      case "create_role":
        await repo.createRole({ id: String(p.id), name: String(p.name), description: String(p.description ?? "") });
        break;
      case "create_permission":
        await repo.upsertPermissions([{ id: String(p.id), name: String(p.name), module: String(p.module), riskLevel: String(p.riskLevel ?? "low") }]);
        break;
      case "grant": {
        const roleId = String(p.roleId), permId = String(p.permissionId);
        const current = await repo.listPermissionsForRole(roleId);
        if (!current.includes(permId)) await repo.setRolePermissions(roleId, [...current, permId]);
        break;
      }
      case "revoke": {
        const roleId = String(p.roleId), permId = String(p.permissionId);
        const current = await repo.listPermissionsForRole(roleId);
        await repo.setRolePermissions(roleId, current.filter((k) => k !== permId));
        break;
      }
      case "rule_create":
      case "rule_update": {
        await repo.upsertRule({
          id: String(p.id), name: String(p.name), orgId: String(p.orgId),
          includeChildren: Boolean(p.includeChildren ?? true), roleId: String(p.roleId),
          enabled: Boolean(p.enabled ?? true), excludedUserIds: (p.excludedUserIds as string[]) ?? [],
        });
        break;
      }
      case "rule_disable":
        await repo.disableRule(String(p.ruleId));
        break;
      case "assign":
        await repo.grantRoleManual({ userId: String(p.userId), roleId: String(p.roleId), grantedBy: actorId, reason: "change request" });
        break;
      case "unassign":
        await repo.revokeRoleManual(String(p.userId), String(p.roleId));
        break;
      default:
        log.warn("rbac.change_request.unknown_item_type", { type });
    }
  }
}
