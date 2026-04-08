import type { ChatConversation, ChatMessageItem } from "@zapvol/common";

import { AppError } from "../app-error";
import type { Logger } from "../logger";
import { noopLogger } from "../logger";
import type { ChatMemberInfo, ChatRepository } from "../repositories/chat-repository";

export function createChatService(repo: ChatRepository, log: Logger = noopLogger) {
  async function assertAccess(userId: string, conversationId: string) {
    const conv = await repo.get(userId, conversationId);
    if (!conv) throw AppError.notFound("Conversation not found");
    return conv;
  }

  return {
    async list(userId: string): Promise<ChatConversation[]> {
      return repo.list(userId);
    },

    async create(
      userId: string,
      data: { type?: "direct" | "group"; name?: string; agentId?: string },
    ): Promise<string> {
      const conversationId = await repo.create(userId, data);
      log.info("chat.created", { conversationId, userId });
      return conversationId;
    },

    async get(userId: string, conversationId: string): Promise<ChatConversation & { members?: ChatMemberInfo[] }> {
      return assertAccess(userId, conversationId);
    },

    async remove(userId: string, conversationId: string): Promise<void> {
      await assertAccess(userId, conversationId);
      await repo.remove(userId, conversationId);
      log.info("chat.removed", { conversationId, userId });
    },

    async getMessages(
      userId: string,
      conversationId: string,
      options?: { limit?: number },
    ): Promise<ChatMessageItem[]> {
      await assertAccess(userId, conversationId);
      return repo.getMessages(conversationId, options);
    },

    async sendMessage(userId: string, conversationId: string, content: string): Promise<ChatMessageItem> {
      await assertAccess(userId, conversationId);
      const message = await repo.sendMessage(conversationId, userId, content);
      log.info("chat.messageSent", { conversationId, userId });
      return message;
    },

    // Agent execution support
    async getAgentMembers(conversationId: string) {
      return repo.getAgentMembers(conversationId);
    },

    async createAgentMessage(conversationId: string, agentId: string): Promise<string> {
      return repo.createAgentMessage(conversationId, agentId);
    },

    async finalizeAgentMessage(
      messageId: string,
      conversationId: string,
      agentId: string,
      parts: unknown[],
      status: "completed" | "error" | "cancelled",
    ): Promise<void> {
      return repo.finalizeAgentMessage(messageId, conversationId, agentId, parts, status);
    },

    async getAgentHistory(conversationId: string) {
      return repo.getAgentHistory(conversationId);
    },
  };
}

export type ChatServiceInstance = ReturnType<typeof createChatService>;
