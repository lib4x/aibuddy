import type { User } from "@aibuddy/common";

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
}

/** True when the user carries a role named `name`. */
export function hasRole(user: User | null | undefined, name: string): boolean {
  return user?.roles?.some((r) => r.name === name) ?? false;
}

/**
 * True when the user holds `key` (or a wildcard covering it): an exact match,
 * its group wildcard (`users:*`), or superadmin (`*:*`). Falls back to
 * "admin role ⇒ allowed" until the session carries effective `permissions`.
 */
export function hasPermission(user: User | null | undefined, key: string): boolean {
  if (!user) return false;
  const perms = user.permissions;
  if (perms && perms.length > 0) {
    const group = key.split(":")[0];
    return perms.includes(key) || perms.includes(`${group}:*`) || perms.includes("*:*");
  }
  return hasRole(user, "admin");
}

/** True when the user holds any of the given permission keys. */
export function hasAnyPermission(user: User | null | undefined, keys: string[]): boolean {
  if (!user) return false;
  const perms = user.permissions;
  if (perms && perms.length > 0) {
    if (perms.includes("*:*")) return true;
    return keys.some((key) => {
      const group = key.split(":")[0];
      return perms.includes(key) || perms.includes(`${group}:*`);
    });
  }
  return hasRole(user, "admin");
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
  if (rule.permission) checks.push(hasPermission(user, rule.permission));
  if (checks.length === 0) return true; // no constraints declared ⇒ open
  return checks.some(Boolean);
}
