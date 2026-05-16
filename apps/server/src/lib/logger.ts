import pino from "pino";

import { RequestContext } from "./request-context";

const isDev = process.env.NODE_ENV !== "production";

// ============================================================================
// Loki shipping gate — opt-in via LOG_LOKI_ENABLED
// ============================================================================
//
// Two-stage gate: the switch must be explicitly "true" AND the three credential
// fields must all be present. This lets you keep URL/USER/TOKEN in `.env.local`
// permanently and flip `LOG_LOKI_ENABLED` between "true" / "false" to toggle
// shipping — without having to clear credentials.
//
// Intentional design notes:
// - `LOG_LOKI_ENABLED=true` with missing credentials → warn + silent fallback
//   (never throw). Throwing would block production startup on env misconfig.
// - `LOG_LOKI_ENABLED` unset or not "true" → credentials are NOT read at all.
//
// See: apps/marketing docs — /docs/{en,zh-cn}/operations/local-dev
// ============================================================================

const lokiRequested = process.env.LOG_LOKI_ENABLED === "true";
const lokiReady = Boolean(process.env.LOG_LOKI_URL && process.env.LOG_LOKI_USER && process.env.LOG_LOKI_TOKEN);
const lokiEnabled = lokiRequested && lokiReady;

if (lokiRequested && !lokiReady) {
  // eslint-disable-next-line no-console
  console.warn(
    "[logger] LOG_LOKI_ENABLED=true but LOG_LOKI_URL/USER/TOKEN incomplete; Loki shipping disabled for this process",
  );
}

function parseExtraLabels(raw: string | undefined): Record<string, string> {
  if (!raw) return {};
  return Object.fromEntries(
    raw
      .split(",")
      .map((kv) => kv.split("=").map((s) => s.trim()))
      .filter(([k, v]) => k && v) as [string, string][],
  );
}

const targets: pino.TransportTargetOptions[] = [
  // Terminal — dev uses pretty (colored), prod writes JSON to stdout
  isDev
    ? {
        target: "pino-pretty",
        level: process.env.LOG_LEVEL || "debug",
        options: { colorize: true, translateTime: "HH:MM:ss", ignore: "pid,hostname" },
      }
    : {
        target: "pino/file",
        level: process.env.LOG_LEVEL || "info",
        options: { destination: 1 }, // 1 = stdout
      },
];

// File sink — opt-in via LOG_FILE=/abs/or/relative/path. Dev writes
// pino-pretty text (color stripped) so the file is grep-friendly; prod
// writes JSON for downstream tools. `mkdir: true` lets you point at a
// nested path without manually creating directories.
if (process.env.LOG_FILE) {
  targets.push(
    isDev
      ? {
          target: "pino-pretty",
          level: process.env.LOG_LEVEL || "debug",
          options: {
            colorize: false,
            translateTime: "HH:MM:ss",
            ignore: "pid,hostname",
            destination: process.env.LOG_FILE,
            mkdir: true,
          },
        }
      : {
          target: "pino/file",
          level: process.env.LOG_LEVEL || "info",
          options: { destination: process.env.LOG_FILE, mkdir: true },
        },
  );
}

if (lokiEnabled) {
  targets.push({
    target: "pino-loki",
    // Always ship at info+ regardless of LOG_LEVEL — debug-level events can be
    // voluminous (per-step cache.breakpoints_placed etc.) and would burn the
    // Grafana Cloud free-tier quota.
    level: "info",
    options: {
      host: process.env.LOG_LOKI_URL,
      basicAuth: {
        username: process.env.LOG_LOKI_USER,
        password: process.env.LOG_LOKI_TOKEN,
      },
      labels: {
        app: "zapvol-server",
        env: isDev ? "dev" : "prod",
        ...parseExtraLabels(process.env.LOG_LOKI_LABELS_EXTRA),
      },
      batching: true,
      interval: 5, // seconds
    },
  });
}

const pinoLogger = pino({ level: process.env.LOG_LEVEL || (isDev ? "debug" : "info") }, pino.transport({ targets }));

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
