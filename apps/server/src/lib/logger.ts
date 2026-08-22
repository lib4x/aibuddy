import { execSync } from "node:child_process";
import pino from "pino";
import pretty from "pino-pretty";

import { RequestContext } from "@aibuddy/http";
import type { Logger as BaseLogger } from "@aibuddy/logger";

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
// Loki — no longer shipped in-process
// ============================================================================
//
// The app used to push to Loki itself via a `pino-loki` worker target. It now
// writes stdout only and leaves shipping to a collector, so LOG_LOKI_* are read
// for one purpose: telling an operator who still sets them that nothing is
// listening. Silence there would look identical to working shipping.
// ============================================================================

const lokiEnabled = process.env.LOG_LOKI_ENABLED === "true";

const level = process.env.LOG_LEVEL || (isDev ? "debug" : "info");

// ============================================================================
// Stream wiring — main-thread streams everywhere; prod writes stdout only
// ============================================================================
//
// Both modes use in-process streams. Dev did already, to keep `--inspect`
// clean: `pino.transport()` spawns a worker_thread that inherits the debug
// port, so debuggers attach to both threads, fight over it, and can hang the
// process on detach.
//
// Prod now does too, and writes ONE sink: stdout. That is the containerized
// contract — the app emits a JSON stream, the platform owns rotation (compose
// caps json-file at 50m x 5) and shipping (a collector tails the container).
// Doing either in-process duplicates what the platform already does, and the
// worker transport only existed to fan out to those extra sinks.
//
// This also makes the output bundleable. `pino.transport({ targets })` resolves
// each target as a module specifier FROM DISK inside the worker, so a bundler
// cannot inline it — the image had to ship node_modules purely to satisfy
// strings the container never even used (compose sets neither LOG_FILE nor
// LOG_LOKI_*). Static imports have no such problem.
// ============================================================================

if (lokiEnabled) {
  // eslint-disable-next-line no-console
  console.warn(
    "[logger] LOG_LOKI_ENABLED=true is ignored — the app no longer ships logs itself. " +
      "Point a collector (Alloy / Promtail / Vector) at this container's stdout instead.",
  );
}

if (!isDev && process.env.LOG_FILE) {
  // eslint-disable-next-line no-console
  console.warn(
    "[logger] LOG_FILE is ignored in production — logs go to stdout so the platform can rotate them. " +
      "An in-process file sink would be unbounded (pino-roll's retention is gone with the worker transport).",
  );
}

function createPinoLogger(): pino.Logger {
  // Prod: one sink, stdout. `pino.destination(1)` is a main-thread sonic-boom
  // write to fd 1 — no worker, no runtime module resolution, fully bundleable.
  if (!isDev) {
    return pino({ level }, pino.destination(1));
  }

  // Dev: pretty streams. `pino-pretty` doesn't manage file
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

// Server logger = the shared @aibuddy/logger contract + a server-only `fatal`
// level. `child` is narrowed to return this extended type so chained loggers
// keep `fatal`. Extending (not re-declaring) keeps it in lockstep with the base
// contract that @aibuddy/core consumes via getLogger().
interface Logger extends BaseLogger {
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
