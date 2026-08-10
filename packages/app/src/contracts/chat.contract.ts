import type { z } from "zod";

import type {
  addChannelMemberSchema,
  ChannelMember,
  ChatConversation,
  ChatConversationDetail,
  ChatMessageItem,
  createChannelSchema,
  Preferences,
  updateChannelSchema,
} from "@aibuddy/common";

// Use z.input so fields with `default(...)` are optional on the client side.
export type CreateChannelData = z.input<typeof createChannelSchema>;
export type UpdateChannelData = z.input<typeof updateChannelSchema>;
export type AddChannelMemberData = z.input<typeof addChannelMemberSchema>;

export interface ChatClient {
  listChats(): Promise<ChatConversation[]>;
  getChat(id: string): Promise<ChatConversationDetail>;
  createChat(data?: { type?: "direct" | "group"; name?: string; agentId?: string }): Promise<string>;
  deleteChat(id: string): Promise<void>;
  getHistory(chatId: string, limit?: number): Promise<ChatMessageItem[]>;
  sendMessage(chatId: string, content: string): Promise<ChatMessageItem>;

  // Channels
  createChannel(data: CreateChannelData): Promise<string>;
  updateChannel(channelId: string, data: UpdateChannelData): Promise<void>;
  listMembers(channelId: string): Promise<ChannelMember[]>;
  addMember(channelId: string, data: AddChannelMemberData): Promise<void>;
  removeUserMember(channelId: string, userId: string): Promise<void>;
  removeAgentMember(channelId: string, agentId: string): Promise<void>;

  // Per-conversation preference override (latest revision; null = inherit defaults)
  getConversationPreferences(conversationId: string): Promise<Preferences | null>;
  saveConversationPreferences(conversationId: string, preferences: Preferences): Promise<void>;
}
