import type { ChatConversation, ChatConversationDetail, ChatMessageItem } from "@zapvol/common";
import type { ChatService } from "@zapvol/app";

const channelsUnsupported = () => Promise.reject(new Error("Channels are not supported on desktop"));

export function createChatService(): ChatService {
  return {
    listChats: (): Promise<ChatConversation[]> => window.electron.invoke("chat:list"),
    getChat: (id: string): Promise<ChatConversationDetail> => window.electron.invoke("chat:get", id),
    createChat: (data): Promise<string> => window.electron.invoke("chat:create", data),
    deleteChat: (id: string): Promise<void> => window.electron.invoke("chat:delete", id),
    getHistory: (chatId: string, limit?: number): Promise<ChatMessageItem[]> =>
      window.electron.invoke("chat:getHistory", chatId, limit),
    sendMessage: (chatId: string, content: string): Promise<ChatMessageItem> =>
      window.electron.invoke("chat:sendMessage", chatId, content),

    // Channels are web-only
    createChannel: () => channelsUnsupported(),
    updateChannel: () => channelsUnsupported(),
    listMembers: () => channelsUnsupported(),
    addMember: () => channelsUnsupported(),
    removeUserMember: () => channelsUnsupported(),
    removeAgentMember: () => channelsUnsupported(),
  };
}
