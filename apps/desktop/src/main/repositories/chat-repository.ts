import { and, eq } from "drizzle-orm";

import type { ChannelMember, ChatConversation, ChatMessageItem } from "@aibuddy/common";
import type { AgentMemberInfo, ChatRepository } from "@aibuddy/core";

import type { DesktopDatabase } from "../db";
import { agent, chatConversation, chatMember, chatMessage } from "../db/schemas";

const LOCAL_USER_ID = "local-user";

type AgentRow = typeof agent.$inferSelect;

function toConversation(row: typeof chatConversation.$inferSelect): ChatConversation {
  return {
    id: row.id,
    type: row.type as ChatConversation["type"],
    name: row.name,
    avatar: row.avatar,
    slug: row.slug,
    description: row.description,
    topic: row.topic,
    visibility: row.visibility as ChatConversation["visibility"],
    // Channels store the lead in default_agent_id; direct chats bind via agent_id.
    // Exposed as defaultAgentId so the orchestrator resolves the responder uniformly.
    defaultAgentId: row.defaultAgentId ?? row.agentId ?? null,
    nudgeAgentId: row.nudgeAgentId,
    lastMessageContent: row.lastMessageContent,
    lastMessageAt: row.lastMessageAt ? new Date(row.lastMessageAt).toISOString() : null,
    lastMessageSenderType: row.lastMessageSenderType as ChatConversation["lastMessageSenderType"],
    lastMessageSenderId: row.lastMessageSenderId,
    createdBy: row.createdBy,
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

function toAgentMemberInfo(row: AgentRow): AgentMemberInfo {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    modelId: row.modelId ?? null,
    instructions: row.instructions ?? null,
    tools: row.tools ? (JSON.parse(row.tools) as string[]) : null,
  };
}

export function createChatRepository(db: DesktopDatabase): ChatRepository {
  return {
    async list() {
      return db.select().from(chatConversation).orderBy(chatConversation.updatedAt).all().reverse().map(toConversation);
    },

    async get(_userId, conversationId) {
      const row = db.select().from(chatConversation).where(eq(chatConversation.id, conversationId)).get();
      if (!row) return null;
      const conv = toConversation(row);
      if (row.type !== "channel") return conv;
      // Channel detail includes the agent roster (avatars for the header).
      const members = db
        .select({ id: agent.id, name: agent.name, avatar: agent.avatar, slug: agent.slug })
        .from(chatMember)
        .innerJoin(agent, eq(chatMember.agentId, agent.id))
        .where(and(eq(chatMember.conversationId, conversationId), eq(chatMember.memberType, "agent")))
        .all();
      return {
        ...conv,
        members: members.map((m) => ({
          type: "agent" as const,
          id: m.id,
          name: m.name,
          avatar: m.avatar,
          slug: m.slug,
        })),
      };
    },

    async findConversationById(conversationId) {
      const row = db.select().from(chatConversation).where(eq(chatConversation.id, conversationId)).get();
      return row ? toConversation(row) : null;
    },

    async create(_userId, data) {
      const type = data.type ?? "direct";

      // One-to-one: reuse the existing direct conversation with this agent.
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
          agentId: data.agentId ?? null,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      return id;
    },

    async remove(_userId, conversationId) {
      db.delete(chatMessage).where(eq(chatMessage.conversationId, conversationId)).run();
      db.delete(chatMember).where(eq(chatMember.conversationId, conversationId)).run();
      db.delete(chatConversation).where(eq(chatConversation.id, conversationId)).run();
    },

    async clearMessages(conversationId) {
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

    async getAgentMembers(conversationId) {
      // Channel: the agent roster (the specialists the lead delegates to).
      const rows = db
        .select({
          id: agent.id,
          slug: agent.slug,
          name: agent.name,
          modelId: agent.modelId,
          instructions: agent.instructions,
          tools: agent.tools,
        })
        .from(chatMember)
        .innerJoin(agent, eq(chatMember.agentId, agent.id))
        .where(and(eq(chatMember.conversationId, conversationId), eq(chatMember.memberType, "agent")))
        .all();
      if (rows.length > 0) {
        return rows.map((r) => ({
          id: r.id,
          slug: r.slug,
          name: r.name,
          modelId: r.modelId ?? null,
          instructions: r.instructions ?? null,
          tools: r.tools ? (JSON.parse(r.tools) as string[]) : null,
        }));
      }
      // Direct chat: the single bound agent on the conversation row.
      const conv = db
        .select({ agentId: chatConversation.agentId })
        .from(chatConversation)
        .where(eq(chatConversation.id, conversationId))
        .get();
      if (!conv?.agentId) return [];
      const a = db.select().from(agent).where(eq(agent.id, conv.agentId)).get();
      return a ? [toAgentMemberInfo(a)] : [];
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

      // Best-effort author attribution: map agent sender ids → agent name so the
      // coordinator can tell which member delivered what across turns. A member
      // whose runtime id isn't a persisted agent falls back to null.
      const agentIds = [...new Set(rows.filter((r) => r.senderType === "agent" && r.senderId).map((r) => r.senderId!))];
      const nameById = new Map<string, string>();
      for (const aid of agentIds) {
        const a = db.select({ name: agent.name }).from(agent).where(eq(agent.id, aid)).get();
        if (a) nameById.set(aid, a.name);
      }

      return rows.map((row) => ({
        id: row.id,
        role: row.senderType === "agent" ? ("assistant" as const) : ("user" as const),
        parts: row.parts ? JSON.parse(row.parts) : [],
        authorName: row.senderType === "agent" && row.senderId ? (nameById.get(row.senderId) ?? null) : null,
      }));
    },

    async getMessage(messageId) {
      const row = db.select().from(chatMessage).where(eq(chatMessage.id, messageId)).get();
      if (!row) return null;
      return toMessageItem(row);
    },

    async finalizeToolPart() {
      // HITL is web-only for now.
      throw new Error("HITL tool output not supported on desktop");
    },

    // ── Channels / members ────────────────────────────────────────────────────

    async createChannel(userId, data) {
      const now = Date.now();
      const id = crypto.randomUUID();
      db.insert(chatConversation)
        .values({
          id,
          type: "channel",
          name: data.name ?? null,
          createdBy: userId,
          slug: data.slug,
          description: data.description ?? null,
          topic: data.topic ?? null,
          visibility: data.visibility,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      // Creator joins as owner so membership checks + rosters see them.
      db.insert(chatMember)
        .values({
          id: crypto.randomUUID(),
          conversationId: id,
          memberType: "user",
          userId,
          role: "owner",
          joinedAt: now,
        })
        .run();
      return id;
    },

    async updateChannelMeta(conversationId, data) {
      const set: Partial<typeof chatConversation.$inferInsert> = { updatedAt: Date.now() };
      if (data.name !== undefined) set.name = data.name;
      if (data.description !== undefined) set.description = data.description;
      if (data.topic !== undefined) set.topic = data.topic;
      if (data.visibility !== undefined) set.visibility = data.visibility;
      if (data.defaultAgentId !== undefined) set.defaultAgentId = data.defaultAgentId;
      if (data.nudgeAgentId !== undefined) set.nudgeAgentId = data.nudgeAgentId;
      db.update(chatConversation).set(set).where(eq(chatConversation.id, conversationId)).run();
    },

    async findChannelBySlug(slug) {
      const row = db
        .select({ id: chatConversation.id })
        .from(chatConversation)
        .where(eq(chatConversation.slug, slug))
        .get();
      return row ? { id: row.id } : null;
    },

    async addMember(conversationId, member) {
      // Idempotent: skip if this user / agent is already on the roster.
      const dupe = member.agentId
        ? db
            .select({ id: chatMember.id })
            .from(chatMember)
            .where(and(eq(chatMember.conversationId, conversationId), eq(chatMember.agentId, member.agentId)))
            .get()
        : member.userId
          ? db
              .select({ id: chatMember.id })
              .from(chatMember)
              .where(and(eq(chatMember.conversationId, conversationId), eq(chatMember.userId, member.userId)))
              .get()
          : undefined;
      if (dupe) return;

      db.insert(chatMember)
        .values({
          id: crypto.randomUUID(),
          conversationId,
          memberType: member.agentId ? "agent" : "user",
          userId: member.userId ?? null,
          agentId: member.agentId ?? null,
          role: member.role ?? "member",
          joinedAt: Date.now(),
        })
        .run();
    },

    async ensureAgentMember(conversationId, agentId) {
      const dupe = db
        .select({ id: chatMember.id })
        .from(chatMember)
        .where(and(eq(chatMember.conversationId, conversationId), eq(chatMember.agentId, agentId)))
        .get();
      if (dupe) return;
      db.insert(chatMember)
        .values({
          id: crypto.randomUUID(),
          conversationId,
          memberType: "agent",
          agentId,
          role: "member",
          joinedAt: Date.now(),
        })
        .run();
    },

    async removeMember(conversationId, member) {
      if (member.agentId) {
        db.delete(chatMember)
          .where(and(eq(chatMember.conversationId, conversationId), eq(chatMember.agentId, member.agentId)))
          .run();
      } else if (member.userId) {
        db.delete(chatMember)
          .where(and(eq(chatMember.conversationId, conversationId), eq(chatMember.userId, member.userId)))
          .run();
      }
    },

    async listMembers(conversationId) {
      const rows = db.select().from(chatMember).where(eq(chatMember.conversationId, conversationId)).all();
      return rows.map((m): ChannelMember => {
        if (m.memberType === "agent" && m.agentId) {
          const a = db.select().from(agent).where(eq(agent.id, m.agentId)).get();
          return {
            type: "agent",
            id: m.agentId,
            role: m.role as ChannelMember["role"],
            name: a?.name ?? null,
            avatar: a?.avatar ?? null,
            joinedAt: new Date(m.joinedAt).toISOString(),
            slug: a?.slug,
            description: a?.description ?? null,
          };
        }
        // User member — single-user desktop resolves to the local user.
        return {
          type: "user",
          id: m.userId ?? LOCAL_USER_ID,
          role: m.role as ChannelMember["role"],
          name: "You",
          avatar: null,
          joinedAt: new Date(m.joinedAt).toISOString(),
          username: "local",
          email: null,
        };
      });
    },

    async getMembership(userId, conversationId) {
      const row = db
        .select({ role: chatMember.role, joinedAt: chatMember.joinedAt })
        .from(chatMember)
        .where(and(eq(chatMember.conversationId, conversationId), eq(chatMember.userId, userId)))
        .get();
      if (!row) return null;
      return { role: row.role as ChannelMember["role"], joinedAt: new Date(row.joinedAt).toISOString() };
    },
  };
}
