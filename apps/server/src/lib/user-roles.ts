import { eq } from "drizzle-orm";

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
