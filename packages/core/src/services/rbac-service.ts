// Organization and RBAC administration with source-aware grants and atomic changes.
// Core principle: org tree = "where is someone"; permissions flow only through
// user_roles (source = manual | rule). Auth check never reads the org tree.

import {
  ADMIN_PERMISSION_CATALOG,
  expandAdminPermissions,
  rbacChangeSetSchema,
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
  type RbacApprove,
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
  type RbacDirectory,
  type RbacDraft,
  type RbacMatrix,
  type RbacMembershipInput,
  type RbacOrg,
  type RbacOrgMember,
  type RbacOrgTreeNode,
  type RbacReviewStatus,
  type RbacRole,
  type RbacRoleTranslations,
  type RbacRule,
  type RbacRulePreview,
  type RbacRulePreviewInput,
  type RbacRuleView,
  type RbacSubmitDraft,
  type RbacSummary,
  type RbacUserAccess,
  type RbacUserRoleSource,
  type RoleUpdate,
  type RuleUpdate,
} from "@aibuddy/common";
import type { Permission } from "@aibuddy/common";
import { AppError } from "@aibuddy/errors";
import { getLogger } from "@aibuddy/logger";

import type { RbacRepository, RbacRoleRow, RbacRuleRow, RbacUserRoleRow } from "../repositories/rbac-repository";
import { buildRbacChangeImpact } from "./rbac-change-impact";
import { getRbacPermissionCatalog } from "./rbac-permission-catalog";
import { previewRbacRule, synchronizeRbacRules } from "./rbac-rule-engine";

const log = getLogger("rbac-service");

// ── View type used by the admin UI ──────────────────────────────────────────

/** RbacRole enriched with permission grants and member count for admin views. */
export interface RbacRoleView extends RbacRole {
  permissionIds: string[];
  userCount: number;
}

// ── Public service interface ────────────────────────────────────────────────

export interface RbacService {
  getDirectory(): Promise<RbacDirectory>;
  previewRule(input: RbacRulePreviewInput): Promise<RbacRulePreview>;
  changeMembership(input: RbacMembershipInput, actorId: string): Promise<void>;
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
  listAssignableRoles(isAdmin: boolean): Promise<Pick<RbacRole, "id" | "name" | "isSystem" | "translations">[]>;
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
  /** Complete a manual-grant review without changing its provenance or expiry. */
  confirmGrantReview(userId: string, roleId: string, expectedVersion: number, actorId: string): Promise<void>;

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
  saveDraft(userId: string, draft: RbacChangeSet, baseVersion: number, roleId?: string): Promise<void>;
  clearDraft(userId: string, roleId?: string): Promise<void>;
  /** Convert the user's draft into a change request. Clears the draft on success. */
  submitDraft(userId: string, opts: RbacSubmitDraft): Promise<RbacChangeRequestDetail>;

  // ── Change request lifecycle ──
  listChangeRequests(params: RbacChangeRequestQuery): Promise<RbacChangeRequestPage>;
  getChangeRequestDetail(id: number): Promise<RbacChangeRequestDetail>;
  /** Apply all items and mark as applied. Only valid when status is submitted or pending. */
  approveChangeRequest(id: number, actorId: string, review?: RbacApprove): Promise<void>;
  /** Mark as rejected. Only valid when status is submitted or pending. */
  rejectChangeRequest(id: number, actorId: string, reason?: string): Promise<void>;
  /** Withdraw. Only the author or an admin can do this. */
  withdrawChangeRequest(id: number, actorId: string, reason?: string): Promise<void>;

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

  // ── Org members ──
  listOrgMembers(orgId: string): Promise<RbacOrgMember[]>;
  addOrgMember(orgId: string, userId: string, actorId: string): Promise<void>;
  removeOrgMember(orgId: string, userId: string, actorId: string): Promise<void>;
}

// ── Helpers ─────────────────────────────────────────────────────────────────

const allCatalogKeys = ADMIN_PERMISSION_CATALOG.flatMap((g) => g.permissions.map((p) => p.key));

