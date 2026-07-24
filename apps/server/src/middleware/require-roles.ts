import { makeRequireRoles } from "@zapvol/http";

import { getUserRoles } from "@/lib/user-roles";

/**
 * Role-check middleware factory. Logic in @zapvol/http; the DB role lookup is
 * injected here so it stays in the app that owns the DB.
 *
 * @example app.get("/admin", requireAuth, requireRoles(["admin"]), handler);
 */
export const requireRoles = makeRequireRoles(getUserRoles);
