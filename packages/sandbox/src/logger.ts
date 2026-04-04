/**
 * Sandbox logger abstraction.
 *
 * Defaults to console. Server/desktop can override via configureSandboxLogger().
 */

export interface SandboxLogger {
  info(event: string, data?: Record<string, unknown>, message?: string): void;
  warn(event: string, data?: Record<string, unknown>, message?: string): void;
  error(event: string, data?: Record<string, unknown>, message?: string): void;
}

type LoggerFactory = (namespace: string) => SandboxLogger;

const consoleLogger: LoggerFactory = (namespace) => ({
  info(event, data) {
    console.log(`[${namespace}] ${event}`, data ?? "");
  },
  warn(event, data) {
    console.warn(`[${namespace}] ${event}`, data ?? "");
  },
  error(event, data, message) {
    console.error(`[${namespace}] ${event}`, data ?? "", message ?? "");
  },
});

let factory: LoggerFactory = consoleLogger;

/**
 * Override the sandbox logger factory.
 * Call once at app startup before any sandbox operations.
 */
export function configureSandboxLogger(f: LoggerFactory): void {
  factory = f;
}

export function createSandboxLogger(namespace: string): SandboxLogger {
  return factory(namespace);
}
