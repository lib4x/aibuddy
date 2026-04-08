import { and, eq } from "drizzle-orm";

import type { ChatRepository } from "@zapvol/backend";

import type { Database } from "@/db";
import { agent, chatConversation, chatMember, chatMessage } from "@/db/schemas";
import { toChatMessage, toConversation, toConversationFromMembership } from "@/mappers/chat-mapper";

export function createChatRepository(db: Database): ChatRepository {
  return {
    async list(userId) {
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
        const agentMember = (m.conversation as Record<string, unknown>).members as
          | Array<Record<string, unknown>>
          | undefined;
        const first = agentMember?.[0];
        if (first?.agent) {
          const a = first.agent as Record<string, unknown>;
          const agentConfig = a.config as Record<string, unknown> | null;
          conv.otherMember = {
            type: "agent",
            id: a.id as string,
            name: a.name as string,
            avatar: (a.avatar as string) ?? null,
            emoji: (agentConfig?.emoji as string) ?? null,
            slug: a.slug as string,
          };
        }
        return conv;
      });
    },

    async get(userId, conversationId) {
      const membership = await db.query.chatMember.findFirst({
        where: and(eq(chatMember.conversationId, conversationId), eq(chatMember.userId, userId)),
      });
      if (!membership) return null;

      const conv = await db.query.chatConversation.findFirst({
        where: eq(chatConversation.id, conversationId),
      });
      if (!conv) return null;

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

    async create(userId, data) {
      let resolvedAgentId: string | undefined;
      let agentName: string | null = null;

      if (data.agentId) {
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.agentId);
        const agentRow = isUuid
          ? await db.query.agent.findFirst({ where: eq(agent.id, data.agentId) })
          : await db.query.agent.findFirst({ where: eq(agent.slug, data.agentId) });
        if (agentRow) {
          resolvedAgentId = agentRow.id;
          agentName = agentRow.name;
        }
      }

      const [conv] = await db
        .insert(chatConversation)
        .values({ type: data.type ?? "direct", name: data.name ?? agentName, createdBy: userId })
        .returning();

      await db.insert(chatMember).values({ conversationId: conv.id, memberType: "user", userId, role: "owner" });

      if (resolvedAgentId) {
        await db
          .insert(chatMember)
          .values({ conversationId: conv.id, memberType: "agent", agentId: resolvedAgentId, role: "member" });
      }

      return conv.id;
    },

    async remove(_userId, conversationId) {
      await db.delete(chatConversation).where(eq(chatConversation.id, conversationId));
    },

    async getMessages(conversationId, options) {
      const limit = options?.limit ?? 50;
      const rows = await db.query.chatMessage.findMany({
        where: and(eq(chatMessage.conversationId, conversationId), eq(chatMessage.isDeleted, false)),
        orderBy: (m, { asc }) => asc(m.createdAt),
        limit,
      });
      return rows.map(toChatMessage);
    },

    async sendMessage(conversationId, userId, content) {
      const [msg] = await db
        .insert(chatMessage)
        .values({
          conversationId,
          senderType: "user",
          senderId: userId,
          parts: [{ type: "text", text: content }],
          status: "completed",
        })
        .returning();

      await db
        .update(chatConversation)
        .set({
          lastMessageContent: content.slice(0, 200),
          lastMessageAt: new Date(),
          lastMessageSenderType: "user",
          lastMessageSenderId: userId,
          updatedAt: new Date(),
        })
        .where(eq(chatConversation.id, conversationId));

      return toChatMessage(msg);
    },

    async getAgentMembers(conversationId) {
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

    async createAgentMessage(conversationId, agentId) {
      const [msg] = await db
        .insert(chatMessage)
        .values({ conversationId, senderType: "agent", senderId: agentId, parts: [], status: "streaming" })
        .returning();
      return msg.id;
    },

    async finalizeAgentMessage(messageId, conversationId, agentId, parts, status) {
      const now = new Date();
      await db.update(chatMessage).set({ parts, status, updatedAt: now }).where(eq(chatMessage.id, messageId));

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
    },

    async getAgentHistory(conversationId) {
      const rows = await db.query.chatMessage.findMany({
        where: and(eq(chatMessage.conversationId, conversationId), eq(chatMessage.isDeleted, false)),
        orderBy: (m, { asc }) => asc(m.createdAt),
      });

      return rows.map((row) => ({
        id: row.id,
        role: row.senderType === "agent" ? ("assistant" as const) : ("user" as const),
        parts: row.parts as unknown[],
      }));
    },
  };
}
