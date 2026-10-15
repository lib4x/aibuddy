import type { Context, Handler } from "hono";
import type { z } from "zod";

import { err, ok, permissionMatches } from "@aibuddy/common";

import { RequestContext } from "./request-context";
import type { AppEnv, Authenticate, AuthUser, GetUserRoles } from "./types";

// ============================================================================
// Config types
// ============================================================================

type AuthOption = true | string[] | { permissions: string[] };

interface RouteConfig<
  TBody extends z.ZodTypeAny | undefined = undefined,
  TQuery extends z.ZodTypeAny | undefined = undefined,
> {
  auth?: AuthOption;
  body?: TBody;
  query?: TQuery;
  status?: number;
  rateLimit?: { limit: number; window: string };
  debounce?: { ttl: number };
}

// ============================================================================
// Handler context — conditionally includes `user` based on auth config
// ============================================================================

type HandlerContext<
  TAuth extends AuthOption | undefined,
  TBody extends z.ZodTypeAny | undefined,
  TQuery extends z.ZodTypeAny | undefined,
> = {
  params: Record<string, string>;
  query: Record<string, string>;
} & (TAuth extends AuthOption ? { user: AuthUser } : {}) &
  (TBody extends z.ZodTypeAny ? { body: z.infer<TBody> } : {}) &
  (TQuery extends z.ZodTypeAny ? { validQuery: z.infer<TQuery> } : {});

type HandlerFn<
  TAuth extends AuthOption | undefined,
  TBody extends z.ZodTypeAny | undefined,
  TQuery extends z.ZodTypeAny | undefined,
> = (ctx: HandlerContext<TAuth, TBody, TQuery>) => Promise<unknown> | unknown;

// ============================================================================
// Deps — injected once at the composition root via makeH()
// ============================================================================

export interface HDeps {
  /** server: verifyJwt · desktop: fixed local user */
  authenticate: Authenticate;
  /** Role lookup for `auth: string[]` routes. Omit when the platform never
   * hits a role-gated route (desktop); absent → no roles → 403. */
  getUserRoles?: GetUserRoles;
  getUserPermissions?: GetUserRoles;
}

// ============================================================================
// makeH() — build the declarative route handler wrapper with injected auth
// ============================================================================

/**
 * Build `h()` bound to injected auth deps.
 *
 * `h()` returns a Hono Handler that composes auth, validation, and the
 * business handler.
 *
 * @example
 * const h = makeH({ authenticate: verifyJwt, getUserRoles });
 * app.post("/", h({ auth: true, body: schema, status: 201 }, async ({ user, body }) => {
 *   return taskService.create(user.id, body);
 * }));
 */
export function makeH(deps: HDeps) {
  return function h<
    TAuth extends AuthOption | undefined = undefined,
    TBody extends z.ZodTypeAny | undefined = undefined,
    TQuery extends z.ZodTypeAny | undefined = undefined,
  >(config: RouteConfig<TBody, TQuery> & { auth?: TAuth }, handler: HandlerFn<TAuth, TBody, TQuery>): Handler<AppEnv> {
    return async (c: Context<AppEnv>) => {
      // TODO: rateLimit middleware
      // TODO: debounce middleware

      // Auth — 业务路由统一走注入的 authenticate;不查 session 表
      if (config.auth) {
        const user = await deps.authenticate(c.req.raw.headers);
        if (!user) {
          return c.json(err("UNAUTHORIZED", "Authentication required"), 401);
        }
        c.set("user", user);
        RequestContext.set({ userId: user.id });

        if (typeof config.auth === "object" && !Array.isArray(config.auth)) {
          const grants = (await deps.getUserPermissions?.(user.id)) ?? [];
          if (!config.auth.permissions.some((key) => permissionMatches(grants, key))) {
            return c.json(err("FORBIDDEN", "Insufficient permissions"), 403);
          }
        }

        // Role check — injected lookup; absent lookup → no roles → 403
        if (Array.isArray(config.auth)) {
          const required = config.auth;
          const userRoles = deps.getUserRoles ? await deps.getUserRoles(user.id) : [];
          if (!userRoles.some((r) => required.includes(r))) {
            return c.json(err("FORBIDDEN", "Insufficient permissions"), 403);
          }
        }
      }

      // Build handler context
      const ctx: Record<string, unknown> = {
        params: c.req.param(),
        query: c.req.query(),
      };

      if (config.auth) {
        ctx.user = c.get("user");
      }

      // Validate body
      if (config.body) {
        let raw: unknown;
        try {
          raw = await c.req.json();
        } catch {
          return c.json(err("VALIDATION", "Invalid JSON body"), 400);
        }
        const result = config.body.safeParse(raw);
        if (!result.success) {
          return c.json(err("VALIDATION", formatZodError(result.error)), 422);
        }
        ctx.body = result.data;
      }

      // Validate query
      if (config.query) {
        const result = config.query.safeParse(c.req.query());
        if (!result.success) {
          return c.json(err("VALIDATION", formatZodError(result.error)), 422);
        }
        ctx.validQuery = result.data;
      }

      const data = await handler(ctx as HandlerContext<TAuth, TBody, TQuery>);
      const status = config.status ?? 200;
      return c.json(ok(data), status as 200);
    };
  };
}

/**
 * The bound `h()` returned by `makeH`. Route factories accept this as a dep so
 * the composition root builds `h` once (with its authenticator) and passes it in.
 */
export type H = ReturnType<typeof makeH>;

// ============================================================================
// Helpers
// ============================================================================

function formatZodError(error: z.ZodError): string {
  return error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
}
