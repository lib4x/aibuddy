import { eq, inArray, sql } from "drizzle-orm";

import type {
  RbacPermissionGroupRow,
  RbacPermissionRow,
  RbacRepository,
  RbacRoleRow,
} from "@aibuddy/backend";

import type { Database } from "@/db";
import { rbacPermission, rbacPermissionGroup, rbacRolePermission, role, userRole } from "@/db/schemas";

function toRoleRow(r: typeof role.$inferSelect): RbacRoleRow {
  return {
    id: r.id,
    name: r.name,
    displayName: r.displayName,
    description: r.description,
    level: r.level,
    isBuiltin: r.isBuiltin,
  };
}

function toGroupRow(r: typeof rbacPermissionGroup.$inferSelect): RbacPermissionGroupRow {
  return {
    id: r.id,
    name: r.name,
    route: r.route,
    category: r.category,
    description: r.description,
    warn: r.warn,
    sort: r.sort,
  };
}

function toPermissionRow(r: typeof rbacPermission.$inferSelect): RbacPermissionRow {
  return { id: r.id, groupId: r.groupId, key: r.key, name: r.name, description: r.description, sort: r.sort };
}

export function createRbacRepository(db: Database): RbacRepository {
  return {
    // ── groups ────────────────────────────────────────────────────────────
    async listGroups() {
      const rows = await db.query.rbacPermissionGroup.findMany();
      return rows.map(toGroupRow);
    },
    async createGroup(input) {
      const [row] = await db
        .insert(rbacPermissionGroup)
        .values({
          id: input.id,
          name: input.name,
          route: input.route,
          category: input.category,
          description: input.description,
          warn: input.warn,
        })
        .returning();
      return toGroupRow(row);
    },
    async updateGroup(id, patch) {
      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (patch.name !== undefined) updates.name = patch.name;
      if (patch.route !== undefined) updates.route = patch.route;
      if (patch.category !== undefined) updates.category = patch.category;
      if (patch.description !== undefined) updates.description = patch.description;
      if (patch.warn !== undefined) updates.warn = patch.warn;
      await db.update(rbacPermissionGroup).set(updates).where(eq(rbacPermissionGroup.id, id));
    },
    async deleteGroup(id) {
      await db.transaction(async (tx) => {
        const perms = await tx
          .select({ key: rbacPermission.key })
          .from(rbacPermission)
          .where(eq(rbacPermission.groupId, id));
        const keys = perms.map((p) => p.key);
        if (keys.length > 0) {
          await tx.delete(rbacRolePermission).where(inArray(rbacRolePermission.permissionKey, keys));
        }
        await tx.delete(rbacPermission).where(eq(rbacPermission.groupId, id));
        await tx.delete(rbacPermissionGroup).where(eq(rbacPermissionGroup.id, id));
      });
    },

    // ── permissions ─────────────────────────────────────────────────────────
    async listPermissions() {
      const rows = await db.query.rbacPermission.findMany();
      return rows.map(toPermissionRow);
    },
    async findPermissionByKey(key) {
      const row = await db.query.rbacPermission.findFirst({ where: eq(rbacPermission.key, key) });
      return row ? toPermissionRow(row) : null;
    },
    async createPermission(input) {
      const [row] = await db
        .insert(rbacPermission)
        .values({
          groupId: input.groupId,
          key: input.key,
          name: input.name,
          description: input.description,
          sort: input.sort,
        })
        .returning();
      return toPermissionRow(row);
    },
    async updatePermission(key, patch) {
      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (patch.name !== undefined) updates.name = patch.name;
      if (patch.description !== undefined) updates.description = patch.description;
      await db.update(rbacPermission).set(updates).where(eq(rbacPermission.key, key));
    },
    async deletePermission(key) {
      await db.transaction(async (tx) => {
        await tx.delete(rbacRolePermission).where(eq(rbacRolePermission.permissionKey, key));
        await tx.delete(rbacPermission).where(eq(rbacPermission.key, key));
      });
    },

    // ── roles ─────────────────────────────────────────────────────────────
    async listRoles() {
      const rows = await db.query.role.findMany();
      return rows.map(toRoleRow);
    },
    async findRoleById(id) {
      const row = await db.query.role.findFirst({ where: eq(role.id, id) });
      return row ? toRoleRow(row) : null;
    },
    async createRole(input) {
      const [row] = await db
        .insert(role)
        .values({
          name: input.name,
          displayName: input.displayName,
          description: input.description,
          level: input.level,
          isBuiltin: input.isBuiltin,
        })
        .returning();
      return toRoleRow(row);
    },
    async updateRole(id, patch) {
      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (patch.displayName !== undefined) updates.displayName = patch.displayName;
      if (patch.description !== undefined) updates.description = patch.description;
      if (patch.level !== undefined) updates.level = patch.level;
      await db.update(role).set(updates).where(eq(role.id, id));
    },
    async deleteRole(id) {
      await db.transaction(async (tx) => {
        await tx.delete(rbacRolePermission).where(eq(rbacRolePermission.roleId, id));
        await tx.delete(userRole).where(eq(userRole.roleId, id));
        await tx.delete(role).where(eq(role.id, id));
      });
    },

    // ── role ↔ permission grants ─────────────────────────────────────────────
    async listRolePermissions() {
      const rows = await db
        .select({ roleId: rbacRolePermission.roleId, permissionKey: rbacRolePermission.permissionKey })
        .from(rbacRolePermission);
      return rows;
    },
    async setRolePermissions(roleId, permissionKeys) {
      const unique = [...new Set(permissionKeys)];
      await db.transaction(async (tx) => {
        await tx.delete(rbacRolePermission).where(eq(rbacRolePermission.roleId, roleId));
        if (unique.length > 0) {
          await tx.insert(rbacRolePermission).values(unique.map((permissionKey) => ({ roleId, permissionKey })));
        }
      });
    },

    // ── rollups ───────────────────────────────────────────────────────────
    async roleUserCounts() {
      const rows = await db
        .select({ roleId: userRole.roleId, count: sql<number>`count(*)::int` })
        .from(userRole)
        .groupBy(userRole.roleId);
      const out: Record<string, number> = {};
      for (const r of rows) out[r.roleId] = Number(r.count);
      return out;
    },
    async permissionKeysForUser(userId) {
      const roleRows = await db
        .select({ roleId: userRole.roleId })
        .from(userRole)
        .where(eq(userRole.userId, userId));
      const roleIds = roleRows.map((r) => r.roleId);
      if (roleIds.length === 0) return [];
      const grants = await db
        .select({ key: rbacRolePermission.permissionKey })
        .from(rbacRolePermission)
        .where(inArray(rbacRolePermission.roleId, roleIds));
      return [...new Set(grants.map((g) => g.key))];
    },
  };
}
