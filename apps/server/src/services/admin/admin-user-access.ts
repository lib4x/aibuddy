import { ADMIN_ACTION_BINDINGS, expandAdminPermissions, permissionMatches } from "@aibuddy/common";
import { AppError } from "@aibuddy/errors";

import type { AdminUserUpdate } from "@/repositories/admin-user-access-repository";

/** Field-level checks prevent a profile-edit grant from escalating into role/billing access. */
export function assertAdminUserUpdateAllowed(
  actor: { permissions: string[]; roles: string[] },
  targetRoles: string[],
  data: AdminUserUpdate,
): void {
  const require = (key: string) => {
    if (!permissionMatches(expandAdminPermissions(actor.permissions), key))
      throw AppError.forbidden("Insufficient permissions");
  };
  for (const action of ["users.update", "users.assignRoles", "billing.manage"] as const) {
    const rule = ADMIN_ACTION_BINDINGS[action];
    if (rule.fields.some((field) => data[field as keyof AdminUserUpdate] !== undefined)) require(rule.permission);
  }
  if (data.roles !== undefined) {
    if (!actor.roles.includes("admin") && (data.roles.includes("admin") || targetRoles.includes("admin"))) {
      throw AppError.forbidden("Only system administrators may change administrator membership");
    }
  }
}
