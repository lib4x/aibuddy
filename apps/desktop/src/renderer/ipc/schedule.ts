import type { Schedule, ScheduleRun } from "@zapvol/common";
import type { CreateScheduleData, PreviewCronData, ScheduleService, UpdateScheduleData } from "@zapvol/app";

export function createScheduleService(): ScheduleService {
  return {
    list: (): Promise<Schedule[]> => window.electron.invoke("schedule:list"),

    get: (id: string): Promise<Schedule> => window.electron.invoke("schedule:get", id),

    create: (data: CreateScheduleData): Promise<Schedule> => window.electron.invoke("schedule:create", data),

    update: (id: string, data: UpdateScheduleData): Promise<Schedule> =>
      window.electron.invoke("schedule:update", id, data),

    toggle: (id: string, enabled: boolean): Promise<Schedule> => window.electron.invoke("schedule:toggle", id, enabled),

    remove: (id: string): Promise<void> => window.electron.invoke("schedule:remove", id),

    runNow: (id: string): Promise<Schedule> => window.electron.invoke("schedule:runNow", id),

    preview: (data: PreviewCronData): Promise<{ runs: number[] }> => window.electron.invoke("schedule:preview", data),

    listRuns: (id: string, options?: { limit?: number; offset?: number }): Promise<ScheduleRun[]> =>
      window.electron.invoke("schedule:listRuns", id, options),
  };
}
