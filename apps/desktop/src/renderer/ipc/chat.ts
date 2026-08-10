import type { ChatConversation, ChatConversationDetail, ChatMessageItem, Preferences } from "@aibuddy/common";
import type { ChatClient } from "@aibuddy/app";

const channelsUnsupported = () => Promise.reject(new Error("Channels are not supported on desktop"));

export function createChatClient(): ChatClient {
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

    // Per-conversation preferences: web-only persistence for now. Desktop returns
    // defaults (null) + no-op save until a SQLite-backed handler lands, so the
    // shared chat detail panel renders without crashing.
    getConversationPreferences: (): Promise<Preferences | null> => Promise.resolve(null),
    saveConversationPreferences: (): Promise<void> => Promise.resolve(),
  };
}
