import { and, count, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";

import type {
  RbacAuditEntryRow,
  RbacChangeItemRow,
  RbacChangeRequestRow,
  RbacDraftRow,
  RbacOrgRow,
  RbacPermissionRow,
  RbacRepository,
  RbacRolePermissionRow,
  RbacRoleRow,
  RbacRuleRow,
  RbacUserRoleRow,
  RbacUserSummaryRow,
} from "@aibuddy/core";

import type { Database } from "@/db";
import {
  rbacAuditLog,
  rbacChangeItem,
  rbacChangeRequest,
  rbacDraft,
  rbacOrg,
  rbacPermission,
  rbacRole,
  rbacRolePermission,
  rbacRule,
  rbacUserRole,
  rbacVersion,
  user,
} from "@/db/schemas";

// ── Mappers ──────────────────────────────────────────────────────────────────

type RoleDbRow = typeof rbacRole.$inferSelect;
type PermDbRow = typeof rbacPermission.$inferSelect;
type UserRoleDbRow = typeof rbacUserRole.$inferSelect;
type RuleDbRow = typeof rbacRule.$inferSelect;
type OrgDbRow = typeof rbacOrg.$inferSelect;

function toOrgRow(r: OrgDbRow): RbacOrgRow {
  return { id: r.id, name: r.name, parentId: r.parentId ?? null, path: r.path, sort: r.sort ?? 0 };
}

function toRoleRow(r: RoleDbRow): RbacRoleRow {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    status: r.status,
    isSystem: r.isSystem,
    updatedAt: r.updatedAt,
  };
}

function toPermRow(r: PermDbRow): RbacPermissionRow {
  return { id: r.id, name: r.name, module: r.module, riskLevel: r.riskLevel };
}

function toUserRoleRow(r: UserRoleDbRow): RbacUserRoleRow {
  return {
    id: r.id,
    userId: r.userId,
    roleId: r.roleId,
    source: r.source,
    ruleId: r.ruleId ?? null,
    expiresAt: r.expiresAt ?? null,
    reason: r.reason ?? null,
    grantedBy: r.grantedBy ?? null,
    grantedAt: r.grantedAt,
    reviewStatus: r.reviewStatus,
  };
}

function toRuleRow(r: RuleDbRow): RbacRuleRow {
  return {
    id: r.id,
    name: r.name,
    orgId: r.orgId,
    includeChildren: r.includeChildren,
    roleId: r.roleId,
    enabled: r.enabled,
    excludedUserIds: (r.excludedUserIds as string[]) ?? [],
  };
}

// ── Non-expired condition ─────────────────────────────────────────────────────

function notExpired(t: typeof rbacUserRole) {
  return or(isNull(t.expiresAt), sql`${t.expiresAt} > now()`);
}

// ── Repository factory ────────────────────────────────────────────────────────

