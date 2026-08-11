// RBAC data access. Row types are the DB shape; the service assembles them into
// the domain objects (Role / PermissionGroupWithPermissions). No FK in the DB —
// delete cascades are done transactionally inside the repository implementation.

export interface RbacRoleRow {
  id: string;
  name: string;
  displayName: string | null;
  description: string | null;
  level: number;
  isBuiltin: boolean;
}

export interface RbacPermissionGroupRow {
  id: string;
  name: string;
  route: string;
  category: string;
  description: string | null;
  warn: string | null;
  sort: number;
}

export interface RbacPermissionRow {
  id: string;
  groupId: string;
  key: string;
  name: string;
  description: string | null;
  sort: number;
}

export interface RbacRepository {
  // ── permission groups (routes) ────────────────────────────────────────────
  listGroups(): Promise<RbacPermissionGroupRow[]>;
  createGroup(input: {
    id: string;
    name: string;
    route: string;
    category: string;
    description: string | null;
    warn: string | null;
  }): Promise<RbacPermissionGroupRow>;
  updateGroup(
    id: string,
    patch: { name?: string; route?: string; category?: string; description?: string | null; warn?: string | null },
  ): Promise<void>;
  /** Removes the group + its permissions + any role grants for those keys (one transaction). */
  deleteGroup(id: string): Promise<void>;

  // ── permissions (functions) ─────────────────────────────────────────────────
  listPermissions(): Promise<RbacPermissionRow[]>;
  findPermissionByKey(key: string): Promise<RbacPermissionRow | null>;
  createPermission(input: {
    groupId: string;
    key: string;
    name: string;
    description: string | null;
    sort: number;
  }): Promise<RbacPermissionRow>;
  updatePermission(key: string, patch: { name?: string; description?: string | null }): Promise<void>;
  /** Removes the permission + any role grants for its key. */
  deletePermission(key: string): Promise<void>;

  // ── roles ────────────────────────────────────────────────────────────────────
  listRoles(): Promise<RbacRoleRow[]>;
  findRoleById(id: string): Promise<RbacRoleRow | null>;
  createRole(input: {
    name: string;
    displayName: string;
    description: string | null;
    level: number;
    isBuiltin: boolean;
  }): Promise<RbacRoleRow>;
  updateRole(id: string, patch: { displayName?: string; description?: string | null; level?: number }): Promise<void>;
  /** Removes the role + its permission grants + its user mappings. */
  deleteRole(id: string): Promise<void>;

  // ── role ↔ permission grants ───────────────────────────────────────────────
  listRolePermissions(): Promise<{ roleId: string; permissionKey: string }[]>;
  /** Replace the whole grant set for one role. */
  setRolePermissions(roleId: string, permissionKeys: string[]): Promise<void>;

  // ── rollups ────────────────────────────────────────────────────────────────
  /** roleId → number of users holding it (from user_role). */
  roleUserCounts(): Promise<Record<string, number>>;
  /** Effective permission keys for a user = union across their roles. */
  permissionKeysForUser(userId: string): Promise<string[]>;
}
