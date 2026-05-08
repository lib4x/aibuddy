import { ipcMain } from "electron";

import type { CreateScheduleInput, PreviewCronInput, UpdateScheduleInput } from "@zapvol/common";
import type { ScheduleFireHandler, ScheduleServiceInstance } from "@zapvol/backend";
import { previewNextRuns, validateCron } from "@zapvol/backend";

const LOCAL_USER = "local-user";

export function registerScheduleHandlers(scheduleService: ScheduleServiceInstance, fireHandler: ScheduleFireHandler) {
  ipcMain.handle("schedule:list", async () => {
    return scheduleService.list(LOCAL_USER);
  });

  ipcMain.handle("schedule:get", async (_event, id: string) => {
    return scheduleService.get(LOCAL_USER, id);
  });

  ipcMain.handle("schedule:create", async (_event, data: CreateScheduleInput) => {
    return scheduleService.create(LOCAL_USER, data);
  });

  ipcMain.handle("schedule:update", async (_event, id: string, data: UpdateScheduleInput) => {
    return scheduleService.update(LOCAL_USER, id, data);
  });

  ipcMain.handle("schedule:toggle", async (_event, id: string, enabled: boolean) => {
    return scheduleService.toggle(LOCAL_USER, id, enabled);
  });

  ipcMain.handle("schedule:remove", async (_event, id: string) => {
    return scheduleService.remove(LOCAL_USER, id);
  });

  ipcMain.handle("schedule:runNow", async (_event, id: string) => {
    await scheduleService.get(LOCAL_USER, id);
    await fireHandler(id);
    return scheduleService.get(LOCAL_USER, id);
  });

  ipcMain.handle("schedule:listRuns", async (_event, id: string, options?: { limit?: number; offset?: number }) => {
    return scheduleService.listRuns(LOCAL_USER, id, options);
  });

  ipcMain.handle("schedule:preview", async (_event, data: PreviewCronInput) => {
    const v = validateCron(data.cronExpr, data.timezone);
    if (!v.valid) throw new Error(`Invalid cron: ${v.error}`);
    const dates = previewNextRuns(data.cronExpr, data.timezone, data.count ?? 3);
    return { runs: dates.map((d) => d.getTime()) };
  });
}