function toRbacRole(row: RbacRoleRow): RbacRole {
  return {
    purpose: row.purpose ?? "",
    translations: row.translations ?? {},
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

// ── Factory ─────────────────────────────────────────────────────────────────

export function createRbacService(repo: RbacRepository): RbacService {
  // ── Catalog mutations (all forbidden — catalog is code-owned) ──────────────
  const catalogForbidden = AppError.forbidden("The permission catalog is maintained by the application");
  const catalogForbiddenFn = () => Promise.reject(catalogForbidden);

  return {
    async getDirectory() {
      return repo.transaction(async (tx) => {
        const [users, grants, version, roles] = await Promise.all([
          tx.listUserSummaries(),
          tx.getAllUserRoles(),
          tx.getVersion(),
          tx.listRoles(),
        ]);
        const now = Date.now();
        const activeUsers = new Set(users.filter((user) => user.status === "active").map((user) => user.id));
        const activeRoles = new Set(roles.filter((role) => role.status === "active").map((role) => role.id));
        return {
          users,
          version,
          grants: grants
            .filter(
              (g) =>
                activeUsers.has(g.userId) && activeRoles.has(g.roleId) && (!g.expiresAt || g.expiresAt.getTime() > now),
            )
            .map((g) => ({
              ...g,
              source: g.source as RbacUserRoleSource,
              reviewStatus: g.reviewStatus as RbacReviewStatus,
              expiresAt: g.expiresAt?.toISOString() ?? null,
              grantedAt: g.grantedAt.toISOString(),
            })),
        };
      });
    },
    async previewRule(input) {
      return repo.transaction(async (tx) => {
        if (input.ruleId && !(await tx.findRuleById(input.ruleId))) throw AppError.notFound("Rule not found");
        return previewRbacRule(tx, {
          id: input.ruleId ?? "",
          name: input.name,
          orgId: input.orgId,
          roleId: input.roleId,
          includeChildren: input.includeChildren ?? true,
          enabled: input.enabled,
          excludedUserIds: input.excludedUserIds ?? [],
        });
      });
    },
    async changeMembership(input, actorId) {
      await repo.transaction(async (tx) => {
        if (input.expectedVersion !== (await tx.getVersion()))
          throw AppError.conflict("Memberships changed; review again");
        if (input.mode !== "add" && !input.sourceOrgId) throw AppError.validation("Source organization is required");
        if (input.mode !== "remove" && !input.targetOrgId) throw AppError.validation("Target organization is required");
        if (input.mode === "transfer" && input.sourceOrgId === input.targetOrgId)
          throw AppError.validation("Source and target must differ");
        for (const id of [input.sourceOrgId, input.targetOrgId].filter(Boolean)) {
          if (!(await tx.findOrgById(id!))) throw AppError.notFound("Organization not found");
        }
        for (const id of [...new Set(input.userIds)]) {
          const user = await tx.findUserSummary(id);
          if (!user) throw AppError.notFound("Member not found");
          if (input.mode !== "add" && !user.orgIds.includes(input.sourceOrgId!))
            throw AppError.conflict("Source membership no longer exists");
          if (input.mode !== "remove") await tx.addOrgMember(input.targetOrgId!, id, actorId);
          if (input.mode !== "add") await tx.removeOrgMember(input.sourceOrgId!, id);
          if (input.mode !== "add") await tx.markManualGrantsNeedsReview(id);
          await tx.writeAuditLog({
            actorId,
            action: `org.member.${input.mode}`,
            targetType: "org",
            targetId: input.targetOrgId ?? input.sourceOrgId!,
            before: { userId: id, orgIds: user.orgIds },
            after: { userId: id, orgIds: await tx.getUserOrgIds(id) },
          });
        }
        await synchronizeRbacRules(tx);
        await tx.bumpVersion();
      });
    },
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

    async listAssignableRoles(
      isAdmin: boolean,
    ): Promise<Pick<RbacRole, "id" | "name" | "isSystem" | "translations">[]> {
      const rows = await repo.listRoles();
      return rows
        .filter((r) => r.status === "active" && (isAdmin || r.id !== "admin"))
        .map((r) => ({
          id: r.id,
          name: r.name,
          isSystem: r.isSystem,
          translations: Object.fromEntries(
            Object.entries(r.translations ?? {}).map(([locale, value]) => [locale, { name: value.name }]),
          ),
        }));
    },

    async createRole(input: NewRole, actorId: string): Promise<RbacRoleView> {
      return repo.transaction(async (tx) => {
        if (["admin", "user"].includes(input.name)) throw AppError.forbidden("Reserved role name");
        const existing = await tx.findRoleById(input.name);
        if (existing) throw AppError.conflict("Role code already exists");
        // Validate permission keys (must be in the catalog)
        const permIds = input.permissionKeys ?? [];
        if (permIds.some((k) => !allCatalogKeys.includes(k))) throw AppError.validation("Unknown permission key");
        const expanded = expandAdminPermissions(permIds);
        const missing = expanded.filter((k) => !permIds.includes(k));
        if (missing.length) throw AppError.validation(`Missing permission dependencies: ${missing.join(", ")}`);
        const row = await tx.createRole({
          id: input.name, // code key (e.g. "billing-admin")
          name: input.displayName ?? input.name,
          description: input.description ?? "",
          purpose: input.purpose ?? "",
          translations: input.translations ?? {},
        });
        if (expanded.length) await tx.setRolePermissions(row.id, expanded);
        log.info("rbac.role.created", { actorId, roleId: row.id, permissionCount: expanded.length });
        await tx.writeAuditLog({
          actorId,
          action: "role.created",
          targetType: "role",
          targetId: row.id,
          after: { id: row.id, name: row.name },
        });
        await tx.bumpVersion();
        return { ...toRbacRole(row), permissionIds: expanded, userCount: 0 };
      });
    },

    async updateRole(id: string, input: RoleUpdate, actorId: string): Promise<void> {
      return repo.transaction(async (tx) => {
        if (input.configurationVersion !== undefined && input.configurationVersion !== (await tx.getVersion()))
          throw AppError.conflict("Role configuration changed; review again");
        const row = await tx.findRoleById(id);
        if (!row) throw AppError.notFound(`Role "${id}" not found`);
        if (row.isSystem) throw AppError.forbidden("System roles are protected");
        // OCC via updatedAt — expectedVersion is ISO string of updatedAt
        if (input.expectedVersion && row.updatedAt.toISOString() !== input.expectedVersion) {
          throw AppError.conflict("This role changed. Reload before saving again.");
        }
        const patch: { name?: string; description?: string; purpose?: string; translations?: RbacRoleTranslations } =
          {};
        if (input.translations !== undefined) patch.translations = input.translations;
        if (input.purpose !== undefined) patch.purpose = input.purpose;
        if (input.displayName !== undefined) patch.name = input.displayName;
        if (input.description !== undefined) patch.description = input.description ?? "";

        if (input.permissionKeys !== undefined) {
          if (input.permissionKeys.some((k) => !allCatalogKeys.includes(k)))
            throw AppError.validation("Unknown permission key");
          const expanded = expandAdminPermissions(input.permissionKeys);
          const missing = expanded.filter((k) => !(input.permissionKeys ?? []).includes(k));
          if (missing.length) throw AppError.validation(`Missing permission dependencies: ${missing.join(", ")}`);
          await tx.setRolePermissions(id, expanded);
        }
        if (Object.keys(patch).length) await tx.updateRole(id, patch);
        await tx.writeAuditLog({
          actorId,
          action: "role.updated",
          targetType: "role",
          targetId: id,
          before: row,
          after: { ...patch, permissionIds: await tx.listPermissionsForRole(id) },
        });
        await tx.bumpVersion();
      });
    },

    async deleteRole(id: string, actorId: string): Promise<void> {
      return repo.transaction(async (tx) => {
        const row = await tx.findRoleById(id);
        if (!row) throw AppError.notFound(`Role "${id}" not found`);
        if (row.isSystem) throw AppError.forbidden("System roles cannot be deleted");
        const counts = await tx.roleUserCounts();
        if ((counts[id] ?? 0) > 0) throw AppError.conflict("Remove role members before deleting this role");
        if ((await tx.listRules()).some((rule) => rule.roleId === id))
          throw AppError.conflict("Remove authorization rules before deleting this role");
        const deleted = await tx.deleteRole(id);
        if (!deleted) throw AppError.conflict("Role is in use or no longer exists");
        log.info("rbac.role.deleted", { actorId, roleId: id });
        await tx.writeAuditLog({
          actorId,
          action: "role.deleted",
          targetType: "role",
          targetId: id,
          before: { id: row.id, name: row.name },
        });
        await tx.bumpVersion();
      });
    },

    // ── Manual grant management ──────────────────────────────────────────────
    async listUserRoles(userId: string): Promise<RbacUserRoleRow[]> {
      return repo.listUserRoles(userId);
    },

    async grantRoleManual(userId, roleId, opts) {
      await repo.transaction(async (tx) => {
        const role = await tx.findRoleById(roleId),
          user = await tx.findUserSummary(userId);
        if (!role || role.status !== "active" || !user || user.status !== "active")
          throw AppError.notFound("Active role or member not found");
        if (roleId === "admin" && !(await tx.getUserRoleIds(opts.grantedBy)).includes("admin"))
          throw AppError.forbidden("Only administrators may assign the administrator identity");
        if (roleId === "admin" && opts.expiresAt) throw AppError.forbidden("Administrator identity cannot expire");
        if (opts.expiresAt && opts.expiresAt.getTime() <= Date.now())
          throw AppError.validation("Expiry must be in the future");
        await tx.grantRoleManual({ userId, roleId, ...opts });
        await tx.writeAuditLog({
          actorId: opts.grantedBy,
          action: "grant.created",
          targetType: "user_role",
          targetId: userId + ":" + roleId,
          after: { userId, roleId, expiresAt: opts.expiresAt, reason: opts.reason },
        });
        await tx.bumpVersion();
      });
    },
    async confirmGrantReview(userId, roleId, expectedVersion, actorId) {
      await repo.transaction(async (tx) => {
        if (expectedVersion !== (await tx.getVersion())) throw AppError.conflict("Grant changed; review again");
        const grant = (await tx.listUserRoles(userId)).find(
          (grant) => grant.roleId === roleId && grant.source === "manual",
        );
        if (!grant || grant.reviewStatus !== "needs_review")
          throw AppError.conflict("Manual grant no longer needs review");
        if (roleId === "admin") throw AppError.forbidden("Manage administrator identities in user administration");
        await tx.confirmManualGrantReview(userId, roleId);
        await tx.writeAuditLog({
          actorId,
          action: "grant.reviewed",
          targetType: "user_role",
          targetId: userId + ":" + roleId,
          before: grant,
          after: { ...grant, reviewStatus: "ok" },
        });
        await tx.bumpVersion();
      });
    },
    async revokeRoleManual(userId, roleId, actor) {
      await repo.transaction(async (tx) => {
        if (roleId === "admin") throw AppError.forbidden("Manage administrator identities in user administration");
        const before = (await tx.listUserRoles(userId)).find((g) => g.roleId === roleId && g.source === "manual");
        await tx.revokeRoleManual(userId, roleId);
        await tx.writeAuditLog({
          actorId: actor,
          action: "grant.revoked",
          targetType: "user_role",
          targetId: userId + ":" + roleId,
          before,
        });
        await tx.bumpVersion();
      });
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
      return repo.transaction(async (tx) => {
        const existing = await tx.findOrgById(input.id);
        if (existing) throw AppError.conflict(`Org id "${input.id}" already exists`);
        if (input.parentId) {
          const parent = await tx.findOrgById(input.parentId);
          if (!parent) throw AppError.notFound(`Parent org "${input.parentId}" not found`);
        }
        const row = await tx.createOrg({
          id: input.id,
          name: input.name,
          parentId: input.parentId ?? null,
          sort: input.sort ?? 0,
        });
        log.info("rbac.org.created", { actorId, orgId: row.id });
        await tx.writeAuditLog({
          actorId,
          action: "org.created",
          targetType: "org",
          targetId: row.id,
          after: { id: row.id, name: row.name },
        });
        await tx.bumpVersion();
        return { id: row.id, name: row.name, parentId: row.parentId ?? null, path: row.path, sort: row.sort };
      });
    },

    async updateOrg(id, input, actorId) {
      await repo.transaction(async (tx) => {
        if (input.expectedVersion !== undefined && input.expectedVersion !== (await tx.getVersion()))
          throw AppError.conflict("Organization changed; review again");
        const before = await tx.findOrgById(id);
        if (!before) throw AppError.notFound("Organization not found");
        if (input.parentId) {
          const parent = await tx.findOrgById(input.parentId);
          if (!parent) throw AppError.notFound("Parent organization not found");
          if (parent.path.split("/").includes(id))
            throw AppError.validation("Organization cannot move into itself or a descendant");
        }
        if (input.parentId !== undefined && input.parentId !== before.parentId) {
          const [orgs, users] = await Promise.all([tx.listOrgs(), tx.listUserSummaries()]);
          const affectedOrgIds = new Set(orgs.filter((org) => org.path.split("/").includes(id)).map((org) => org.id));
          for (const user of users) {
            if (user.orgIds.some((orgId) => affectedOrgIds.has(orgId))) await tx.markManualGrantsNeedsReview(user.id);
          }
        }
        await tx.updateOrg(id, input);
        await synchronizeRbacRules(tx);
        await tx.writeAuditLog({
          actorId,
          action: "org.updated",
          targetType: "org",
          targetId: id,
          before,
          after: await tx.findOrgById(id),
        });
        await tx.bumpVersion();
      });
    },

    async deleteOrg(id: string, actorId: string): Promise<void> {
      return repo.transaction(async (tx) => {
        const row = await tx.findOrgById(id);
        if (!row) throw AppError.notFound(`Org "${id}" not found`);
        if ((await tx.listRules()).some((rule) => rule.orgId === id))
          throw AppError.conflict("Remove organization rules before deleting");
        const deleted = await tx.deleteOrg(id);
        if (!deleted) throw AppError.conflict("Cannot delete an org that has members or child orgs");
        log.info("rbac.org.deleted", { actorId, orgId: id });
        await tx.writeAuditLog({
          actorId,
          action: "org.deleted",
          targetType: "org",
          targetId: id,
          before: { id: row.id, name: row.name },
        });
        await tx.bumpVersion();
      });
    },

    // ── Rule management ──────────────────────────────────────────────────────
    async listRulesAdmin(): Promise<RbacRuleView[]> {
      const [rules, roles, orgs, grantRows, users] = await Promise.all([
        repo.listRules(),
        repo.listRoles(),
        repo.listOrgs(),
        repo.getAllUserRoles(),
        repo.listUserSummaries(),
      ]);
      const roleMap = new Map(roles.map((r) => [r.id, r.name]));
      const orgMap = new Map(orgs.map((o) => [o.id, o.name]));
      const activeUsers = new Set(users.filter((user) => user.status === "active").map((user) => user.id));
      const activeRoles = new Set(roles.filter((role) => role.status === "active").map((role) => role.id));
      const grantCounts: Record<string, Set<string>> = {};
      for (const g of grantRows) {
        if (g.source === "rule" && g.ruleId && activeUsers.has(g.userId) && activeRoles.has(g.roleId))
          (grantCounts[g.ruleId] ??= new Set()).add(g.userId);
      }
      return rules.map((r) => ({
        id: r.id,
        name: r.name,
        orgId: r.orgId,
        includeChildren: r.includeChildren,
        roleId: r.roleId,
        enabled: r.enabled,
        excludedUserIds: r.excludedUserIds,
        orgName: orgMap.get(r.orgId) ?? null,
        roleName: roleMap.get(r.roleId) ?? r.roleId,
        grantCount: grantCounts[r.id]?.size ?? 0,
      }));
    },

    async createRuleAdmin(input, actorId) {
      return repo.transaction(async (tx) => {
        if (input.expectedVersion !== undefined && input.expectedVersion !== (await tx.getVersion()))
          throw AppError.conflict("Authorization changed; preview again");
        const rule = {
          id: input.id ?? crypto.randomUUID(),
          name: input.name,
          orgId: input.orgId,
          roleId: input.roleId,
          includeChildren: input.includeChildren ?? true,
          enabled: input.enabled ?? true,
          excludedUserIds: input.excludedUserIds ?? [],
        };
        if (await tx.findRuleById(rule.id)) throw AppError.conflict("Rule already exists");
        await previewRbacRule(tx, rule);
        await tx.upsertRule(rule);
        await synchronizeRbacRules(tx, [rule.id]);
        await tx.writeAuditLog({ actorId, action: "rule.created", targetType: "rule", targetId: rule.id, after: rule });
        await tx.bumpVersion();
        return rule;
      });
    },
    async updateRuleAdmin(id, input, actorId) {
      await repo.transaction(async (tx) => {
        if (input.expectedVersion !== undefined && input.expectedVersion !== (await tx.getVersion()))
          throw AppError.conflict("Authorization changed; preview again");
        const before = await tx.findRuleById(id);
        if (!before) throw AppError.notFound("Rule not found");
        const rule = { ...before, ...input, id };
        await previewRbacRule(tx, rule);
        await tx.upsertRule(rule);
        await synchronizeRbacRules(tx, [id]);
        await tx.writeAuditLog({
          actorId,
          action: "rule.updated",
          targetType: "rule",
          targetId: id,
          before,
          after: rule,
        });
        await tx.bumpVersion();
      });
    },
    async deleteRuleAdmin(id, actorId) {
      await repo.transaction(async (tx) => {
        const before = await tx.findRuleById(id);
        if (!before) throw AppError.notFound("Rule not found");
        if (
          before.roleId === "admin" &&
          !(await tx.getAllUserRoles()).some((grant) => grant.roleId === "admin" && grant.ruleId !== id)
        )
          throw AppError.forbidden("The last administrator identity cannot be removed");
        await tx.revokeRolesByRule(id);
        await tx.deleteRule(id);
        await tx.writeAuditLog({ actorId, action: "rule.deleted", targetType: "rule", targetId: id, before });
        await tx.bumpVersion();
      });
    },
    async applyRule(rule, actor = "system") {
      return repo.transaction(async (tx) => {
        await previewRbacRule(tx, rule);
        await tx.upsertRule(toRbacRuleRow(rule));
        await synchronizeRbacRules(tx, [rule.id]);
        await tx.bumpVersion();
        const count = (await previewRbacRule(tx, rule)).grantedUserIds.length;
        await tx.writeAuditLog({
          actorId: actor,
          action: "rule.applied",
          targetType: "rule",
          targetId: rule.id,
          after: { count },
        });
        return count;
      });
    },
    async disableRule(ruleId, actor = "system") {
      const rule = await repo.findRuleById(ruleId);
      if (!rule) throw AppError.notFound("Rule not found");
      const count = (await previewRbacRule(repo, rule)).grantedUserIds.length;
      await createRbacService(repo).updateRuleAdmin(ruleId, { enabled: false }, actor);
      return count;
    },
    async updateRule(rule, actor = "system") {
      return createRbacService(repo).applyRule(rule, actor);
    },
    async onUserJoin(userId, actor = "hr-sync") {
      await repo.transaction(async (tx) => {
        if (!(await tx.findUserSummary(userId))) throw AppError.notFound("Member not found");
        await tx.setUserStatus(userId, "active");
        await synchronizeRbacRules(tx);
        await tx.writeAuditLog({
          actorId: actor,
          action: "member.enabled",
          targetType: "user_role",
          targetId: userId,
          after: { status: "active" },
        });
        await tx.bumpVersion();
      });
    },
    async onUserMove(userId, newOrgId, actor = "hr-sync") {
      await repo.transaction(async (tx) => {
        const before = await tx.findUserSummary(userId);
        if (!before || !(await tx.findOrgById(newOrgId))) throw AppError.notFound("Member or organization not found");
        await tx.addOrgMember(newOrgId, userId, actor);
        for (const oldId of before.orgIds) if (oldId !== newOrgId) await tx.removeOrgMember(oldId, userId);
        await tx.markManualGrantsNeedsReview(userId);
        await synchronizeRbacRules(tx);
        await tx.writeAuditLog({
          actorId: actor,
          action: "org.member.transfer",
          targetType: "org",
          targetId: newOrgId,
          before,
          after: { userId, orgIds: [newOrgId] },
        });
        await tx.bumpVersion();
      });
    },

    async onUserDisable(userId, actor = "hr-sync") {
      return repo.transaction(async (tx) => {
        const before = await tx.findUserSummary(userId);
        if (!before) throw AppError.notFound("Member not found");
        const grants = await tx.listUserRoles(userId);
        if (grants.some((grant) => grant.roleId === "admin"))
          throw AppError.forbidden("Manage administrator identities in user administration");
        await tx.setUserStatus(userId, "disabled");
        const count = await tx.revokeAllUserRoles(userId);
        await tx.writeAuditLog({
          actorId: actor,
          action: "member.disabled",
          targetType: "user_role",
          targetId: userId,
          before: { grants },
          after: { status: "disabled", count },
        });
        await tx.bumpVersion();
        return count;
      });
    },
    async expireManual(actor = "scheduler") {
      return repo.transaction(async (tx) => {
        const count = await tx.expireManualGrants(new Date());
        if (count) {
          await tx.writeAuditLog({
            actorId: actor,
            action: "grant.expired",
            targetType: "user_role",
            targetId: "expired",
            after: { count },
          });
          await tx.bumpVersion();
        }
        return count;
      });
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
          requestId: r.requestId,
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
      return {
        userId: row.userId,
        draft: row.draft as RbacChangeSet,
        baseVersion: row.baseVersion,
        updatedAt: row.updatedAt.toISOString(),
      };
    },

    async saveDraft(userId: string, draft: RbacChangeSet, baseVersion: number, roleId?: string): Promise<void> {
      const parsed = rbacChangeSetSchema.parse(draft);
      if (parsed.baseVersion !== baseVersion) throw AppError.validation("Draft version mismatch");
      await repo.transaction(async (tx) => {
        if (baseVersion !== (await tx.getVersion()))
          throw AppError.conflict("Configuration changed; refresh the draft");
        let next = parsed;
        if (roleId) {
          const previous = await tx.getDraft(userId);
          const stored = previous ? rbacChangeSetSchema.parse(previous.draft) : { baseVersion, reason: "" };
          if (previous && previous.baseVersion !== baseVersion && changeSetToItems(stored).length)
            throw AppError.conflict("Draft is outdated; review again");
          next = {
            ...stored,
            baseVersion,
            rolePermissions: {
              grant: [
                ...(stored.rolePermissions?.grant ?? []).filter((item) => item.roleId !== roleId),
                ...(parsed.rolePermissions?.grant ?? []).filter((item) => item.roleId === roleId),
              ],
              revoke: [
                ...(stored.rolePermissions?.revoke ?? []).filter((item) => item.roleId !== roleId),
                ...(parsed.rolePermissions?.revoke ?? []).filter((item) => item.roleId === roleId),
              ],
            },
          };
        }
        await validateChangeSet(tx, next);
        await tx.upsertDraft(userId, next, baseVersion);
      });
    },

    async clearDraft(userId: string, roleId?: string): Promise<void> {
      await repo.transaction(async (tx) => {
        if (!roleId) {
          await tx.deleteDraft(userId);
          return;
        }
        const row = await tx.getDraft(userId);
        if (!row) return;
        const stored = rbacChangeSetSchema.parse(row.draft);
        const remaining = {
          ...stored,
          rolePermissions: {
            grant: (stored.rolePermissions?.grant ?? []).filter((item) => item.roleId !== roleId),
            revoke: (stored.rolePermissions?.revoke ?? []).filter((item) => item.roleId !== roleId),
          },
        };
        if (changeSetToItems(remaining).length) await tx.upsertDraft(userId, remaining, row.baseVersion);
        else await tx.deleteDraft(userId);
      });
    },

    async submitDraft(userId: string, opts: RbacSubmitDraft): Promise<RbacChangeRequestDetail> {
      return repo.transaction(async (tx) => {
        const draftRow = await tx.getDraft(userId);
        if (!draftRow) throw AppError.notFound("No draft to submit");
        const stored = rbacChangeSetSchema.parse(draftRow.draft);
        if (opts.expectedDraftUpdatedAt && draftRow.updatedAt.toISOString() !== opts.expectedDraftUpdatedAt)
          throw AppError.conflict("Draft changed; preview again");
        const changeSet = opts.roleId
          ? {
              baseVersion: stored.baseVersion,
              reason: opts.reason,
              rolePermissions: {
                grant: (stored.rolePermissions?.grant ?? []).filter((item) => item.roleId === opts.roleId),
                revoke: (stored.rolePermissions?.revoke ?? []).filter((item) => item.roleId === opts.roleId),
              },
            }
          : stored;
        const remaining = {
          ...stored,
          rolePermissions: {
            grant: (stored.rolePermissions?.grant ?? []).filter((item) => item.roleId !== opts.roleId),
            revoke: (stored.rolePermissions?.revoke ?? []).filter((item) => item.roleId !== opts.roleId),
          },
        };
        if (draftRow.baseVersion !== (await tx.getVersion()))
          throw AppError.conflict("Draft is outdated; review a refreshed draft");
        await validateChangeSet(tx, changeSet);
        const items = changeSetToItems(changeSet);
        if (!items.length) throw AppError.validation("Draft has no changes");
        const request = await tx.createChangeRequest({
          authorId: userId,
          baseVersion: draftRow.baseVersion,
          reason: opts.reason,
          impact: await buildRbacChangeImpact(tx, changeSet),
        });
        await tx.createChangeItems(
          items.map((item) => ({ requestId: request.id, type: item.type, payload: item.payload })),
        );
        if (opts.roleId && changeSetToItems(remaining).length)
          await tx.upsertDraft(userId, remaining, draftRow.baseVersion);
        else await tx.deleteDraft(userId);
        await tx.writeAuditLog({
          actorId: userId,
          action: "change_request.submitted",
          requestId: request.id,
          targetType: "change_request",
          targetId: String(request.id),
        });
        const detail = await tx.getChangeRequestWithItems(request.id);
        if (!detail) throw AppError.notFound("Change request not found after creation");
        return {
          ...toRequestSummary(request, detail.items.length),
          items: detail.items.map((it) => ({
            id: it.id,
            type: it.type as RbacChangeItemType,
            payload: it.payload,
            status: it.status,
          })),
        };
      });
    },

    // ── Change requests ──────────────────────────────────────────────────────
    async listChangeRequests(params: RbacChangeRequestQuery): Promise<RbacChangeRequestPage> {
      const { items, total } = await repo.listChangeRequests(params);
      return {
        items: items.map((r) => toRequestSummary(r, r.itemCount)),
        total,
        page: params.page,
        pageSize: params.pageSize,
      };
    },

    async getChangeRequestDetail(id: number): Promise<RbacChangeRequestDetail> {
      const result = await repo.getChangeRequestWithItems(id);
      if (!result) throw AppError.notFound(`Change request ${id} not found`);
      const { request, items } = result;
      return {
        ...toRequestSummary(request, items.length),
        items: items.map((it) => ({
          id: it.id,
          type: it.type as RbacChangeItemType,
          payload: it.payload,
          status: it.status,
        })),
      };
    },

    async approveChangeRequest(id, actorId, review) {
      try {
        await repo.transaction(async (tx) => {
          const result = await tx.getChangeRequestWithItems(id);
          if (!result) throw AppError.notFound("Request not found");
          const { request, items } = result;
          if (!["submitted", "pending"].includes(request.status)) throw AppError.conflict("Request no longer pending");
          if (request.authorId === actorId) throw AppError.forbidden("Authors cannot approve their own changes");
          if (
            (review && review.expectedVersion !== (await tx.getVersion())) ||
            request.baseVersion !== (await tx.getVersion())
          )
            throw AppError.conflict("Authorization changed; submit a refreshed draft");
          const changes = parseChangeItems(items, request.baseVersion, request.reason);
          await validateChangeSet(tx, changes);
          const impact = await buildRbacChangeImpact(tx, changes);
          for (const item of items) await applyChangeItem(tx, item.type, item.payload, actorId);
          for (const roleId of new Set(
            items
              .filter((item) => ["grant", "revoke"].includes(item.type))
              .map((item) => String((item.payload as Record<string, unknown>).roleId)),
          )) {
            const keys = await tx.listPermissionsForRole(roleId);
            if (
              keys.some((k) => !allCatalogKeys.includes(k)) ||
              expandAdminPermissions(keys).some((k) => !keys.includes(k))
            )
              throw AppError.validation("Unknown capabilities or missing dependencies");
          }
          await synchronizeRbacRules(tx);
          await tx.setChangeItemStatus(id, "applied");
          await tx.updateChangeRequestStatus(id, "applied", { actorId, reason: review?.reason, impact });
          await tx.writeAuditLog({
            actorId,
            action: "change_request.approved",
            requestId: id,
            targetType: "change_request",
            targetId: String(id),
            before: { status: request.status },
            after: {
              status: "applied",
              reason: request.reason,
              items: items.map((i) => ({ type: i.type, payload: i.payload })),
            },
          });
          await tx.bumpVersion();
        });
      } catch (error) {
        if (!(error instanceof AppError) || [400, 409].includes(error.status))
          await repo
            .writeAuditLog({
              actorId,
              action:
                error instanceof AppError && error.status === 409 ? "change_request.conflict" : "change_request.failed",
              requestId: id,
              targetType: "change_request",
              targetId: String(id),
              after: { reason: error instanceof AppError ? error.message : "Unable to apply the request" },
            })
            .catch((auditError) => log.error("rbac.audit.write.failed", { auditError }));
        throw error;
      }
    },
    async rejectChangeRequest(id, actorId, reason = "") {
      if (!reason.trim()) throw AppError.validation("Rejection reason required");
      await repo.transaction(async (tx) => {
        const result = await tx.getChangeRequestWithItems(id);
        if (!result) throw AppError.notFound("Request not found");
        if (result.request.authorId === actorId) throw AppError.forbidden("Withdraw your own request instead");
        if (!["submitted", "pending"].includes(result.request.status))
          throw AppError.conflict("Request no longer pending");
        await tx.setChangeItemStatus(id, "rejected");
        await tx.updateChangeRequestStatus(id, "rejected", { actorId, reason });
        await tx.writeAuditLog({
          actorId,
          action: "change_request.rejected",
          requestId: id,
          targetType: "change_request",
          targetId: String(id),
          after: { reason },
        });
      });
    },
    async withdrawChangeRequest(id, actorId, reason = "") {
      await repo.transaction(async (tx) => {
        const result = await tx.getChangeRequestWithItems(id);
        if (!result) throw AppError.notFound("Request not found");
        if (result.request.authorId !== actorId) throw AppError.forbidden("Only author can withdraw");
        if (!["submitted", "pending"].includes(result.request.status))
          throw AppError.conflict("Request no longer pending");
        await tx.setChangeItemStatus(id, "withdrawn");
        await tx.updateChangeRequestStatus(id, "withdrawn", { actorId, reason });
        await tx.writeAuditLog({
          actorId,
          action: "change_request.withdrawn",
          requestId: id,
          targetType: "change_request",
          targetId: String(id),
          after: { reason },
        });
      });
    },

    // ── Overview endpoints (Phase B) ─────────────────────────────────────────

    async getSummary(): Promise<RbacSummary> {
      const [users, roles, perms, rules, grants, rolePerms] = await Promise.all([
        repo.listUserSummaries(),
        repo.listRoles(),
        Promise.resolve(getRbacPermissionCatalog()),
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
        Promise.resolve(getRbacPermissionCatalog()),
        repo.listRolePermissions(),
      ]);
      return {
        roles: roles.map((r) => ({ id: r.id, name: r.name, isSystem: r.isSystem, description: r.description })),
        permissions: perms.map((p) => ({
          id: p.id,
          name: p.name,
          module: p.module,
          riskLevel: p.riskLevel as "low" | "medium" | "high",
        })),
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
          paths: [
            {
              roleId: "admin",
              roleName: roleMap.get("admin") ?? "admin",
              source: adminGrant.source as RbacUserRoleSource,
              ruleId: adminGrant.ruleId,
              ruleName: null,
            },
          ],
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
      const [orgs, memberCounts] = await Promise.all([repo.listOrgs(), repo.orgMemberCounts()]);

      const childCounts: Record<string, number> = {};
      for (const o of orgs) {
        if (o.parentId) childCounts[o.parentId] = (childCounts[o.parentId] ?? 0) + 1;
      }

      const targetParentId = parentId === undefined ? null : parentId;
      return orgs
        .filter((o) => o.parentId === targetParentId)
        .map((o) => ({
          id: o.id,
          name: o.name,
          parentId: o.parentId,
          childCount: childCounts[o.id] ?? 0,
          memberCount: memberCounts[o.id] ?? 0,
        }));
    },

    async previewChangeRequest(id: number): Promise<RbacChangeSetPreview> {
      return repo.transaction(async (tx) => {
        const result = await tx.getChangeRequestWithItems(id);
        if (!result) throw AppError.notFound(`Change request ${id} not found`);
        if (!["submitted", "pending"].includes(result.request.status)) {
          if (!result.request.impact) throw AppError.notFound("No recorded impact snapshot");
          return result.request.impact;
        }
        return buildRbacChangeImpact(
          tx,
          parseChangeItems(result.items, result.request.baseVersion, result.request.reason),
        );
      });
    },

    async listOrgMembers(orgId: string): Promise<RbacOrgMember[]> {
      const rows = await repo.listOrgMembers(orgId);
      return rows.map((r) => ({
        orgId,
        userId: r.userId,
        displayName: r.displayName,
        joinedAt: r.joinedAt.toISOString(),
        addedBy: r.addedBy,
      }));
    },

    async addOrgMember(orgId, userId, actorId) {
      await createRbacService(repo).changeMembership(
        { mode: "add", userIds: [userId], targetOrgId: orgId, expectedVersion: await repo.getVersion() },
        actorId,
      );
    },
    async removeOrgMember(orgId, userId, actorId) {
      await createRbacService(repo).changeMembership(
        { mode: "remove", userIds: [userId], sourceOrgId: orgId, expectedVersion: await repo.getVersion() },
        actorId,
      );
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

  function toRequestSummary(
    row: {
      impact?: RbacChangeSetPreview | null;
      id: number;
      authorId: string;
      authorName: string | null;
      status: string;
      baseVersion: number;
      reason: string;
      reviewedBy: string | null;
      reviewedAt: Date | null;
      reviewReason: string | null;
      createdAt: Date;
      updatedAt: Date;
      itemCount: number;
    },
    itemCount: number,
  ): RbacChangeRequestSummary {
    return {
      id: row.id,
      authorId: row.authorId,
      authorName: row.authorName,
      status: row.status as RbacChangeRequestStatus,
      baseVersion: row.baseVersion,
      reason: row.reason,
      reviewedBy: row.reviewedBy,
      reviewedAt: row.reviewedAt?.toISOString() ?? null,
      reviewReason: row.reviewReason,
      itemCount,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      impact: row.impact
        ? {
            affectedUsers: row.impact.affectedUsers,
            addedPermissionIds: row.impact.addedPermissionIds,
            removedPermissionIds: row.impact.removedPermissionIds,
          }
        : null,
    };
  }

  function parseChangeItems(
    items: { type: string; payload: unknown }[],
    baseVersion: number,
    reason: string,
  ): RbacChangeSet {
    const payloads = (type: string) => items.filter((item) => item.type === type).map((item) => item.payload);
    const known = [
      "create_role",
      "create_permission",
      "grant",
      "revoke",
      "rule_create",
      "rule_update",
      "rule_disable",
      "assign",
      "unassign",
    ];
    if (items.some((item) => !known.includes(item.type))) throw AppError.validation("Unsupported change item");
    const normalizeRule = (value: unknown) =>
      value && typeof value === "object" ? { includeChildren: true, enabled: true, ...value } : value;
    const result = rbacChangeSetSchema.safeParse({
      baseVersion,
      reason,
      createdRoles: payloads("create_role"),
      createdPermissions: payloads("create_permission"),
      rolePermissions: { grant: payloads("grant"), revoke: payloads("revoke") },
      rules: {
        create: payloads("rule_create").map(normalizeRule),
        update: payloads("rule_update").map(normalizeRule),
        disable: payloads("rule_disable").map((value) =>
          value && typeof value === "object" && "ruleId" in value ? value.ruleId : null,
        ),
      },
      manualGrants: { assign: payloads("assign"), unassign: payloads("unassign") },
    });
    if (!result.success) throw AppError.validation("Request contains invalid changes; submit a new draft");
    return result.data;
  }

  async function validateChangeSet(tx: RbacRepository, changes: RbacChangeSet): Promise<void> {
    const roles = await tx.listRoles();
    const available = new Map(roles.map((role) => [role.id, role]));
    for (const role of changes.createdRoles ?? []) {
      if (["admin", "user"].includes(role.id)) throw AppError.forbidden("Reserved role identity");
      if (available.has(role.id) || [...available.values()].some((item) => item.name === role.name))
        throw AppError.conflict("Role already exists");
      available.set(role.id, { ...role, status: "active", isSystem: false, updatedAt: new Date() });
    }
    const changedRoles = new Set(
      [...(changes.rolePermissions?.grant ?? []), ...(changes.rolePermissions?.revoke ?? [])].map(
        (item) => item.roleId,
      ),
    );
    for (const id of changedRoles) {
      const role = available.get(id);
      if (!role || role.status !== "active") throw AppError.notFound("Active role not found");
      if (role.isSystem) throw AppError.forbidden("System roles are protected");
      const current = roles.some((item) => item.id === id) ? await tx.listPermissionsForRole(id) : [];
      const keys = [
        ...new Set([
          ...current,
          ...(changes.rolePermissions?.grant ?? [])
            .filter((item) => item.roleId === id)
            .map((item) => item.permissionId),
        ]),
      ].filter(
        (key) =>
          !(changes.rolePermissions?.revoke ?? []).some((item) => item.roleId === id && item.permissionId === key),
      );
      if (
        keys.some((key) => !allCatalogKeys.includes(key)) ||
        expandAdminPermissions(keys).some((key) => !keys.includes(key))
      )
        throw AppError.validation("Unknown permission or missing prerequisites");
    }
    for (const grant of [...(changes.manualGrants?.assign ?? []), ...(changes.manualGrants?.unassign ?? [])]) {
      const role = available.get(grant.roleId);
      if (!role || role.status !== "active") throw AppError.notFound("Active role not found");
      if (role.id === "admin") throw AppError.forbidden("Protected administrator identity");
      const user = await tx.findUserSummary(grant.userId);
      if (!user || user.status !== "active") throw AppError.notFound("Active member not found");
    }
    for (const grant of changes.manualGrants?.assign ?? []) {
      if (grant.expiresAt && new Date(grant.expiresAt).getTime() <= Date.now())
        throw AppError.validation("Expiry must be in the future");
    }
    for (const rule of [...(changes.rules?.create ?? []), ...(changes.rules?.update ?? [])]) {
      if (!available.has(rule.roleId) || !(await tx.findOrgById(rule.orgId)))
        throw AppError.notFound("Rule organization or role not found");
      if (rule.roleId === "admin") throw AppError.forbidden("Rules cannot grant the administrator identity");
    }
  }

  async function applyChangeItem(tx: RbacRepository, type: string, payload: unknown, actorId: string): Promise<void> {
    const p = payload as Record<string, unknown>;
    if (["grant", "revoke", "assign", "unassign"].includes(type)) {
      const role = await tx.findRoleById(String(p.roleId));
      if (!role) throw AppError.notFound("Role not found");
      if ((["grant", "revoke"].includes(type) && role.isSystem) || role.id === "admin")
        throw AppError.forbidden("Protected role");
      if (["assign", "unassign"].includes(type) && !(await tx.findUserSummary(String(p.userId))))
        throw AppError.notFound("Member not found");
    }
    switch (type) {
      case "create_role":
        if (["admin", "user"].includes(String(p.id))) throw AppError.forbidden("Reserved role");
        await tx.createRole({
          id: String(p.id),
          name: String(p.name),
          description: String(p.description ?? ""),
          purpose: String(p.purpose ?? ""),
          translations: p.translations as RbacRoleTranslations | undefined,
        });
        break;
      case "create_permission":
        throw AppError.forbidden("Permission catalog is application-owned");
      case "grant": {
        const roleId = String(p.roleId),
          permId = String(p.permissionId);
        const current = await tx.listPermissionsForRole(roleId);
        if (!current.includes(permId)) await tx.setRolePermissions(roleId, [...current, permId]);
        break;
      }
      case "revoke": {
        const roleId = String(p.roleId),
          permId = String(p.permissionId);
        const current = await tx.listPermissionsForRole(roleId);
        await tx.setRolePermissions(
          roleId,
          current.filter((k) => k !== permId),
        );
        break;
      }
      case "rule_create":
      case "rule_update": {
        await tx.upsertRule({
          id: p.id ? String(p.id) : crypto.randomUUID(),
          name: String(p.name),
          orgId: String(p.orgId),
          includeChildren: Boolean(p.includeChildren ?? true),
          roleId: String(p.roleId),
          enabled: Boolean(p.enabled ?? true),
          excludedUserIds: (p.excludedUserIds as string[]) ?? [],
        });
        break;
      }
      case "rule_disable":
        await tx.disableRule(String(p.ruleId));
        break;
      case "assign":
        if (p.expiresAt && new Date(String(p.expiresAt)).getTime() <= Date.now())
          throw AppError.validation("Expiry must be in the future");
        await tx.grantRoleManual({
          userId: String(p.userId),
          roleId: String(p.roleId),
          grantedBy: actorId,
          expiresAt: p.expiresAt ? new Date(String(p.expiresAt)) : null,
          reason: "change request",
        });
        break;
      case "unassign":
        await tx.revokeRoleManual(String(p.userId), String(p.roleId));
        break;
      default:
        throw AppError.validation("Unsupported change item");
    }
  }
}
