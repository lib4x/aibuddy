import type {
  NewPermission,
  NewPermissionGroup,
  NewRole,
  Permission,
  PermissionCategory,
  PermissionGroup,
  PermissionGroupWithPermissions,
  PermissionGroupUpdate,
  PermissionUpdate,
  Role,
  RoleUpdate,
} from "@aibuddy/common";

import { AppError } from "@aibuddy/errors";
import { getLogger } from "@aibuddy/logger";
import type {
  RbacPermissionGroupRow,
  RbacPermissionRow,
  RbacRepository,
  RbacRoleRow,
} from "../repositories/rbac-repository";

const log = getLogger("rbac-service");

const DEFAULT_ROLE_LEVEL = 10;

function toGroup(row: RbacPermissionGroupRow): PermissionGroup {
  return {
    id: row.id,
    name: row.name,
    route: row.route,
    category: row.category as PermissionCategory,
    description: row.description,
    warn: row.warn,
    sort: row.sort,
  };
}

function toPermission(row: RbacPermissionRow): Permission {
  return {
    id: row.id,
    groupId: row.groupId,
    key: row.key,
    name: row.name,
    description: row.description,
    sort: row.sort,
  };
}

function toRole(row: RbacRoleRow, userCount: number, permissionKeys: string[]): Role {
  return {
    id: row.id,
    name: row.name,
    displayName: row.displayName ?? row.name,
    description: row.description,
    level: row.level,
    isBuiltin: row.isBuiltin,
    userCount,
    permissionKeys,
  };
}

/**
 * RBAC administration — the catalog (groups → permissions) and roles.
 * Assembles DB rows into domain objects and enforces integrity the DB's
 * missing FKs would otherwise provide (cascades live in the repository).
 *
 * Public contract authored first; `createRbacService` must satisfy it.
 */
export interface RbacService {
  // ── catalog ──
  listPermissionGroups(): Promise<PermissionGroupWithPermissions[]>;
  createPermissionGroup(input: NewPermissionGroup): Promise<PermissionGroup>;
  updatePermissionGroup(id: string, input: PermissionGroupUpdate): Promise<void>;
  deletePermissionGroup(id: string): Promise<void>;
  createPermission(input: NewPermission): Promise<Permission>;
  updatePermission(key: string, input: PermissionUpdate): Promise<void>;
  deletePermission(key: string): Promise<void>;

  // ── roles ──
  listRoles(): Promise<Role[]>;
  createRole(input: NewRole): Promise<Role>;
  updateRole(id: string, input: RoleUpdate): Promise<void>;
  deleteRole(id: string): Promise<void>;

  // ── enforcement helper ──
  /** Effective permission keys for a user (union across their roles). */
  getUserPermissions(userId: string): Promise<string[]>;
}

