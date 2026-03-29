import type { ChatConversation, ChatMessageItem } from "@zapvol/common";

export interface ChatService {
  listChats(): Promise<ChatConversation[]>;
  getChat(id: string): Promise<ChatConversation>;
  createChat(data?: { type?: "direct" | "group"; name?: string; agentId?: string }): Promise<string>;
  deleteChat(id: string): Promise<void>;
  getHistory(chatId: string, limit?: number): Promise<ChatMessageItem[]>;
  sendMessage(chatId: string, content: string): Promise<ChatMessageItem>;
}
