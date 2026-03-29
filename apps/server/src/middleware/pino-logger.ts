import { createMiddleware } from "hono/factory";

import { createLogger } from "@/lib/logger";

const log = createLogger("http");

export function pinoLogger() {
  return createMiddleware(async (c, next) => {
    const start = Date.now();
    await next();
    const duration = Date.now() - start;

    const status = c.res.status;
    const level = status >= 500 ? "error" : status >= 400 ? "warn" : "info";

    log[level]("http.request", {
      method: c.req.method,
      path: c.req.path,
      status,
      duration,
    });
  });
}
