import type {
  NewRole,
  PermissionGroupWithPermissions,
  RbacUserRoleView,
  Role,
  RoleUpdate,
} from "@aibuddy/common";

/**
 * Client contract for RBAC v2 administration.
 *
 * The permission catalog is application-owned (read-only via listPermissionGroups).
 * Roles and user-role grants are fully managed. Org tree and rules are Phase 3+.
 */
export interface RbacClient {
  // ── Permission catalog (read-only) ─────────────────────────────────────────
  /** Full catalog: groups with their permissions nested. Drives the Permissions tab. */
  listPermissionGroups(): Promise<PermissionGroupWithPermissions[]>;

  // ── Roles ──────────────────────────────────────────────────────────────────
  /** All roles with their permission ids and user counts. */
  listRoles(): Promise<Role[]>;
  /** Roles available for assignment — non-admin callers don't see the admin role. */
  listAssignableRoles(): Promise<Pick<Role, "id" | "name">[]>;
  createRole(input: NewRole): Promise<Role>;
  updateRole(id: string, input: RoleUpdate): Promise<void>;
  deleteRole(id: string): Promise<void>;

  // ── User role grants ────────────────────────────────────────────────────────
  /** Active role grants for a single user. */
  listUserRoles(userId: string): Promise<RbacUserRoleView[]>;
  /** Manually grant a role to a user (source = manual). */
  grantRole(userId: string, roleId: string, opts?: { expiresAt?: string; reason?: string }): Promise<void>;
  /** Revoke a manual role grant. */
  revokeRole(userId: string, roleId: string): Promise<void>;
}
