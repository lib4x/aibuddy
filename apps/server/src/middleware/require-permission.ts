import { createMiddleware } from "hono/factory";

import { err, permissionMatches } from "@aibuddy/common";
import type { AppEnv } from "@aibuddy/http";

import { getUserPermissions } from "@/lib/user-roles";

export function requirePermission(...keys: string[]) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const user = c.get("user");
    if (!user) return c.json(err("UNAUTHORIZED", "Authentication required"), 401);
    const grants = await getUserPermissions(user.id);
    if (!keys.some((key) => permissionMatches(grants, key))) {
      return c.json(err("FORBIDDEN", "Insufficient permissions"), 403);
    }
    await next();
  });
}
