import { ADMIN_PERMISSION_CATALOG } from "./admin-permissions";

/** Frozen pre-split wildcard meanings: new capabilities must never silently widen old grants. */
export const LEGACY_ADMIN_GROUP_GRANTS: Record<string, readonly string[]> = {
  users: ["users:read", "users:write"],
  rbac: ["rbac:read", "rbac:manage"],
  tasks: ["tasks:read", "tasks:manage"],
  schedules: ["schedules:read", "schedules:manage"],
  models: ["models:manage"],
  agents: ["agents:manage"],
  mcp: ["mcp:manage"],
  skills: ["skills:manage"],
  analytics: ["analytics:read"],
  evaluations: ["evaluations:read"],
  monitoring: ["monitoring:read"],
  knowledge: ["knowledge:review"],
  billing: ["billing:manage"],
  settings: ["settings:manage"],
};
/** Legacy aggregate grants are retained explicitly, never inferred from role level. */
export const ADMIN_PERMISSION_DEPENDENCIES: Record<string, readonly string[]> = {
  "users:write": ["users:update", "users:sessions:revoke"],
  "users:update": ["users:read"],
  "users:sessions:read": ["users:read"],
  "users:sessions:revoke": ["users:sessions:read"],
  "users:roles:assign": ["users:read", "rbac:options:read"],
  "rbac:manage": ["rbac:read", "users:roles:assign"],
  "tasks:manage": ["tasks:abort", "tasks:evaluate"],
  "tasks:abort": ["tasks:read"],
  "tasks:evaluate": ["tasks:read", "evaluations:read"],
  "schedules:manage": ["schedules:read"],
  "billing:manage": ["users:credits:read"],
  "users:credits:read": ["users:read"],
  "users:activity:read": ["users:read"],
  "evaluations:read": ["tasks:read"],
};
export function expandAdminPermissions(keys: readonly string[]): string[] {
  const known = ADMIN_PERMISSION_CATALOG.flatMap((g) => g.permissions.map((p) => p.key));
  const explicit = keys.flatMap((key) =>
    key.endsWith(":*") && key !== "*:*" ? (LEGACY_ADMIN_GROUP_GRANTS[key.slice(0, -2)] ?? []) : [key],
  );
  const result = new Set(known.filter((key) => explicit.includes("*:*") || explicit.includes(key)));
  const visit = (key: string) => {
    for (const dep of ADMIN_PERMISSION_DEPENDENCIES[key] ?? []) {
      if (!result.has(dep)) {
        result.add(dep);
        visit(dep);
      }
    }
  };
  [...result].forEach(visit);
  return [...result];
}
/** Remove transitive dependents, retaining unrelated prerequisites. */
export function removeAdminPermissions(keys: readonly string[], removed: readonly string[]): string[] {
  const excluded = new Set(removed);
  let changed = true;
  while (changed) {
    changed = false;
    for (const key of keys)
      if (!excluded.has(key) && (ADMIN_PERMISSION_DEPENDENCIES[key] ?? []).some((d) => excluded.has(d))) {
        excluded.add(key);
        changed = true;
      }
  }
  return keys.filter((key) => !excluded.has(key));
}
