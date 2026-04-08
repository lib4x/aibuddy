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
