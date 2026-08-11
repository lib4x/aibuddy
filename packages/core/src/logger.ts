/**
 * Logger interface for agent-core.
 *
 * Platform-agnostic — server injects pino wrapper, desktop injects its own.
 * Signature matches server's createLogger() output for zero-adapter wiring.
 */

type LogData = Record<string, unknown>;

export interface Logger {
  debug(event: string, data?: LogData, msg?: string): void;
  info(event: string, data?: LogData, msg?: string): void;
  warn(event: string, data?: LogData, msg?: string): void;
  error(event: string, data?: LogData, msg?: string): void;
  child(bindings: LogData): Logger;
}

/** No-op logger — silent fallback when caller provides nothing. */
const noop = () => {};

export const noopLogger: Logger = {
  debug: noop,
  info: noop,
  warn: noop,
  error: noop,
  child: () => noopLogger,
};

// ============================================================================
// Ambient logger — installed once per process by the host platform
// ============================================================================
//
// Backend modules are platform-agnostic: they can't import pino (server-only)
// or the desktop console logger. Historically each factory threaded a
// `log: Logger` param down from the composition root — but the only payload
// that threading ever carried was a static module-name string (request context
// like traceId/userId is carried separately by the platform logger, e.g. the
// server's AsyncLocalStorage). Passing a Logger through every signature to move
// a compile-time constant isn't worth it.
//
// Instead, the host installs the concrete impl ONCE at boot via `setLogger()`,
// and modules take a scoped logger at module scope via `getLogger("module")`.
// `getLogger` resolves the ambient LAZILY (see below), so a module-level
// `const log = getLogger("x")` evaluated at import time — before `setLogger`
// runs — is safe.
//
// Default is `noopLogger`: a process that never calls `setLogger` stays silent,
// exactly matching the old `log: Logger = noopLogger` default. (Once modules
// reachable from stand-alone scripts/workers are migrated, switch this default
// to a visible console fallback so a missed installation surfaces instead of losing
// logs.)
// ============================================================================

let ambient: Logger = noopLogger;

/** Install the process-wide logger implementation. Call once at boot. */
export function setLogger(impl: Logger): void {
  ambient = impl;
}

/**
 * Module-scoped logger — the backend-package counterpart to the server's
 * `createLogger("module")`. Resolves the installed ambient lazily and memorizes
 * the `child({ module })` per ambient reference (rebuilds only if `setLogger`
 * swaps the impl), so there's no per-call child allocation.
 *
 * @example
 * const log = getLogger("kanban-service"); // module scope, not a factory param
 * log.info("board.created", { boardId });
 */
export function getLogger(module: string): Logger {
  let builtFor: Logger | null = null;
  let scoped: Logger = noopLogger;

  function resolve(): Logger {
    if (builtFor !== ambient) {
      scoped = ambient.child({ module });
      builtFor = ambient;
    }
    return scoped;
  }

  return {
    debug: (event, data, msg) => resolve().debug(event, data, msg),
    info: (event, data, msg) => resolve().info(event, data, msg),
    warn: (event, data, msg) => resolve().warn(event, data, msg),
    error: (event, data, msg) => resolve().error(event, data, msg),
    child: (bindings) => resolve().child(bindings),
  };
}
