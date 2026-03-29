import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

export interface RequestContextData {
  traceId: string;
  userId?: string;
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

  /** Generate a new traceId */
  newTraceId(): string {
    return randomUUID();
  },
};
