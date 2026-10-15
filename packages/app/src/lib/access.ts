import { expandAdminPermissions, permissionMatches, type User } from "@aibuddy/common";

/**
 * A route/module access requirement — declarative gate data attached to
 * `ModuleConfig.access` (or a `RouteEntry.access` override). A rule that is
 * `undefined` or carries no constraints is open: only `AuthGuard`
 * (authentication) applies.
 *
 * This is a UX gate, NOT a security boundary. The server's `h({ auth: [...] })`
 * is the real enforcement (it returns 403). This layer only spares the user a
 * dead-end — hiding nav entries they can't reach and rendering an explicit 403
 * instead of a page that silently fails its API calls.
 */
export interface AccessRule {
  /** Access granted if the user holds ANY of these role names (e.g. `["admin"]`). */
  roles?: string[];
  /** Access granted if the user holds this permission key (or a wildcard covering it). */
  permission?: string;
  permissions?: string[];
}

/** True when the user carries a role named `name`. */
export function hasRole(user: User | null | undefined, name: string): boolean {
  return user?.roles?.some((r) => r.name === name) ?? false;
}

/** Built-in admin has full access, including sessions predating effective permissions.
 * Custom roles must carry explicit server grants. API authorization remains server-side. */
export function hasPermission(user: User | null | undefined, key: string): boolean {
  return permissionMatches(hasRole(user, "admin") ? ["*:*"] : expandAdminPermissions(user?.permissions ?? []), key);
}
export function hasAnyPermission(user: User | null | undefined, keys: readonly string[]): boolean {
  return keys.some((key) => hasPermission(user, key));
}

/**
 * Evaluate an `AccessRule` against the current user. A missing or
 * constraint-less rule is open. When both `roles` and `permission` are set,
 * holding EITHER grants access (OR semantics).
 */
export function canAccess(user: User | null | undefined, rule: AccessRule | undefined): boolean {
  if (!rule) return true;
  const checks: boolean[] = [];
  if (rule.roles) checks.push(rule.roles.some((name) => hasRole(user, name)));
  if (rule.permissions) checks.push(hasAnyPermission(user, rule.permissions));
  if (rule.permission) checks.push(hasPermission(user, rule.permission));
  if (checks.length === 0) return true; // no constraints declared ⇒ open
  return checks.some(Boolean);
}
