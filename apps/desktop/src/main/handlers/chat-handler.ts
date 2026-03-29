import { ipcMain } from "electron";

export function registerChatHandlers() {
  ipcMain.handle("chat:list", async () => {
    // TODO: query local SQLite
    return [];
  });

  ipcMain.handle("chat:get", async (_event, _id: string) => {
    // TODO: query local SQLite
    return {
      id: "",
      type: "direct",
      name: null,
      avatar: null,
      createdBy: null,
      lastMessageContent: null,
      lastMessageAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      members: [],
    };
  });

  ipcMain.handle("chat:create", async (_event, _data: unknown) => {
    // TODO: insert into local SQLite
    return crypto.randomUUID();
  });

  ipcMain.handle("chat:delete", async (_event, _id: string) => {
    // TODO: delete from local SQLite
  });

  ipcMain.handle("chat:getHistory", async (_event, _chatId: string, _limit?: number) => {
    // TODO: query local SQLite
    return [];
  });

  ipcMain.handle("chat:sendMessage", async (_event, _chatId: string, _content: string) => {
    // TODO: insert message and trigger agent
    return {
      id: crypto.randomUUID(),
      conversationId: _chatId,
      senderType: "user",
      senderId: null,
      parts: [{ type: "text", text: _content }],
      metadata: null,
      status: "completed",
      isDeleted: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  });
}
