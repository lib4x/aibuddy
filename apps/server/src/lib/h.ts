import type { Context, Handler } from "hono";
import type { z } from "zod";

import { err, ok } from "@zapvol/common";

import { auth } from "@/auth";
import { requireRoles } from "@/middleware/require-roles";

import { RequestContext } from "./request-context";
import type { AppEnv, AuthUser } from "./types";

// ============================================================================
// Config types
// ============================================================================

type AuthOption = true | string[];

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
// h() — declarative route handler wrapper
// ============================================================================

/**
 * Declarative route handler wrapper.
 *
 * Returns a Hono Handler that composes auth, validation, and the business handler.
 *
 * @example
 * app.post("/", h({ auth: true, body: schemas, status: 201 }, async ({ user, body }) => {
 *   return taskService.create(user.id, body);
 * }));
 */
export function h<
  TAuth extends AuthOption | undefined = undefined,
  TBody extends z.ZodTypeAny | undefined = undefined,
  TQuery extends z.ZodTypeAny | undefined = undefined,
>(config: RouteConfig<TBody, TQuery> & { auth?: TAuth }, handler: HandlerFn<TAuth, TBody, TQuery>): Handler<AppEnv> {
  return async (c: Context<AppEnv>) => {
    // TODO: rateLimit middleware
    // TODO: debounce middleware

    // Auth
    if (config.auth) {
      const session = await auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        return c.json(err("UNAUTHORIZED", "Authentication required"), 401);
      }
      c.set("user", session.user as AuthUser);
      RequestContext.set({ userId: session.user.id });

      // Role check
      if (Array.isArray(config.auth)) {
        let passed = false;
        const roleMiddleware = requireRoles(config.auth);
        await roleMiddleware(c, async () => {
          passed = true;
        });
        if (!passed) return c.res;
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
}

// ============================================================================
// Helpers
// ============================================================================

function formatZodError(error: z.ZodError): string {
  return error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
}
