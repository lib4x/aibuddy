import { eq } from "drizzle-orm";

import type { UserRole } from "@aibuddy/common";

import { db } from "@/db";
import { userRole } from "@/db/schemas";

/**
 * Resolve a user's role names from the DB. Injected into `@aibuddy/http`'s
 * `makeH` / `makeRequireRoles` so the role query stays in the app that owns
 * the DB (the package is DB-agnostic).
 */
export async function getUserRoles(userId: string): Promise<string[]> {
  const rows = await db.query.userRole.findMany({
    where: eq(userRole.userId, userId),
    with: { role: true },
  });
  return rows.map((m) => m.role.name);
}

/**
 * Full role objects for a user — the shape the client `User.roles` carries, so
 * the session response can drive role-gated UI (e.g. the admin menu). A new
 * OAuth signup with no `user_role` rows resolves to `[]` (non-admin), which is
 * exactly what the admin gate should see.
 */
export async function getUserRolesDetailed(userId: string): Promise<UserRole[]> {
  const rows = await db.query.userRole.findMany({
    where: eq(userRole.userId, userId),
    with: { role: true },
  });
  return rows.map((m) => ({
    id: m.role.id,
    name: m.role.name,
    displayName: m.role.displayName ?? m.role.name,
    level: m.role.level,
  }));
}
