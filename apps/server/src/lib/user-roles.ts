import { createRbacRepository } from "@/repositories/rbac-repository";

import type { UserRole } from "@aibuddy/common";

import { db } from "@/db";

/**
 * Resolve a user's role IDs (code strings) from the DB. Injected into
 * `@aibuddy/http`'s `makeH` / `makeRequireRoles` so the role query stays in
 * the app that owns the DB (the package is DB-agnostic).
 */
export async function getUserRoles(userId: string): Promise<string[]> {
  return createRbacRepository(db).getUserRoleIds(userId);
}

/**
 * Full role objects for a user — the shape `User.roles` carries so the session
 * response can drive role-gated UI (e.g. the admin menu). Resolves to `[]` for
 * users with no grants (e.g. fresh OAuth signups before the default rule fires).
 *
 * level is no longer stored; defaults to 0 for API compatibility.
 */
export async function getUserRolesDetailed(userId: string): Promise<UserRole[]> {
  const repo = createRbacRepository(db);
  const [roleIds, roles] = await Promise.all([repo.getUserRoleIds(userId), repo.listRoles()]);
  const roleMap = new Map(roles.map((r) => [r.id, r]));
  return roleIds.flatMap((id) => {
    const r = roleMap.get(id);
    if (!r) return [];
    return [{ id: r.id, name: r.id, displayName: r.name, level: 0 }];
  });
}

/** Effective permission keys for a user — read on every request. */
export async function getUserPermissions(userId: string): Promise<string[]> {
  return createRbacRepository(db).getEffectivePermissions(userId);
}
