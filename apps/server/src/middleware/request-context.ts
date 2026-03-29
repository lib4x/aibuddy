import { createMiddleware } from "hono/factory";

import { RequestContext } from "@/lib/request-context";

/**
 * Hono middleware that wraps each request in an AsyncLocalStorage context.
 *
 * - Reads `x-trace-id` header or generates a new UUID
 * - Sets `x-trace-id` response header for client correlation
 * - All downstream code (services, logger) can access traceId via RequestContext
 *
 * Must be registered before auth middleware so that traceId is available everywhere.
 */
export const requestContext = createMiddleware(async (c, next) => {
  const traceId = c.req.header("x-trace-id") || RequestContext.newTraceId();

  return RequestContext.run({ traceId }, async () => {
    c.header("x-trace-id", traceId);
    await next();
  });
});
