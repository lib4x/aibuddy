import { and, desc, eq } from "drizzle-orm";

import type { ChatConversation, ChatMessageItem } from "@aibuddy/common";
import { AppError, type ChatRepository } from "@aibuddy/core";

import type { DesktopDatabase } from "../db";
import { chatConversation, chatMessage } from "../db/schemas";

const channelsUnsupported = () => AppError.validation("Channels are not supported on desktop");

function toConversation(row: typeof chatConversation.$inferSelect): ChatConversation {
  return {
    id: row.id,
    type: row.type as ChatConversation["type"],
    name: row.name,
    avatar: row.avatar,
    // Channel fields not modeled in desktop SQLite — always null on this platform.
    slug: null,
    description: null,
    topic: null,
    visibility: null,
    defaultAgentId: null,
    nudgeAgentId: null,
    lastMessageContent: row.lastMessageContent,
    lastMessageAt: row.lastMessageAt ? new Date(row.lastMessageAt).toISOString() : null,
    lastMessageSenderType: row.lastMessageSenderType as ChatConversation["lastMessageSenderType"],
    lastMessageSenderId: row.lastMessageSenderId,
    // Single-user desktop doesn't track a creator; the field is nullable by contract.
    createdBy: null,
    createdAt: new Date(row.createdAt).toISOString(),
    isMuted: false,
    isPinned: row.isPinned === 1,
    isArchived: row.isArchived === 1,
    unreadCount: 0,
  };
}

function toMessageItem(row: typeof chatMessage.$inferSelect): ChatMessageItem {
  return {
    id: row.id,
    conversationId: row.conversationId,
    senderType: row.senderType as ChatMessageItem["senderType"],
    senderId: row.senderId,
    parts: row.parts ? JSON.parse(row.parts) : [],
    metadata: row.metadata ? JSON.parse(row.metadata) : null,
    status: row.status as ChatMessageItem["status"],
    isDeleted: row.isDeleted === 1,
    createdAt: new Date(row.createdAt).toISOString(),
  };
}

