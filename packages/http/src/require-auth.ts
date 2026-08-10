import { createMiddleware } from "hono/factory";

import { err } from "@aibuddy/common";

import { RequestContext } from "./request-context";
import type { AppEnv, Authenticate } from "./types";

/**
 * Build the JWT/identity middleware bound to an injected authenticator.
 *
 * For routes that need raw `c` (multipart/form-data, SSE stream responses)
 * and so can't use `h()`'s ctx. `h()` embeds the same logic; plain JSON CRUD
 * routes use `h({ auth: true })`.
 *
 * server: `makeRequireAuth(verifyJwt)` · desktop: `makeRequireAuth(fixedLocalUser)`.
 */
export function makeRequireAuth(authenticate: Authenticate) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const user = await authenticate(c.req.raw.headers);
    if (!user) {
      return c.json(err("UNAUTHORIZED", "Authentication required"), 401);
    }
    c.set("user", user);
    RequestContext.set({ userId: user.id });
    await next();
  });
}

/**
 * The bound `requireAuth` middleware. Route factories with raw-`c` routes
 * (multipart / SSE) accept this as a dep, so the composition root binds the
 * authenticator once and passes it in — same pattern as `H`.
 */
export type RequireAuth = ReturnType<typeof makeRequireAuth>;
