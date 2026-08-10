import { createMiddleware } from "hono/factory";

import { err } from "@aibuddy/common";

import type { AppEnv, GetUserRoles } from "./types";

/**
 * Build the role-check middleware factory bound to an injected role lookup.
 *
 * Must run after `requireAuth` (user must already be in context).
 *
 * @example
 * const requireRoles = makeRequireRoles(getUserRoles);
 * app.get("/admin", requireAuth, requireRoles(["admin"]), handler);
 */
export function makeRequireRoles(getUserRoles: GetUserRoles) {
  return function requireRoles(roles: string[]) {
    return createMiddleware<AppEnv>(async (c, next) => {
      const user = c.get("user");
      if (!user) {
        return c.json(err("UNAUTHORIZED", "Authentication required"), 401);
      }

      const userRoles = await getUserRoles(user.id);
      if (!userRoles.some((r) => roles.includes(r))) {
        return c.json(err("FORBIDDEN", "Insufficient permissions"), 403);
      }

      await next();
    });
  };
}
