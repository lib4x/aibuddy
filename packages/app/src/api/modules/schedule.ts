import type { Schedule, ScheduleRun } from "@aibuddy/common";

import type { CreateScheduleData, PreviewCronData, UpdateScheduleData } from "@/contracts/schedule.contract";

import type { RequestFn } from "../request";

export function createScheduleModule(request: RequestFn) {
  return {
    list: () => request<Schedule[]>("/api/schedules"),

    get: (id: string) => request<Schedule>(`/api/schedules/${id}`),

    create: (data: CreateScheduleData) =>
      request<Schedule>("/api/schedules", {
        method: "POST",
        body: JSON.stringify(data),
      }),

    update: (id: string, data: UpdateScheduleData) =>
      request<Schedule>(`/api/schedules/${id}`, {
        method: "PATCH",
        body: JSON.stringify(data),
      }),

    toggle: (id: string, enabled: boolean) =>
      request<Schedule>(`/api/schedules/${id}/toggle`, {
        method: "POST",
        body: JSON.stringify({ enabled }),
      }),

    remove: (id: string) => request<void>(`/api/schedules/${id}`, { method: "DELETE" }),

    runNow: (id: string) => request<Schedule>(`/api/schedules/${id}/run-now`, { method: "POST" }),

    preview: (data: PreviewCronData) =>
      request<{ runs: number[] }>("/api/schedules/preview", {
        method: "POST",
        body: JSON.stringify(data),
      }),

    listRuns: (id: string, options?: { limit?: number; offset?: number }) => {
      const params = new URLSearchParams();
      if (options?.limit) params.set("limit", String(options.limit));
      if (options?.offset) params.set("offset", String(options.offset));
      const qs = params.toString();
      return request<ScheduleRun[]>(`/api/schedules/${id}/runs${qs ? `?${qs}` : ""}`);
    },
  };
}
