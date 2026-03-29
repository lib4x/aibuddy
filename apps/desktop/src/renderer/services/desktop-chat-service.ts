import type { ChatConversation, ChatMessageItem } from "@zapvol/common";
import type { ChatService } from "@zapvol/app";

export function createDesktopChatService(): ChatService {
  return {
    listChats: (): Promise<ChatConversation[]> => window.electron.invoke("chat:list"),
    getChat: (id: string): Promise<ChatConversation> => window.electron.invoke("chat:get", id),
    createChat: (data): Promise<string> => window.electron.invoke("chat:create", data),
    deleteChat: (id: string): Promise<void> => window.electron.invoke("chat:delete", id),
    getHistory: (chatId: string, limit?: number): Promise<ChatMessageItem[]> =>
      window.electron.invoke("chat:getHistory", chatId, limit),
    sendMessage: (chatId: string, content: string): Promise<ChatMessageItem> =>
      window.electron.invoke("chat:sendMessage", chatId, content),
  };
}
