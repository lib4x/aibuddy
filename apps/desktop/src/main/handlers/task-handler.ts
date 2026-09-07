import { ipcMain } from "electron";

import type { CreateTaskInput, MessageFeedback, TaskListQuery, UpdateTaskInput } from "@aibuddy/common";
import type { TaskService } from "@aibuddy/core";

import type { DesktopTaskStreamer } from "./agent-stream";

const LOCAL_USER = "local-user";

export function registerTaskHandlers(taskService: TaskService, taskStreamer: DesktopTaskStreamer) {
  ipcMain.handle("task:list", async (_event, options?: TaskListQuery) => {
    return taskService.list(LOCAL_USER, options);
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
      const [messages, streamStatus] = await Promise.all([
        taskService.getMessages(LOCAL_USER, id, options),
        taskStreamer.getStreamStatus(id),
      ]);
      return { messages, streamStatus };
    },
  );

  ipcMain.handle(
    "task:setMessageFeedback",
    async (_event, id: string, messageId: string, feedback: MessageFeedback | null) => {
      return taskService.setMessageFeedback(LOCAL_USER, id, messageId, feedback);
    },
  );

  ipcMain.handle("task:stream", async (_event, id: string, content: string) => {
    return taskService.stream(LOCAL_USER, id, content);
  });

  ipcMain.handle("task:abort", async (_event, id: string) => {
    // Mark the task aborted (DB) AND signal the in-flight turn. Since a disconnect no
    // longer ends the run (decoupled buffer), this explicit signal is what stops it.
    await taskService.abort(LOCAL_USER, id);
    taskStreamer.abort(id);
  });

  // 读 complete 交付物的文本内容用于面板预览(md / txt / code)。鉴权 + 沙箱读取 +
  // 截断逻辑与 server 的 /artifact-content 路由共用 taskService.readArtifactContent。
  ipcMain.handle("task:readArtifact", async (_event, id: string, path: string) => {
    return taskService.readArtifactContent(LOCAL_USER, id, path);
  });
}
