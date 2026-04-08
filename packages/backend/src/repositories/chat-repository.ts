import type { ChatConversation, ChatMessageItem } from "@zapvol/common";

export interface ChatMemberInfo {
  type: "agent";
  id: string;
  name: string;
  avatar: string | null;
  emoji: string | null;
  slug: string;
}

export interface AgentMemberInfo {
  id: string;
  slug: string;
  name: string;
  modelId: string | null;
  instructions: string | null;
  tools: string[] | null;
}

export interface ChatRepository {
  list(userId: string): Promise<ChatConversation[]>;
  get(userId: string, conversationId: string): Promise<(ChatConversation & { members?: ChatMemberInfo[] }) | null>;
  create(userId: string, data: { type?: "direct" | "group"; name?: string; agentId?: string }): Promise<string>;
  remove(userId: string, conversationId: string): Promise<void>;
  getMessages(conversationId: string, options?: { limit?: number }): Promise<ChatMessageItem[]>;
  sendMessage(conversationId: string, userId: string, content: string): Promise<ChatMessageItem>;

  // Agent execution support
  getAgentMembers(conversationId: string): Promise<AgentMemberInfo[]>;
  createAgentMessage(conversationId: string, agentId: string): Promise<string>;
  finalizeAgentMessage(
    messageId: string,
    conversationId: string,
    agentId: string,
    parts: unknown[],
    status: "completed" | "error" | "cancelled",
  ): Promise<void>;
  getAgentHistory(conversationId: string): Promise<Array<{ id: string; role: "user" | "assistant"; parts: unknown[] }>>;
}
