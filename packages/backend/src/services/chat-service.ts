import type { ChatConversation, ChatMessageItem } from "@zapvol/common";
import { CHAT_ADMIN_ROLES } from "@zapvol/common";

import { AppError } from "../app-error";
import type { Logger } from "../logger";
import { noopLogger } from "../logger";
import type {
  AddMemberInput,
  ChannelMember,
  ChatMemberInfo,
  ChatRepository,
  CreateChannelInput,
  RemoveMemberInput,
  UpdateChannelInput,
} from "../repositories/chat-repository";

/** Detect Postgres unique-violation errors without importing pg. */
function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code: unknown }).code === "23505";
}

export function createChatService(repo: ChatRepository, log: Logger = noopLogger) {
  async function assertAccess(userId: string, conversationId: string) {
    const conv = await repo.get(userId, conversationId);
    if (!conv) throw AppError.notFound("Conversation not found");
    return conv;
  }

  async function assertMembership(userId: string, conversationId: string) {
    const m = await repo.getMembership(userId, conversationId);
    if (!m) throw AppError.notFound("Conversation not found");
    return m;
  }

  async function assertAdmin(userId: string, conversationId: string) {
    const m = await assertMembership(userId, conversationId);
    if (!CHAT_ADMIN_ROLES.includes(m.role)) throw AppError.forbidden("Admin role required");
    return m;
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

    // ----- HITL tool output -----

    /**
     * Apply a structured output to a pending tool call on an existing
     * assistant message. Returns the updated message + the senderId (used by
     * the caller to identify which agent should run the next round).
     */
    async applyToolOutput(
      userId: string,
      conversationId: string,
      messageId: string,
      toolCallId: string,
      output: unknown,
    ): Promise<{ message: ChatMessageItem; agentId: string }> {
      await assertAccess(userId, conversationId);
      const msg = await repo.getMessage(messageId);
      if (!msg || msg.conversationId !== conversationId) {
        throw AppError.notFound("Message not found");
      }
      if (msg.senderType !== "agent" || !msg.senderId) {
        throw AppError.validation("Tool output can only target an agent message");
      }
      // Repo throws on idempotency violation (already finalized) or missing
      // part — map those into AppError.conflict for friendlier client surface.
      let updated: ChatMessageItem;
      try {
        updated = await repo.finalizeToolPart(messageId, toolCallId, output);
      } catch (err) {
        const message = err instanceof Error ? err.message : "Failed to apply tool output";
        throw AppError.conflict(message);
      }
      log.info("chat.toolOutputApplied", { conversationId, messageId, toolCallId });
      return { message: updated, agentId: msg.senderId };
    },

    // ----- Channel operations -----

    async createChannel(userId: string, data: CreateChannelInput): Promise<string> {
      const existing = await repo.findChannelBySlug(data.slug);
      if (existing) throw AppError.conflict(`Channel #${data.slug} already exists`);

      let conversationId: string;
      try {
        conversationId = await repo.createChannel(userId, data);
      } catch (err) {
        // Race window: another request inserted the same slug between findChannelBySlug
        // and our insert. PG unique index catches it; translate to a friendly conflict.
        if (isUniqueViolation(err)) {
          throw AppError.conflict(`Channel #${data.slug} already exists`);
        }
        throw err;
      }
      log.info("channel.created", { conversationId, userId, slug: data.slug });
      return conversationId;
    },

    async updateChannel(userId: string, conversationId: string, data: UpdateChannelInput): Promise<void> {
      // Validate this conversation actually IS a channel before mutating
      // channel-specific fields. Without this, a direct/group chat ID would
      // silently accept slug/description/visibility writes.
      const conv = await repo.get(userId, conversationId);
      if (!conv) throw AppError.notFound("Conversation not found");
      if (conv.type !== "channel") {
        throw AppError.validation("This conversation is not a channel");
      }
      await assertAdmin(userId, conversationId);
      await repo.updateChannelMeta(conversationId, data);
      log.info("channel.updated", { conversationId, userId });
    },

    async addMember(userId: string, conversationId: string, member: AddMemberInput): Promise<void> {
      await assertAdmin(userId, conversationId);
      await repo.addMember(conversationId, member);
      log.info("channel.memberAdded", { conversationId, userId, member });
    },

    async removeMember(userId: string, conversationId: string, target: RemoveMemberInput): Promise<void> {
      // Self-leave is allowed for any member; otherwise admin-only.
      const isSelfLeave = target.userId !== undefined && target.userId === userId;
      if (isSelfLeave) {
        const my = await assertMembership(userId, conversationId);
        // Last-owner guard: prevent the only owner from leaving and orphaning
        // the channel (no one would be able to edit meta or invite again).
        if (my.role === "owner") {
          const members = await repo.listMembers(conversationId);
          const otherOwners = members.filter((m) => m.role === "owner" && !(m.type === "user" && m.id === userId));
          if (otherOwners.length === 0) {
            throw AppError.validation(
              "You are the only owner — transfer ownership to another member or delete the channel before leaving.",
            );
          }
        }
      } else {
        await assertAdmin(userId, conversationId);
      }
      await repo.removeMember(conversationId, target);
      log.info("channel.memberRemoved", { conversationId, userId, target });
    },

    async listMembers(userId: string, conversationId: string): Promise<ChannelMember[]> {
      await assertMembership(userId, conversationId);
      return repo.listMembers(conversationId);
    },
  };
}

export type ChatServiceInstance = ReturnType<typeof createChatService>;
