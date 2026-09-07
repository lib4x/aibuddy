import type { MemoryFile, MemoryHeader } from "@aibuddy/common";

import type { RequestFn } from "../request";

export function createMemoryModule(request: RequestFn) {
  return {
    list: () => request<MemoryHeader[]>("/api/memories"),

    get: (filename: string) => request<MemoryFile>(`/api/memories/${encodeURIComponent(filename)}`),

    remove: (filename: string) => request<void>(`/api/memories/${encodeURIComponent(filename)}`, { method: "DELETE" }),

    clear: () => request<{ deleted: number }>("/api/memories", { method: "DELETE" }),
  };
}
