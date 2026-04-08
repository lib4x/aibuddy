import { eq } from "drizzle-orm";
import { createMiddleware } from "hono/factory";

import { err } from "@zapvol/common";

import { db } from "@/db";
import { userRole } from "@/db/schemas";

/**
 * Creates a middleware that checks if the authenticated user has any of the required roles.
 *
 * Must be used after requireAuth (user must already be set in context).
 *
 * @example
 * app.get("/admin", requireAuth, requireRoles(["admin"]), handler);
 */
export function requireRoles(roles: string[]) {
  return createMiddleware(async (c, next) => {
    const sessionUser = c.get("user") as { id: string } | undefined;

    if (!sessionUser) {
      return c.json(err("UNAUTHORIZED", "Authentication required"), 401);
    }

    const roleMappings = await db.query.userRole.findMany({
      where: eq(userRole.userId, sessionUser.id),
      with: { role: true },
    });

    const hasRole = roleMappings.some((m) => roles.includes(m.role.name));

    if (!hasRole) {
      return c.json(err("FORBIDDEN", "Insufficient permissions"), 403);
    }

    await next();
  });
}
