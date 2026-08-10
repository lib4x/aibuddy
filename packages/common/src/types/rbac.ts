// ============================================================================
// RBAC — role-based access control
//
// Storage tables use the `rbac_` prefix as a grouping convention
// (rbac_role, rbac_user_role, rbac_permission_group, rbac_permission,
// rbac_role_permission). Domain entities here stay clean — `Role`,
// `Permission`, `PermissionGroup` — and are bridged to rows by mappers.
// Table name ≠ entity name on purpose.
//
// Model: PermissionGroup (a protected page / route) contains Permissions
// (functions / buttons inside it). A Role is a named set of permission keys.
// A user's effective permissions = union of the keys of their roles.
// ============================================================================

export type PermissionCategory = "access" | "ai" | "ops" | "content";

export const PERMISSION_CATEGORIES: PermissionCategory[] = ["access", "ai", "ops", "content"];

/** A protected page / route. Groups the functions (permissions) inside it. */
export interface PermissionGroup {
  /** Stable key prefix, e.g. "users" — permission keys read `${id}:${action}`. */
  id: string;
  name: string;
  /** The route this group protects, e.g. "/admin/users". */
  route: string;
  category: PermissionCategory;
  description: string | null;
  /** Optional caution note surfaced in the UI, e.g. "等同超管". */
  warn: string | null;
  sort: number;
}

/** An atomic permission = one function / button within a group. */
export interface Permission {
  id: string;
  groupId: string;
  /** The identifier guards check, e.g. "users:read". Immutable once created. */
  key: string;
  name: string;
  description: string | null;
  sort: number;
}

/** A group together with its functions — the catalog (permission-management) view. */
export interface PermissionGroupWithPermissions extends PermissionGroup {
  permissions: Permission[];
}

/** A role = a named set of permission keys, assignable to users. */
export interface Role {
  id: string;
  /** Machine key, e.g. "support". */
  name: string;
  displayName: string;
  description: string | null;
  /** Display ordering + privilege-escalation guard; not used for authorization itself. */
  level: number;
  /** Built-in roles (admin / user) cannot be deleted. */
  isBuiltin: boolean;
  /** How many users currently hold this role. */
  userCount: number;
  /** Function-level grants. Granting a whole group = all its permission keys. */
  permissionKeys: string[];
}

// ── inputs ──────────────────────────────────────────────────────────────────

export interface NewPermissionGroup {
  id: string;
  name: string;
  route: string;
  category: PermissionCategory;
  description?: string | null;
  warn?: string | null;
}

export interface PermissionGroupUpdate {
  name?: string;
  route?: string;
  category?: PermissionCategory;
  description?: string | null;
  warn?: string | null;
}

export interface NewPermission {
  groupId: string;
  /** Action suffix only or full key; service composes `${groupId}:${action}`. */
  key: string;
  name: string;
  description?: string | null;
}

export interface PermissionUpdate {
  name?: string;
  description?: string | null;
}

export interface NewRole {
  name: string;
  displayName: string;
  description?: string | null;
  level?: number;
  permissionKeys?: string[];
}

export interface RoleUpdate {
  displayName?: string;
  description?: string | null;
  level?: number;
  permissionKeys?: string[];
}
