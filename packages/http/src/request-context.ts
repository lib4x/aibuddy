import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

export interface RequestContextData {
  traceId: string;
  userId?: string;
  /**
   * Coarse subsystem tag for the execution. Set by background entry points
   * (schedule / nudge fires, worker jobs, browser-task trigger) that run
   * outside an HTTP request, so their logs are attributable without threading
   * a scoped logger through every service. Propagated into every log line by
   * the logger's context merge.
   */
  scope?: string;
  [key: string]: unknown;
}

const als = new AsyncLocalStorage<RequestContextData>();

export const RequestContext = {
  /** Run callback within a request context */
  run<T>(data: RequestContextData, fn: () => T): T {
    return als.run(data, fn);
  },

  /** Get current context (undefined if outside request scope) */
  get(): RequestContextData | undefined {
    return als.getStore();
  },

  /** Merge fields into current context */
  set(data: Partial<RequestContextData>): void {
    const store = als.getStore();
    if (store) Object.assign(store, data);
  },

  /**
   * Generate a new traceId — a 32-char lowercase hex string, i.e. a valid
   * W3C / OpenTelemetry trace id. Used as the fallback when no active OTel span
   * supplies one (see apps/server runWithTrace), so log-only ids share the same
   * shape as Tempo trace ids and Grafana correlation never breaks on format.
   */
  newTraceId(): string {
    return randomUUID().replace(/-/g, "");
  },
};
