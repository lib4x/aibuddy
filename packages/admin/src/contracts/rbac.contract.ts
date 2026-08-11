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

/**
 * Client contract for RBAC administration — the "角色与权限" admin surface.
 *
 * Two areas, aligned to one model (PermissionGroup = route → Permission = function):
 *  - Permissions tab: manage the catalog (groups + permissions).
 *  - Roles tab: compose permission keys into roles.
 *
 * Method names mirror the HTTP api module (`api/modules/rbac.ts`). Backend
 * enforcement (`h()`) and the `rbac_*` tables land in a later phase.
 */
export interface RbacClient {
  // ── Permission catalog (groups + functions) ──────────────────────────────
  /** Full catalog: groups with their permissions nested (drives both tabs). */
  listPermissionGroups(): Promise<PermissionGroupWithPermissions[]>;
  createPermissionGroup(input: NewPermissionGroup): Promise<PermissionGroup>;
  updatePermissionGroup(id: string, input: PermissionGroupUpdate): Promise<void>;
  deletePermissionGroup(id: string): Promise<void>;

  createPermission(input: NewPermission): Promise<Permission>;
  updatePermission(id: string, input: PermissionUpdate): Promise<void>;
  deletePermission(id: string): Promise<void>;

  // ── Roles ─────────────────────────────────────────────────────────────────
  listRoles(): Promise<Role[]>;
  createRole(input: NewRole): Promise<Role>;
  updateRole(id: string, input: RoleUpdate): Promise<void>;
  deleteRole(id: string): Promise<void>;
}
