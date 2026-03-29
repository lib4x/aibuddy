import { and, eq } from "drizzle-orm";

import type { ChatConversation, ChatMessageItem } from "@zapvol/common";

import { AppError } from "@/lib/app-error";
import type { Database } from "@/db";
import { chatConversation, chatMember, chatMessage } from "@/db/schema";
import { toChatMessage, toConversation, toConversationFromMembership } from "@/mappers/chat-mapper";

export function createChatService(db: Database) {
  /** Verify user is a member of the conversation, throw NOT_FOUND if not */
  async function assertMembership(userId: string, conversationId: string) {
    const membership = await db.query.chatMember.findFirst({
      where: and(eq(chatMember.conversationId, conversationId), eq(chatMember.userId, userId)),
    });
    if (!membership) throw AppError.notFound("Conversation not found");
    return membership;
  }

  return {
    async list(userId: string): Promise<ChatConversation[]> {
      const memberships = await db.query.chatMember.findMany({
        where: eq(chatMember.userId, userId),
        with: { conversation: true },
        orderBy: (m, { desc }) => desc(m.joinedAt),
      });

      return memberships.map(toConversationFromMembership);
    },

    async create(
      userId: string,
      data: { type?: "direct" | "group"; name?: string; agentId?: string },
    ): Promise<string> {
      const [conv] = await db
        .insert(chatConversation)
        .values({
          type: data.type ?? "direct",
          name: data.name ?? null,
          createdBy: userId,
        })
        .returning();

      // Add creator as owner
      await db.insert(chatMember).values({
        conversationId: conv.id,
        memberType: "user",
        userId,
        role: "owner",
      });

      // Add agent as member if specified
      if (data.agentId) {
        await db.insert(chatMember).values({
          conversationId: conv.id,
          memberType: "agent",
          agentId: data.agentId,
          role: "member",
        });
      }

      return conv.id;
    },

    async get(userId: string, conversationId: string): Promise<ChatConversation> {
      const membership = await assertMembership(userId, conversationId);

      const conv = await db.query.chatConversation.findFirst({
        where: eq(chatConversation.id, conversationId),
      });

      if (!conv) throw AppError.notFound("Conversation not found");

      return toConversation(conv, membership);
    },

    async remove(userId: string, conversationId: string): Promise<null> {
      await assertMembership(userId, conversationId);
      await db.delete(chatConversation).where(eq(chatConversation.id, conversationId));
      return null;
    },

    async getMessages(
      userId: string,
      conversationId: string,
      options?: { limit?: number },
    ): Promise<ChatMessageItem[]> {
      await assertMembership(userId, conversationId);

      const limit = options?.limit ?? 50;

      const rows = await db.query.chatMessage.findMany({
        where: and(eq(chatMessage.conversationId, conversationId), eq(chatMessage.isDeleted, false)),
        orderBy: (m, { asc }) => asc(m.createdAt),
        limit,
      });

      return rows.map(toChatMessage);
    },

    async sendMessage(userId: string, conversationId: string, data: { content: string }): Promise<ChatMessageItem> {
      await assertMembership(userId, conversationId);

      const [msg] = await db
        .insert(chatMessage)
        .values({
          conversationId,
          senderType: "user",
          senderId: userId,
          parts: [{ type: "text", text: data.content }],
          status: "completed",
        })
        .returning();

      // Update conversation last message info
      await db
        .update(chatConversation)
        .set({
          lastMessageContent: data.content.slice(0, 200),
          lastMessageAt: new Date(),
          lastMessageSenderType: "user",
          lastMessageSenderId: userId,
          updatedAt: new Date(),
        })
        .where(eq(chatConversation.id, conversationId));

      return toChatMessage(msg);
    },
  };
}

export type ChatService = ReturnType<typeof createChatService>;
