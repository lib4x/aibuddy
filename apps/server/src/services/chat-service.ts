import { and, eq } from "drizzle-orm";

import type { ChatConversation, ChatMessageItem } from "@zapvol/common";

import { AppError } from "@/lib/app-error";
import { createLogger } from "@/lib/logger";
import type { Database } from "@/db";
import { agent, chatConversation, chatMember, chatMessage } from "@/db/schema";
import { toChatMessage, toConversation, toConversationFromMembership } from "@/mappers/chat-mapper";

const log = createLogger("chat-service");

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
        with: {
          conversation: {
            with: {
              members: {
                where: eq(chatMember.memberType, "agent"),
                with: { agent: true },
                limit: 1,
              },
            },
          },
        },
        orderBy: (m, { desc }) => desc(m.joinedAt),
      });

      return memberships.map((m) => {
        const conv = toConversationFromMembership(m);
        const agentMember = (m.conversation as any).members?.[0];
        if (agentMember?.agent) {
          const agentConfig = agentMember.agent.config as Record<string, unknown> | null;
          conv.otherMember = {
            type: "agent",
            id: agentMember.agent.id,
            name: agentMember.agent.name,
            avatar: agentMember.agent.avatar,
            emoji: (agentConfig?.emoji as string) ?? null,
            slug: agentMember.agent.slug,
          };
        }
        return conv;
      });
    },

    async create(
      userId: string,
      data: { type?: "direct" | "group"; name?: string; agentId?: string },
    ): Promise<string> {
      // Resolve agent — accept UUID or slug
      let resolvedAgentId: string | undefined;
      let agentName: string | null = null;

      if (data.agentId) {
        // Try UUID first, then slug
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.agentId);
        const agentRow = isUuid
          ? await db.query.agent.findFirst({ where: eq(agent.id, data.agentId) })
          : await db.query.agent.findFirst({ where: eq(agent.slug, data.agentId) });

        if (!agentRow) throw AppError.notFound(`Agent "${data.agentId}" not found`);
        resolvedAgentId = agentRow.id;
        agentName = agentRow.name;
      }

      const [conv] = await db
        .insert(chatConversation)
        .values({
          type: data.type ?? "direct",
          name: data.name ?? agentName,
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

      // Add agent as member if resolved
      if (resolvedAgentId) {
        await db.insert(chatMember).values({
          conversationId: conv.id,
          memberType: "agent",
          agentId: resolvedAgentId,
          role: "member",
        });
      }

      log.info("conversation.created", { conversationId: conv.id, agentId: resolvedAgentId });
      return conv.id;
    },

    async get(userId: string, conversationId: string): Promise<ChatConversation> {
      const membership = await assertMembership(userId, conversationId);

      const conv = await db.query.chatConversation.findFirst({
        where: eq(chatConversation.id, conversationId),
      });

      if (!conv) throw AppError.notFound("Conversation not found");

      // Load agent members for profile display
      const agentMembers = await db.query.chatMember.findMany({
        where: and(eq(chatMember.conversationId, conversationId), eq(chatMember.memberType, "agent")),
        with: { agent: true },
      });

      const members = agentMembers
        .filter((m) => m.agent)
        .map((m) => {
          const agentConfig = m.agent!.config as Record<string, unknown> | null;
          return {
            type: "agent" as const,
            id: m.agent!.id,
            name: m.agent!.name,
            avatar: m.agent!.avatar,
            emoji: (agentConfig?.emoji as string) ?? null,
            slug: m.agent!.slug,
          };
        });

      return { ...toConversation(conv, membership), members };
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

    // ========================================================================
    // Agent execution support
    // ========================================================================

    /**
     * Get agent members of a conversation. Used to determine which agent
     * to invoke when a user sends a message.
     */
    async getAgentMembers(conversationId: string) {
      const members = await db.query.chatMember.findMany({
        where: and(eq(chatMember.conversationId, conversationId), eq(chatMember.memberType, "agent")),
        with: { agent: true },
      });

      return members
        .filter((m) => m.agent)
        .map((m) => ({
          id: m.agent!.id,
          slug: m.agent!.slug,
          name: m.agent!.name,
          modelId: m.agent!.modelId,
          instructions: m.agent!.instructions,
          tools: m.agent!.tools as string[] | null,
        }));
    },

    /**
     * Insert an agent message with streaming status. Returns the message ID.
     * Called at the start of agent execution.
     */
    async createAgentMessage(conversationId: string, agentId: string): Promise<string> {
      const [msg] = await db
        .insert(chatMessage)
        .values({
          conversationId,
          senderType: "agent",
          senderId: agentId,
          parts: [],
          status: "streaming",
        })
        .returning();

      return msg.id;
    },

    /**
     * Finalize an agent message: update parts and status.
     * Called when agent stream completes.
     */
    async finalizeAgentMessage(
      messageId: string,
      conversationId: string,
      agentId: string,
      parts: unknown[],
      status: "completed" | "error" | "cancelled",
    ): Promise<void> {
      const now = new Date();

      await db.update(chatMessage).set({ parts, status, updatedAt: now }).where(eq(chatMessage.id, messageId));

      // Extract text for lastMessageContent
      const textContent = (parts as { type: string; text?: string }[])
        .filter((p) => p.type === "text" && p.text)
        .map((p) => p.text!)
        .join("\n")
        .slice(0, 200);

      await db
        .update(chatConversation)
        .set({
          lastMessageContent: textContent || "[Agent response]",
          lastMessageAt: now,
          lastMessageSenderType: "agent",
          lastMessageSenderId: agentId,
          updatedAt: now,
        })
        .where(eq(chatConversation.id, conversationId));

      log.info("agent_message.finalized", { messageId, conversationId, status });
    },

    /**
     * Load conversation history in a format suitable for agent execution.
     * Returns messages ordered by creation time.
     */
    async getAgentHistory(conversationId: string): Promise<
      Array<{
        id: string;
        role: "user" | "assistant";
        parts: unknown[];
      }>
    > {
      const rows = await db.query.chatMessage.findMany({
        where: and(eq(chatMessage.conversationId, conversationId), eq(chatMessage.isDeleted, false)),
        orderBy: (m, { asc }) => asc(m.createdAt),
      });

      return rows.map((row) => ({
        id: row.id,
        // Map member types to LLM roles: agent → assistant, user → user
        role: row.senderType === "agent" ? ("assistant" as const) : ("user" as const),
        parts: row.parts as unknown[],
      }));
    },

    /** Assert membership (exposed for chat execution service) */
    assertMembership,
  };
}

export type ChatService = ReturnType<typeof createChatService>;