export function createRbacService(repo: RbacRepository): RbacService {
  return {
    // ── catalog ────────────────────────────────────────────────────────────
    async listPermissionGroups(): Promise<PermissionGroupWithPermissions[]> {
      const [groups, permissions] = await Promise.all([repo.listGroups(), repo.listPermissions()]);
      const byGroup = new Map<string, Permission[]>();
      for (const p of permissions) {
        const list = byGroup.get(p.groupId) ?? [];
        list.push(toPermission(p));
        byGroup.set(p.groupId, list);
      }
      return groups
        .slice()
        .sort((a, b) => a.sort - b.sort)
        .map((g) => ({
          ...toGroup(g),
          permissions: (byGroup.get(g.id) ?? []).sort((a, b) => a.sort - b.sort),
        }));
    },

    async createPermissionGroup(input: NewPermissionGroup): Promise<PermissionGroup> {
      const groups = await repo.listGroups();
      if (groups.some((g) => g.id === input.id)) {
        throw AppError.conflict(`Permission group "${input.id}" already exists`);
      }
      const row = await repo.createGroup({
        id: input.id,
        name: input.name,
        route: input.route,
        category: input.category,
        description: input.description ?? null,
        warn: input.warn ?? null,
      });
      log.info("rbac.group.created", { groupId: input.id });
      return toGroup(row);
    },

    async updatePermissionGroup(id: string, input: PermissionGroupUpdate): Promise<void> {
      // Pass description/warn through as-is: undefined = leave unchanged, null = clear.
      await repo.updateGroup(id, {
        name: input.name,
        route: input.route,
        category: input.category,
        description: input.description,
        warn: input.warn,
      });
      log.info("rbac.group.updated", { groupId: id });
    },

    async deletePermissionGroup(id: string): Promise<void> {
      await repo.deleteGroup(id);
      log.info("rbac.group.deleted", { groupId: id });
    },

    async createPermission(input: NewPermission): Promise<Permission> {
      const key = input.key.includes(":") ? input.key : `${input.groupId}:${input.key}`;
      const existing = await repo.findPermissionByKey(key);
      if (existing) throw AppError.conflict(`Permission "${key}" already exists`);
      const siblings = (await repo.listPermissions()).filter((p) => p.groupId === input.groupId);
      const row = await repo.createPermission({
        groupId: input.groupId,
        key,
        name: input.name,
        description: input.description ?? null,
        sort: siblings.length,
      });
      log.info("rbac.permission.created", { key });
      return toPermission(row);
    },

    async updatePermission(key: string, input: PermissionUpdate): Promise<void> {
      const existing = await repo.findPermissionByKey(key);
      if (!existing) throw AppError.notFound(`Permission "${key}" not found`);
      await repo.updatePermission(key, { name: input.name, description: input.description });
      log.info("rbac.permission.updated", { key });
    },

    async deletePermission(key: string): Promise<void> {
      await repo.deletePermission(key);
      log.info("rbac.permission.deleted", { key });
    },

    // ── roles ───────────────────────────────────────────────────────────────
    async listRoles(): Promise<Role[]> {
      const [roles, grants, counts] = await Promise.all([
        repo.listRoles(),
        repo.listRolePermissions(),
        repo.roleUserCounts(),
      ]);
      const keysByRole = new Map<string, string[]>();
      for (const g of grants) {
        const list = keysByRole.get(g.roleId) ?? [];
        list.push(g.permissionKey);
        keysByRole.set(g.roleId, list);
      }
      return roles
        .slice()
        .sort((a, b) => b.level - a.level)
        .map((r) => toRole(r, counts[r.id] ?? 0, keysByRole.get(r.id) ?? []));
    },

    async createRole(input: NewRole): Promise<Role> {
      const row = await repo.createRole({
        name: input.name,
        displayName: input.displayName,
        description: input.description ?? null,
        level: input.level ?? DEFAULT_ROLE_LEVEL,
        isBuiltin: false,
      });
      const keys = input.permissionKeys ?? [];
      if (keys.length > 0) await repo.setRolePermissions(row.id, keys);
      log.info("rbac.role.created", { roleId: row.id, name: input.name });
      return toRole(row, 0, keys);
    },

    async updateRole(id: string, input: RoleUpdate): Promise<void> {
      const role = await repo.findRoleById(id);
      if (!role) throw AppError.notFound(`Role "${id}" not found`);
      await repo.updateRole(id, {
        displayName: input.displayName,
        description: input.description,
        level: input.level,
      });
      if (input.permissionKeys !== undefined) await repo.setRolePermissions(id, input.permissionKeys);
      log.info("rbac.role.updated", { roleId: id });
    },

    async deleteRole(id: string): Promise<void> {
      const role = await repo.findRoleById(id);
      if (!role) throw AppError.notFound(`Role "${id}" not found`);
      if (role.isBuiltin) throw AppError.forbidden("Built-in roles cannot be deleted");
      await repo.deleteRole(id);
      log.info("rbac.role.deleted", { roleId: id });
    },

    // ── enforcement helper ───────────────────────────────────────────────────
    /** Effective permission keys for a user (union across their roles). */
    async getUserPermissions(userId: string): Promise<string[]> {
      return repo.permissionKeysForUser(userId);
    },
  };
}
