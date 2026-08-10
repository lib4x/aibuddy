import type {
  ChannelMember,
  ChatConversation,
  ChatConversationDetail,
  ChatMessageItem,
  Preferences,
} from "@aibuddy/common";

import type { AddChannelMemberData, CreateChannelData, UpdateChannelData } from "@/contracts/chat.contract";

import type { RequestFn } from "../request";

export function createChatModule(request: RequestFn) {
  return {
    listChats: () => request<ChatConversation[]>("/api/chats"),

    getChat: (id: string) => request<ChatConversationDetail>(`/api/chats/${id}`),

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

    // Channels
    createChannel: (data: CreateChannelData) =>
      request<string>("/api/chats/channels", {
        method: "POST",
        body: JSON.stringify(data),
      }),

    updateChannel: (channelId: string, data: UpdateChannelData) =>
      request<void>(`/api/chats/channels/${channelId}`, {
        method: "PATCH",
        body: JSON.stringify(data),
      }),

    listMembers: (channelId: string) => request<ChannelMember[]>(`/api/chats/${channelId}/members`),

    addMember: (channelId: string, data: AddChannelMemberData) =>
      request<void>(`/api/chats/${channelId}/members`, {
        method: "POST",
        body: JSON.stringify(data),
      }),

    removeUserMember: (channelId: string, userId: string) =>
      request<void>(`/api/chats/${channelId}/members/users/${userId}`, { method: "DELETE" }),

    removeAgentMember: (channelId: string, agentId: string) =>
      request<void>(`/api/chats/${channelId}/members/agents/${agentId}`, { method: "DELETE" }),

    getConversationPreferences: (conversationId: string) =>
      request<Preferences | null>(`/api/chats/${conversationId}/preferences`),

    saveConversationPreferences: (conversationId: string, preferences: Preferences) =>
      request<void>(`/api/chats/${conversationId}/preferences`, {
        method: "PUT",
        body: JSON.stringify(preferences),
      }),
  };
}
