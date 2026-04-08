import { ipcMain } from "electron";

import type { ChatServiceInstance } from "@zapvol/backend";

const LOCAL_USER = "local-user";

export function registerChatHandlers(chatService: ChatServiceInstance) {
  ipcMain.handle("chat:list", async () => {
    return chatService.list(LOCAL_USER);
  });

  ipcMain.handle("chat:get", async (_event, id: string) => {
    return chatService.get(LOCAL_USER, id);
  });

  ipcMain.handle(
    "chat:create",
    async (_event, data?: { type?: "direct" | "group"; name?: string; agentId?: string }) => {
      return chatService.create(LOCAL_USER, data ?? {});
    },
  );

  ipcMain.handle("chat:delete", async (_event, id: string) => {
    return chatService.remove(LOCAL_USER, id);
  });

  ipcMain.handle("chat:getHistory", async (_event, chatId: string, limit?: number) => {
    return chatService.getMessages(LOCAL_USER, chatId, limit ? { limit } : undefined);
  });

  ipcMain.handle("chat:sendMessage", async (_event, chatId: string, content: string) => {
    return chatService.sendMessage(LOCAL_USER, chatId, content);
  });
}
