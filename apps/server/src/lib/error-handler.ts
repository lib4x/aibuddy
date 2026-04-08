import type { ErrorHandler } from "hono";

import { err } from "@zapvol/common";
import { AppError } from "@zapvol/backend";

import { createLogger } from "./logger";

const log = createLogger("error-handler");

/**
 * Global error handler for Hono.
 * Converts AppError to structured err() responses.
 * Unknown errors become 500 Internal Server Error.
 *
 * Usage: app.onError(globalErrorHandler);
 */
export const globalErrorHandler: ErrorHandler = (error, c) => {
  if (error instanceof AppError) {
    log.warn("app_error", { code: error.code, status: error.status, path: c.req.path }, error.message);
    return c.json(err(error.code, error.message), error.status as 400);
  }

  log.error("unhandled_error", { err: error, path: c.req.path, method: c.req.method }, "Unhandled server error");
  return c.json(err("INTERNAL", "Internal server error"), 500);
};
