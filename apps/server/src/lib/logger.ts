import { execSync } from "node:child_process";
import pino from "pino";
import pretty from "pino-pretty";

import { RequestContext } from "./request-context";

const isDev = process.env.NODE_ENV !== "production";

// ============================================================================
// Windows console UTF-8 — chcp 65001
// ============================================================================
//
// Windows default console code page is often 936 (GBK) or 437 (US-ASCII).
// Node writes UTF-8 bytes; the console reinterprets them against its code
// page, so Chinese log messages / emoji render as `锟斤拷` or `???`. Setting
// the active console's output code page to 65001 (UTF-8) fixes it. No-op on
// POSIX. The call is sync (~10–30 ms at boot) and intentionally swallows
// errors — when Node isn't attached to a real console (spawned from a service
// or under a non-cmd parent), `chcp` is unavailable and there's nothing to fix.
//
// Side note: this changes the parent console window's code page for the rest
// of its lifetime, not just our process. Harmless in practice — other tools
// in the same shell will benefit from UTF-8 too.
// ============================================================================

if (process.platform === "win32") {
  try {
    execSync("chcp 65001", { stdio: "ignore" });
  } catch {
    // not attached to a console — ignore
  }
}

// Gate ANSI color on TTY. When stdout is piped (CI, file redirect, log
// aggregator), raw `\x1b[31m` codes are noise. pino-pretty doesn't auto-detect — it honors `colorize` literally.
const colorize = process.stdout.isTTY;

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

const level = process.env.LOG_LEVEL || (isDev ? "debug" : "info");

// ============================================================================
// Stream wiring — dev: main-thread streams always; prod: worker transport
// ============================================================================
//
// `pino.transport({ targets })` spawns a worker_thread for log formatting and
// shipping. The worker inherits `--inspect` / `--inspect-brk`, which makes
// debuggers attach to both threads, fight for the debug port, and can hang
// the process on detach. So dev ALWAYS uses in-process streams — even when
// Loki is requested, we ignore it in dev (Loki is a production shipping
// concern; running it alongside a debugger is rarely intentional and always
// confusing). Prod uses the transport pipeline as before: breakpoints aren't
// a concern there and async multi-destination is desirable.
// ============================================================================

if (isDev && lokiEnabled) {
  // eslint-disable-next-line no-console
  console.warn("[logger] LOG_LOKI_ENABLED=true ignored in dev — Loki shipping is prod-only to keep --inspect clean");
}

function createPinoLogger(): pino.Logger {
  const useWorker = !isDev;

  if (useWorker) {
    const targets: pino.TransportTargetOptions[] = [
      isDev
        ? {
            target: "pino-pretty",
            level,
            options: { colorize, translateTime: "SYS:yyyy-mm-dd HH:MM:ss", ignore: "pid,hostname" },
          }
        : {
            target: "pino/file",
            level,
            options: { destination: 1 }, // 1 = stdout
          },
    ];

    if (process.env.LOG_FILE) {
      targets.push(
        isDev
          ? {
              target: "pino-pretty",
              level,
              options: {
                colorize: false,
                translateTime: "SYS:yyyy-mm-dd HH:MM:ss",
                ignore: "pid,hostname",
                destination: process.env.LOG_FILE,
                mkdir: true,
              },
            }
          : {
              // pino/file only appends — it never rotates. pino-roll rolls the
              // file daily (yyyy-MM-dd suffix) and prunes to the last 14 days via
              // limit.count, so prod file retention is bounded without logrotate.
              target: "pino-roll",
              level,
              options: {
                file: process.env.LOG_FILE,
                frequency: "daily",
                dateFormat: "yyyy-MM-dd",
                mkdir: true,
                limit: { count: 14 },
              },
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

    return pino({ level }, pino.transport({ targets }));
  }

  // Main-thread streams (dev, no Loki). `pino-pretty` doesn't manage file
  // lifecycle, so the LOG_FILE sink wraps its destination with
  // `pino.destination({ mkdir: true })` to get sonic-boom + auto-mkdir.
  const terminalStream = pretty({ colorize, translateTime: "SYS:yyyy-mm-dd HH:MM:ss", ignore: "pid,hostname" });

  if (!process.env.LOG_FILE) {
    return pino({ level }, terminalStream);
  }

  const fileStream = pretty({
    colorize: false,
    translateTime: "SYS:yyyy-mm-dd HH:MM:ss",
    ignore: "pid,hostname",
    // sync: true —— 同步落盘。dev-only,日志量下开销可忽略;换来的是 shutdown 里
    // `process.exit()` 前不会丢缓冲(异步 sonic-boom 在 exit 时不 flush,会吞掉
    // abort.all 之后的 abort.all_drained / server.stopped / shutdown_timeout 等
    // 终点日志,让优雅停机变得完全不可观测)。
    destination: pino.destination({ dest: process.env.LOG_FILE, mkdir: true, sync: true }),
  });

  return pino(
    { level },
    pino.multistream([
      { level, stream: terminalStream },
      { level, stream: fileStream },
    ]),
  );
}

const pinoLogger = createPinoLogger();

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
  if (ctx?.scope) merged.scope = ctx.scope;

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

/**
 * Best-effort flush of the async log pipeline before an abrupt `process.exit()`.
 *
 * Dev pipes records through a `pino-pretty` Transform stream ahead of the
 * sonic-boom sink, so lines can sit buffered when `process.exit()` fires —
 * silently dropping the shutdown tail (`abort.all_drained` / `server.stopped` /
 * `server.shutdown_timeout`), which makes graceful shutdown impossible to
 * observe. Trigger a flush and yield briefly so the pipeline drains to disk.
 * Call this immediately before every `process.exit()` in the lifecycle handlers.
 */
export async function flushLogger(): Promise<void> {
  try {
    pinoLogger.flush();
  } catch {
    /* best-effort — never block exit on a flush error */
  }
  await new Promise((resolve) => setTimeout(resolve, 250));
}

export type { Logger };
