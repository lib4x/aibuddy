import { ipcMain } from "electron";

import type { CreateTaskInput, UpdateTaskInput } from "@zapvol/common";
import type { TaskServiceInstance } from "@zapvol/backend";

const LOCAL_USER = "local-user";

export function registerTaskHandlers(taskService: TaskServiceInstance) {
  ipcMain.handle("task:list", async (_event, projectId?: string) => {
    return taskService.list(LOCAL_USER, projectId);
  });

  ipcMain.handle("task:get", async (_event, id: string) => {
    return taskService.get(LOCAL_USER, id);
  });

  ipcMain.handle("task:create", async (_event, data: CreateTaskInput) => {
    return taskService.create(LOCAL_USER, data);
  });

  ipcMain.handle("task:update", async (_event, id: string, data: UpdateTaskInput) => {
    return taskService.update(LOCAL_USER, id, data);
  });

  ipcMain.handle("task:remove", async (_event, id: string) => {
    return taskService.remove(LOCAL_USER, id);
  });

  ipcMain.handle(
    "task:getMessages",
    async (_event, id: string, options?: { limit?: number; afterSequence?: number }) => {
      const messages = await taskService.getMessages(LOCAL_USER, id, options);
      return { messages, streamStatus: "not_found" as const };
    },
  );

  ipcMain.handle("task:stream", async (_event, id: string, content: string) => {
    return taskService.stream(LOCAL_USER, id, content);
  });

  ipcMain.handle("task:abort", async (_event, id: string) => {
    return taskService.abort(LOCAL_USER, id);
  });
}
