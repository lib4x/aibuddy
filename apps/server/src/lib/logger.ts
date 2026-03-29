import pino from "pino";

import { RequestContext } from "./request-context";

const isDev = process.env.NODE_ENV !== "production";

const pinoLogger = pino({
  level: process.env.LOG_LEVEL || (isDev ? "debug" : "info"),
  transport: isDev
    ? {
        target: "pino-pretty",
        options: { colorize: true, translateTime: "HH:MM:ss", ignore: "pid,hostname" },
      }
    : undefined,
});

// ============================================================================
// Types
// ============================================================================

type LogData = Record<string, unknown>;

interface Logger {
  debug(event: string, data?: LogData, msg?: string): void;
  info(event: string, data?: LogData, msg?: string): void;
  warn(event: string, data?: LogData, msg?: string): void;
  error(event: string, data?: LogData, msg?: string): void;
  fatal(event: string, data?: LogData, msg?: string): void;
  child(bindings: LogData): Logger;
}

// ============================================================================
// Implementation
// ============================================================================

function mergeContext(event: string, data?: LogData): LogData {
  const ctx = RequestContext.get();
  const merged: LogData = { event };

  if (ctx?.traceId) merged.traceId = ctx.traceId;
  if (ctx?.userId) merged.userId = ctx.userId;

  if (data) Object.assign(merged, data);
  return merged;
}

function wrapLogger(base: pino.Logger): Logger {
  function log(level: pino.Level, event: string, data?: LogData, msg?: string) {
    base[level](mergeContext(event, data), msg ?? event);
  }

  return {
    debug: (event, data, msg) => log("debug", event, data, msg),
    info: (event, data, msg) => log("info", event, data, msg),
    warn: (event, data, msg) => log("warn", event, data, msg),
    error: (event, data, msg) => log("error", event, data, msg),
    fatal: (event, data, msg) => log("fatal", event, data, msg),
    child: (bindings) => wrapLogger(base.child(bindings)),
  };
}

/**
 * Structured logger with automatic request context (traceId, userId).
 *
 * `event` is always the first required parameter.
 * `traceId` and `userId` are auto-injected from AsyncLocalStorage.
 *
 * @example
 * logger.info("task.created", { taskId, userId });
 * logger.error("stream.failed", { taskId, err }, "Stream failed");
 *
 * // Output (within a request):
 * // { event: "task.created", traceId: "abc-123", userId: "u-1", taskId: "t-1" }
 */
export const logger = wrapLogger(pinoLogger);

/**
 * Create a child logger with a fixed module context.
 */
export function createLogger(module: string): Logger {
  return logger.child({ module });
}

export type { Logger };