export function createChatRepository(db: DesktopDatabase): ChatRepository {
  return {
    async list() {
      return db.select().from(chatConversation).orderBy(desc(chatConversation.updatedAt)).all().map(toConversation);
    },

    async get(_userId, conversationId) {
      const row = db.select().from(chatConversation).where(eq(chatConversation.id, conversationId)).get();
      if (!row) return null;
      return toConversation(row);
    },

    async findConversationById(conversationId) {
      // System-actor read (nudge / schedule fire): no membership check. Desktop is
      // single-user, so this is identical to `get` minus the (already-ignored) userId.
      const row = db.select().from(chatConversation).where(eq(chatConversation.id, conversationId)).get();
      if (!row) return null;
      return toConversation(row);
    },

    async create(_userId, data) {
      const type = data.type ?? "direct";

      // One-to-one: reuse the existing direct conversation with this agent (agentId is stored
      // on the conversation row here) instead of creating a duplicate.
      if (type === "direct" && data.agentId) {
        const existing = db
          .select({ id: chatConversation.id })
          .from(chatConversation)
          .where(and(eq(chatConversation.type, "direct"), eq(chatConversation.agentId, data.agentId)))
          .get();
        if (existing) return existing.id;
      }

      const now = Date.now();
      const id = crypto.randomUUID();

      db.insert(chatConversation)
        .values({
          id,
          type,
          name: data.name ?? null,
          avatar: null,
          agentId: data.agentId ?? null,
          lastMessageContent: null,
          lastMessageAt: null,
          lastMessageSenderType: null,
          lastMessageSenderId: null,
          isPinned: 0,
          isArchived: 0,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      return id;
    },

    async remove(_userId, conversationId) {
      db.delete(chatMessage).where(eq(chatMessage.conversationId, conversationId)).run();
      db.delete(chatConversation).where(eq(chatConversation.id, conversationId)).run();
    },

    async clearMessages(conversationId) {
      // Keep the conversation + members; drop only the transcript.
      db.delete(chatMessage).where(eq(chatMessage.conversationId, conversationId)).run();
    },

    async getMessages(conversationId, options) {
      let query = db
        .select()
        .from(chatMessage)
        .where(eq(chatMessage.conversationId, conversationId))
        .orderBy(chatMessage.createdAt);

      if (options?.limit) {
        query = query.limit(options.limit) as typeof query;
      }

      return query.all().map(toMessageItem);
    },

    async sendMessage(conversationId, userId, content, files) {
      const now = Date.now();
      const id = crypto.randomUUID();

      const parts: Array<Record<string, unknown>> = [];
      if (content) parts.push({ type: "text", text: content });
      for (const f of files ?? []) {
        parts.push({ type: "file", path: f.path, filename: f.filename, mediaType: f.mediaType });
      }

      db.insert(chatMessage)
        .values({
          id,
          conversationId,
          senderType: "user",
          senderId: userId,
          parts: JSON.stringify(parts),
          metadata: null,
          status: "completed",
          isDeleted: 0,
          createdAt: now,
        })
        .run();

      db.update(chatConversation)
        .set({
          lastMessageContent: content.slice(0, 200),
          lastMessageAt: now,
          lastMessageSenderType: "user",
          lastMessageSenderId: userId,
          updatedAt: now,
        })
        .where(eq(chatConversation.id, conversationId))
        .run();

      return toMessageItem(db.select().from(chatMessage).where(eq(chatMessage.id, id)).get()!);
    },

    async getAgentMembers() {
      // Desktop: agent is stored as agentId on conversation, no member table
      return [];
    },

    async createAgentMessage(conversationId, agentId) {
      const now = Date.now();
      const id = crypto.randomUUID();

      db.insert(chatMessage)
        .values({
          id,
          conversationId,
          senderType: "agent",
          senderId: agentId,
          parts: JSON.stringify([]),
          metadata: null,
          status: "streaming",
          isDeleted: 0,
          createdAt: now,
        })
        .run();

      // Mirror the PG repo: return id + createdAt (ISO) so message:new broadcasts
      // sort on one clock. Desktop stores epoch ms; convert to ISO for the wire.
      return { id, createdAt: new Date(now).toISOString() };
    },

    async finalizeAgentMessage(messageId, conversationId, agentId, parts, status) {
      const now = Date.now();

      db.update(chatMessage)
        .set({ parts: JSON.stringify(parts), status } as typeof chatMessage.$inferInsert)
        .where(eq(chatMessage.id, messageId))
        .run();

      const textContent = (parts as { type: string; text?: string }[])
        .filter((p) => p.type === "text" && p.text)
        .map((p) => p.text!)
        .join("\n")
        .slice(0, 200);

      db.update(chatConversation)
        .set({
          lastMessageContent: textContent || "[Agent response]",
          lastMessageAt: now,
          lastMessageSenderType: "agent",
          lastMessageSenderId: agentId,
          updatedAt: now,
        })
        .where(eq(chatConversation.id, conversationId))
        .run();
    },

    async getAgentHistory(conversationId) {
      const rows = db
        .select()
        .from(chatMessage)
        .where(eq(chatMessage.conversationId, conversationId))
        .orderBy(chatMessage.createdAt)
        .all();

      return rows.map((row) => ({
        id: row.id,
        role: row.senderType === "agent" ? ("assistant" as const) : ("user" as const),
        parts: row.parts ? JSON.parse(row.parts) : [],
        // Desktop has no team feature (server-gated), so no member deliveries — always the agent's own.
        authorName: null,
      }));
    },

    async getMessage(messageId) {
      const row = db.select().from(chatMessage).where(eq(chatMessage.id, messageId)).get();
      if (!row) return null;
      return toMessageItem(row);
    },

    async finalizeToolPart() {
      // HITL is web-only for now (channels feature stays gated to web).
      throw new Error("HITL tool output not supported on desktop");
    },

    // Channels are web-only for now. Desktop's SQLite schema lacks chat_member
    // and would require a full migration to support multi-member conversations.
    async createChannel() {
      throw channelsUnsupported();
    },
    async updateChannelMeta() {
      throw channelsUnsupported();
    },
    async findChannelBySlug() {
      return null;
    },
    async addMember() {
      throw channelsUnsupported();
    },
    async ensureAgentMember() {
      // No chat_member table on desktop — the agent lives as `agentId` on the
      // conversation row, so there's no roster to idempotently insert into. No-op.
    },
    async removeMember() {
      throw channelsUnsupported();
    },
    async listMembers() {
      return [];
    },
    async getMembership() {
      return null;
    },
  };
}