export function createRbacRepository(db: Database): RbacRepository {
  return {
    // ── Roles ──────────────────────────────────────────────────────────────
    async listRoles() {
      const rows = await db.select().from(rbacRole).orderBy(rbacRole.id);
      return rows.map(toRoleRow);
    },
    async findRoleById(id) {
      const row = await db.query.rbacRole.findFirst({ where: eq(rbacRole.id, id) });
      return row ? toRoleRow(row) : null;
    },
    async createRole(input) {
      const [row] = await db
        .insert(rbacRole)
        .values({ id: input.id, name: input.name, description: input.description, isSystem: input.isSystem ?? false })
        .returning();
      return toRoleRow(row);
    },
    async updateRole(id, patch) {
      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (patch.name !== undefined) updates.name = patch.name;
      if (patch.description !== undefined) updates.description = patch.description;
      if (patch.status !== undefined) updates.status = patch.status;
      await db.update(rbacRole).set(updates).where(eq(rbacRole.id, id));
    },
    async deleteRole(id) {
      return db.transaction(async (tx) => {
        const [target] = await tx.select().from(rbacRole).where(eq(rbacRole.id, id)).for("update");
        if (!target || target.isSystem) return false;
        const [member] = await tx
          .select({ userId: rbacUserRole.userId })
          .from(rbacUserRole)
          .where(and(eq(rbacUserRole.roleId, id), notExpired(rbacUserRole)))
          .limit(1);
        if (member) return false;
        await tx.delete(rbacRolePermission).where(eq(rbacRolePermission.roleId, id));
        await tx.delete(rbacRole).where(eq(rbacRole.id, id));
        return true;
      });
    },

    // ── Permissions ────────────────────────────────────────────────────────
    async listPermissions() {
      const rows = await db.select().from(rbacPermission);
      return rows.map(toPermRow);
    },
    async upsertPermissions(permissions) {
      if (!permissions.length) return;
      await db
        .insert(rbacPermission)
        .values(permissions.map((p) => ({ id: p.id, name: p.name, module: p.module, riskLevel: p.riskLevel })))
        .onConflictDoUpdate({
          target: rbacPermission.id,
          set: { name: sql`excluded.name`, riskLevel: sql`excluded.risk_level` },
        });
    },

    // ── Role ↔ permission grants ───────────────────────────────────────────
    async listRolePermissions(): Promise<RbacRolePermissionRow[]> {
      const rows = await db.select({ roleId: rbacRolePermission.roleId, permissionId: rbacRolePermission.permissionId })
        .from(rbacRolePermission);
      return rows;
    },
    async listPermissionsForRole(roleId) {
      const rows = await db
        .select({ permissionId: rbacRolePermission.permissionId })
        .from(rbacRolePermission)
        .where(eq(rbacRolePermission.roleId, roleId));
      return rows.map((r) => r.permissionId);
    },
    async setRolePermissions(roleId, permissionIds) {
      const unique = [...new Set(permissionIds)];
      await db.transaction(async (tx) => {
        await tx.delete(rbacRolePermission).where(eq(rbacRolePermission.roleId, roleId));
        if (unique.length > 0) {
          await tx.insert(rbacRolePermission).values(unique.map((permissionId) => ({ roleId, permissionId })));
        }
      });
    },

    // ── User roles ─────────────────────────────────────────────────────────
    async listUserRoles(userId) {
      const rows = await db
        .select()
        .from(rbacUserRole)
        .where(and(eq(rbacUserRole.userId, userId), notExpired(rbacUserRole)));
      return rows.map(toUserRoleRow);
    },
    async getAllUserRoles() {
      const rows = await db.select().from(rbacUserRole).where(notExpired(rbacUserRole));
      return rows.map(toUserRoleRow);
    },
    async grantRoleManual(input) {
      await db
        .insert(rbacUserRole)
        .values({
          userId: input.userId,
          roleId: input.roleId,
          source: "manual",
          grantedBy: input.grantedBy ?? null,
          expiresAt: input.expiresAt ?? null,
          reason: input.reason ?? null,
        })
        .onConflictDoNothing();
    },
    async revokeRoleManual(userId, roleId) {
      await db
        .delete(rbacUserRole)
        .where(and(eq(rbacUserRole.userId, userId), eq(rbacUserRole.roleId, roleId), eq(rbacUserRole.source, "manual")));
    },
    async grantRoleByRule(userId, roleId, ruleId) {
      await db
        .insert(rbacUserRole)
        .values({ userId, roleId, source: "rule", ruleId })
        .onConflictDoNothing();
    },
    async revokeRolesByRule(ruleId) {
      const rows = await db
        .delete(rbacUserRole)
        .where(and(eq(rbacUserRole.source, "rule"), eq(rbacUserRole.ruleId, ruleId)))
        .returning({ id: rbacUserRole.id });
      return rows.length;
    },
    async revokeAllUserRoles(userId) {
      const rows = await db
        .delete(rbacUserRole)
        .where(eq(rbacUserRole.userId, userId))
        .returning({ id: rbacUserRole.id });
      return rows.length;
    },
    async markManualGrantsNeedsReview(userId) {
      await db
        .update(rbacUserRole)
        .set({ reviewStatus: "needs_review" })
        .where(and(eq(rbacUserRole.userId, userId), eq(rbacUserRole.source, "manual")));
    },
    async expireManualGrants(now) {
      const rows = await db
        .delete(rbacUserRole)
        .where(and(eq(rbacUserRole.source, "manual"), sql`${rbacUserRole.expiresAt} <= ${now}`))
        .returning({ id: rbacUserRole.id });
      return rows.length;
    },

    // ── Auth enforcement ───────────────────────────────────────────────────
    async getEffectivePermissions(userId) {
      // Check if admin first (shortcut)
      const roleIds = await this.getUserRoleIds(userId);
      if (roleIds.includes("admin")) return ["*:*"];
      if (!roleIds.length) return [];
      const rows = await db
        .select({ permissionId: rbacRolePermission.permissionId })
        .from(rbacRolePermission)
        .where(inArray(rbacRolePermission.roleId, roleIds));
      return [...new Set(rows.map((r) => r.permissionId))];
    },
    async getUserRoleIds(userId) {
      const rows = await db
        .select({ roleId: rbacUserRole.roleId })
        .from(rbacUserRole)
        .where(and(eq(rbacUserRole.userId, userId), notExpired(rbacUserRole)));
      return rows.map((r) => r.roleId);
    },

    // ── Orgs ───────────────────────────────────────────────────────────────
    async listOrgs() {
      const rows = await db.select().from(rbacOrg).orderBy(rbacOrg.sort, rbacOrg.id);
      return rows.map(toOrgRow);
    },
    async findOrgById(id) {
      const row = await db.query.rbacOrg.findFirst({ where: eq(rbacOrg.id, id) });
      return row ? toOrgRow(row) : null;
    },
    async createOrg(input) {
      // Compute path: parent.path + id + "/"
      let path = `/${input.id}/`;
      if (input.parentId) {
        const parent = await db.query.rbacOrg.findFirst({ where: eq(rbacOrg.id, input.parentId) });
        if (parent) path = `${parent.path}${input.id}/`;
      }
      const [row] = await db
        .insert(rbacOrg)
        .values({ id: input.id, name: input.name, parentId: input.parentId ?? null, path, sort: input.sort ?? 0 })
        .returning();
      return toOrgRow(row);
    },
    async updateOrg(id, patch) {
      const updates: Record<string, unknown> = {};
      if (patch.name !== undefined) updates.name = patch.name;
      if (patch.parentId !== undefined) updates.parentId = patch.parentId;
      if (patch.sort !== undefined) updates.sort = patch.sort;
      if (Object.keys(updates).length) await db.update(rbacOrg).set(updates).where(eq(rbacOrg.id, id));
    },
    async deleteOrg(id) {
      // Refuse if has children or has members (users with this orgId)
      const [child] = await db.select({ id: rbacOrg.id }).from(rbacOrg).where(eq(rbacOrg.parentId, id)).limit(1);
      if (child) return false;
      const [member] = await db.select({ id: user.id }).from(user).where(eq(user.orgId, id)).limit(1);
      if (member) return false;
      await db.delete(rbacOrg).where(eq(rbacOrg.id, id));
      return true;
    },

    // ── Rules ──────────────────────────────────────────────────────────────
    async listRules() {
      const rows = await db.select().from(rbacRule);
      return rows.map(toRuleRow);
    },
    async findRuleById(id) {
      const row = await db.query.rbacRule.findFirst({ where: eq(rbacRule.id, id) });
      return row ? toRuleRow(row) : null;
    },
    async upsertRule(rule) {
      await db
        .insert(rbacRule)
        .values({
          id: rule.id,
          name: rule.name,
          orgId: rule.orgId,
          includeChildren: rule.includeChildren,
          roleId: rule.roleId,
          enabled: rule.enabled,
          excludedUserIds: rule.excludedUserIds,
        })
        .onConflictDoUpdate({
          target: rbacRule.id,
          set: {
            name: sql`excluded.name`,
            orgId: sql`excluded.org_id`,
            includeChildren: sql`excluded.include_children`,
            roleId: sql`excluded.role_id`,
            enabled: sql`excluded.enabled`,
            excludedUserIds: sql`excluded.excluded_user_ids`,
          },
        });
    },
    async disableRule(ruleId) {
      await db.update(rbacRule).set({ enabled: false }).where(eq(rbacRule.id, ruleId));
    },
    async deleteRule(id) {
      await db.delete(rbacRule).where(eq(rbacRule.id, id));
    },

    // ── Users ──────────────────────────────────────────────────────────────
    async listUserSummaries(): Promise<RbacUserSummaryRow[]> {
      const rows = await db
        .select({ id: user.id, name: user.name, orgId: user.orgId, status: user.rbacStatus })
        .from(user);
      return rows.map((r) => ({ id: r.id, name: r.name, orgId: r.orgId ?? null, status: r.status }));
    },
    async findUserSummary(userId): Promise<RbacUserSummaryRow | null> {
      const row = await db
        .select({ id: user.id, name: user.name, orgId: user.orgId, status: user.rbacStatus })
        .from(user)
        .where(eq(user.id, userId))
        .limit(1)
        .then((rows) => rows[0]);
      return row ? { id: row.id, name: row.name, orgId: row.orgId ?? null, status: row.status } : null;
    },

    // ── Rollups ────────────────────────────────────────────────────────────
    async roleUserCounts() {
      const rows = await db
        .select({ roleId: rbacUserRole.roleId, cnt: count() })
        .from(rbacUserRole)
        .where(notExpired(rbacUserRole))
        .groupBy(rbacUserRole.roleId);
      const out: Record<string, number> = {};
      for (const r of rows) out[r.roleId] = Number(r.cnt);
      return out;
    },

    // ── Version ────────────────────────────────────────────────────────────
    async getVersion() {
      const [row] = await db.select({ version: rbacVersion.version }).from(rbacVersion).where(eq(rbacVersion.id, 1));
      return row?.version ?? 0;
    },
    async bumpVersion() {
      const [row] = await db
        .update(rbacVersion)
        .set({ version: sql`version + 1` })
        .where(eq(rbacVersion.id, 1))
        .returning({ version: rbacVersion.version });
      return row?.version ?? 0;
    },

    // ── Draft ──────────────────────────────────────────────────────────────
    async getDraft(userId): Promise<RbacDraftRow | null> {
      const row = await db.query.rbacDraft.findFirst({ where: eq(rbacDraft.userId, userId) });
      if (!row) return null;
      return { userId: row.userId, draft: row.draft, baseVersion: Number(row.baseVersion), updatedAt: row.updatedAt };
    },
    async upsertDraft(userId, draft, baseVersion) {
      await db
        .insert(rbacDraft)
        .values({ userId, draft, baseVersion })
        .onConflictDoUpdate({ target: rbacDraft.userId, set: { draft, baseVersion, updatedAt: new Date() } });
    },
    async deleteDraft(userId) {
      await db.delete(rbacDraft).where(eq(rbacDraft.userId, userId));
    },

    // ── Change requests ─────────────────────────────────────────────────────
    async createChangeRequest(input): Promise<RbacChangeRequestRow> {
      const [row] = await db
        .insert(rbacChangeRequest)
        .values({ authorId: input.authorId, baseVersion: input.baseVersion, reason: input.reason, notifyUsers: input.notifyUsers })
        .returning();
      return { id: row.id, authorId: row.authorId, authorName: null, status: row.status, baseVersion: Number(row.baseVersion), reason: row.reason, notifyUsers: row.notifyUsers, approverGroup: row.approverGroup ?? null, itemCount: 0, createdAt: row.createdAt, updatedAt: row.updatedAt };
    },
    async createChangeItems(items) {
      if (!items.length) return;
      await db.insert(rbacChangeItem).values(items.map((i) => ({ requestId: i.requestId, type: i.type, payload: i.payload })));
    },
    async listChangeRequests(params): Promise<{ items: RbacChangeRequestRow[]; total: number }> {
      const conditions = [];
      if (params.status) conditions.push(eq(rbacChangeRequest.status, params.status));
      const where = conditions.length ? and(...conditions) : undefined;
      const offset = (params.page - 1) * params.pageSize;

      const [totalRows, rows] = await Promise.all([
        db.select({ total: count() }).from(rbacChangeRequest).where(where),
        db
          .select({
            id: rbacChangeRequest.id,
            authorId: rbacChangeRequest.authorId,
            authorName: user.name,
            status: rbacChangeRequest.status,
            baseVersion: rbacChangeRequest.baseVersion,
            reason: rbacChangeRequest.reason,
            notifyUsers: rbacChangeRequest.notifyUsers,
            approverGroup: rbacChangeRequest.approverGroup,
            itemCount: sql<number>`(select count(*) from rbac_change_item where request_id = ${rbacChangeRequest.id})`,
            createdAt: rbacChangeRequest.createdAt,
            updatedAt: rbacChangeRequest.updatedAt,
          })
          .from(rbacChangeRequest)
          .leftJoin(user, eq(rbacChangeRequest.authorId, user.id))
          .where(where)
          .orderBy(desc(rbacChangeRequest.id))
          .limit(params.pageSize)
          .offset(offset),
      ]);

      return {
        total: Number(totalRows[0]?.total ?? 0),
        items: rows.map((r) => ({ ...r, authorName: r.authorName ?? null, approverGroup: r.approverGroup ?? null, baseVersion: Number(r.baseVersion), itemCount: Number(r.itemCount) })),
      };
    },
    async getChangeRequestWithItems(id): Promise<{ request: RbacChangeRequestRow; items: RbacChangeItemRow[] } | null> {
      const [requestRow] = await db
        .select({
          id: rbacChangeRequest.id,
          authorId: rbacChangeRequest.authorId,
          authorName: user.name,
          status: rbacChangeRequest.status,
          baseVersion: rbacChangeRequest.baseVersion,
          reason: rbacChangeRequest.reason,
          notifyUsers: rbacChangeRequest.notifyUsers,
          approverGroup: rbacChangeRequest.approverGroup,
          createdAt: rbacChangeRequest.createdAt,
          updatedAt: rbacChangeRequest.updatedAt,
        })
        .from(rbacChangeRequest)
        .leftJoin(user, eq(rbacChangeRequest.authorId, user.id))
        .where(eq(rbacChangeRequest.id, id));
      if (!requestRow) return null;

      const itemRows = await db.select().from(rbacChangeItem).where(eq(rbacChangeItem.requestId, id)).orderBy(rbacChangeItem.id);
      const items: RbacChangeItemRow[] = itemRows.map((r) => ({ id: r.id, requestId: r.requestId, type: r.type, payload: r.payload, status: r.status }));

      return {
        request: { ...requestRow, authorName: requestRow.authorName ?? null, approverGroup: requestRow.approverGroup ?? null, baseVersion: Number(requestRow.baseVersion), itemCount: items.length },
        items,
      };
    },
    async updateChangeRequestStatus(id, status) {
      await db.update(rbacChangeRequest).set({ status, updatedAt: new Date() }).where(eq(rbacChangeRequest.id, id));
    },

    // ── Audit log ──────────────────────────────────────────────────────────
    async writeAuditLog(entry) {
      await db.insert(rbacAuditLog).values({
        actorId: entry.actorId,
        action: entry.action,
        targetType: entry.targetType,
        targetId: entry.targetId,
        before: entry.before ?? null,
        after: entry.after ?? null,
      });
    },

    async queryAuditLog(params): Promise<{ items: RbacAuditEntryRow[]; total: number }> {
      const conditions = [];
      if (params.actorId) conditions.push(eq(rbacAuditLog.actorId, params.actorId));
      if (params.targetType) conditions.push(eq(rbacAuditLog.targetType, params.targetType));
      const where = conditions.length > 0 ? and(...conditions) : undefined;
      const offset = (params.page - 1) * params.pageSize;

      const [totalRows, rows] = await Promise.all([
        db.select({ total: count() }).from(rbacAuditLog).where(where),
        db
          .select({
            id: rbacAuditLog.id,
            actorId: rbacAuditLog.actorId,
            actorName: user.name,
            action: rbacAuditLog.action,
            targetType: rbacAuditLog.targetType,
            targetId: rbacAuditLog.targetId,
            before: rbacAuditLog.before,
            after: rbacAuditLog.after,
            at: rbacAuditLog.at,
          })
          .from(rbacAuditLog)
          .leftJoin(user, eq(rbacAuditLog.actorId, user.id))
          .where(where)
          .orderBy(desc(rbacAuditLog.id))
          .limit(params.pageSize)
          .offset(offset),
      ]);

      return {
        total: Number(totalRows[0]?.total ?? 0),
        items: rows.map((r) => ({
          id: r.id,
          actorId: r.actorId,
          actorName: r.actorName ?? null,
          action: r.action,
          targetType: r.targetType,
          targetId: r.targetId,
          before: r.before,
          after: r.after,
          at: r.at,
        })),
      };
    },
  };
}
