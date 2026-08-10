import type { Logger } from "@aibuddy/backend";

type LogData = Record<string, unknown>;

function formatLog(level: string, scope: string, event: string, data?: LogData, msg?: string): string {
  const time = new Date().toISOString().slice(11, 23);
  const parts = [`${time} ${level.toUpperCase().padEnd(5)} [${scope}] ${event}`];
  if (msg) parts.push(`- ${msg}`);
  if (data && Object.keys(data).length > 0) {
    const compact = JSON.stringify(data, (_k, v) => (v instanceof Error ? v.message : v));
    parts.push(compact);
  }
  return parts.join(" ");
}

export function createDesktopLogger(scope: string): Logger {
  return {
    debug(event, data, msg) {
      console.debug(formatLog("debug", scope, event, data, msg));
    },
    info(event, data, msg) {
      console.log(formatLog("info", scope, event, data, msg));
    },
    warn(event, data, msg) {
      console.warn(formatLog("warn", scope, event, data, msg));
    },
    error(event, data, msg) {
      console.error(formatLog("error", scope, event, data, msg));
    },
    child(bindings) {
      const childScope = bindings.module ? `${scope}:${bindings.module}` : scope;
      return createDesktopLogger(childScope);
    },
  };
}
