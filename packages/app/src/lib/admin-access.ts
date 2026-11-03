import { ADMIN_PERMISSION_CATALOG, adminPagePermissions, type User } from "@aibuddy/common";

import { hasAnyPermission, hasPermission, hasRole } from "./access";

export { adminPagePermissions };

export function adminEntry(user: User | null | undefined): string | null {
  if (hasRole(user, "admin")) return "/admin/users";
  return ADMIN_PERMISSION_CATALOG.find((g) => hasAnyPermission(user, adminPagePermissions(g.route)))?.route ?? null;
}

/** Returns the RBAC access center entry href when the user has rbac:read. */
export function accessEntry(user: User | null | undefined): string | null {
  if (!user) return null;
  if (hasRole(user, "admin") || hasPermission(user, "rbac:read")) return "/admin/access/overview";
  return null;
}
