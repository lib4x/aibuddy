import type { ChatConversation, ChatMessageItem } from "@zapvol/common";

import type { RequestFn } from "../request";

export function createChatModule(request: RequestFn) {
  return {
    listChats: () => request<ChatConversation[]>("/api/chats"),

    getChat: (id: string) => request<ChatConversation>(`/api/chats/${id}`),

    createChat: (data?: { type?: "direct" | "group"; name?: string; agentId?: string }) =>
      request<string>("/api/chats", {
        method: "POST",
        body: JSON.stringify(data ?? {}),
      }),

    deleteChat: (id: string) => request<void>(`/api/chats/${id}`, { method: "DELETE" }),

    getHistory: (chatId: string, limit?: number) => {
      const query = limit ? `?limit=${limit}` : "";
      return request<ChatMessageItem[]>(`/api/chats/${chatId}/messages${query}`);
    },

    sendMessage: (chatId: string, content: string) =>
      request<ChatMessageItem>(`/api/chats/${chatId}/messages`, {
        method: "POST",
        body: JSON.stringify({ content }),
      }),
  };
}
