import { ADMIN_PERMISSION_CATALOG, ADMIN_SENSITIVE_PERMISSIONS } from "@aibuddy/common";

import type { RbacPermissionRow } from "../repositories/rbac-repository";

/** Application-owned metadata used by both runtime reads and the database mirror. */
export function getRbacPermissionCatalog(): RbacPermissionRow[] {
  const sensitive = new Set<string>(ADMIN_SENSITIVE_PERMISSIONS);
  return ADMIN_PERMISSION_CATALOG.flatMap((group) =>
    group.permissions.map((permission) => ({
      id: permission.key,
      name: permission.name,
      module: permission.key.split(":")[0],
      riskLevel: sensitive.has(permission.key) ? "high" : "low",
    })),
  );
}
