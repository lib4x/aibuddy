import { ADMIN_PERMISSION_CATALOG, adminPagePermissions, type User } from "@aibuddy/common";

import { hasAnyPermission, hasRole } from "./access";

export { adminPagePermissions };
export function adminEntry(user: User | null | undefined): string | null {
  if (hasRole(user, "admin")) return "/admin/users";
  return ADMIN_PERMISSION_CATALOG.find((g) => hasAnyPermission(user, adminPagePermissions(g.route)))?.route ?? null;
}
