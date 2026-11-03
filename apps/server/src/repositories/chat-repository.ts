import { and, eq, gt, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { ChatMemberRole } from "@aibuddy/common";
import { CHAT_ACTIVITY_EVENT, CHAT_NUDGE_TRIGGER } from "@aibuddy/common";
import type { ChannelMember, ChatRepository } from "@aibuddy/core";

import type { Database } from "@/db";
import {
  agent,
  chatConversation,
  chatMember,
  chatMessage,
  studioPreview,
  taskCompactionSnapshot,
  taskToolCompaction,
  team,
  teamMember,
} from "@/db/schemas";
import { chatWakeAction } from "@/db/schemas/chat-wake-action";
import { toToolKeys } from "@/mappers/agent-mapper";
import {
  toChatMessage,
  toConversation,
  toConversationFromMembership,
  toConversationSystem,
} from "@/mappers/chat-mapper";

import { insertTriggerEvent } from "./trigger-repository";

export interface ChatMessageLease {
  actionId: string;
  token: string;
}

export function createChatRepository(db: Database, messageLease?: ChatMessageLease): ChatRepository {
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
          conv.otherMember = {
            type: "agent",
            id: a.id as string,
            name: a.name as string,
            avatar: (a.avatar as string) ?? null,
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
        .map((m) => ({
          type: "agent" as const,
          id: m.agent!.id,
          name: m.agent!.name,
          avatar: m.agent!.avatar,
          slug: m.agent!.slug,
        }));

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

      const type = data.type ?? "direct";

      // One-to-one: a user has at most ONE direct conversation per agent. Reuse the existing
      // one instead of inserting a duplicate — match a direct conv where BOTH this user and
      // this agent are members.
      if (type === "direct" && resolvedAgentId) {
        const cmUser = alias(chatMember, "cm_user");
        const cmAgent = alias(chatMember, "cm_agent");
        const [existing] = await db
          .select({ id: chatConversation.id })
          .from(chatConversation)
          .innerJoin(
            cmUser,
            and(
              eq(cmUser.conversationId, chatConversation.id),
              eq(cmUser.memberType, "user"),
              eq(cmUser.userId, userId),
            ),
          )
          .innerJoin(
            cmAgent,
            and(
              eq(cmAgent.conversationId, chatConversation.id),
              eq(cmAgent.memberType, "agent"),
              eq(cmAgent.agentId, resolvedAgentId),
            ),
          )
          .where(eq(chatConversation.type, "direct"))
          .limit(1);
        if (existing) return existing.id;
      }

      const [conv] = await db
        .insert(chatConversation)
        .values({ type, name: data.name ?? agentName, createdBy: userId })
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
      // Chat compaction rows are polymorphic (no FK to chat_conversation) — delete
      // this conversation's scope explicitly. chat_message / chat_member still
      // cascade via their FKs.
      await db
        .delete(taskToolCompaction)
        .where(and(eq(taskToolCompaction.sourceType, "chat"), eq(taskToolCompaction.sourceId, conversationId)));
      await db
        .delete(taskCompactionSnapshot)
        .where(and(eq(taskCompactionSnapshot.sourceType, "chat"), eq(taskCompactionSnapshot.sourceId, conversationId)));
      await db.delete(chatConversation).where(eq(chatConversation.id, conversationId));
    },

    async clearMessages(conversationId) {
      await db.transaction(async (tx) => {
        await tx
          .update(chatWakeAction)
          .set({ status: "cancelled", finishedAt: new Date(), leaseToken: null, leaseUntil: null })
          .where(
            and(
              eq(chatWakeAction.conversationId, conversationId),
              inArray(chatWakeAction.status, ["pending", "accepted", "running"]),
            ),
          );
        // Same scope as `remove`'s cleanup, but KEEP the conversation + members.
        // Chat compaction rows are polymorphic (no FK) — delete this conversation's
        // scope explicitly so the next turn starts from a fresh rolling summary
        // instead of one that references now-deleted history.
        await tx
          .delete(taskToolCompaction)
          .where(and(eq(taskToolCompaction.sourceType, "chat"), eq(taskToolCompaction.sourceId, conversationId)));
        await tx
          .delete(taskCompactionSnapshot)
          .where(
            and(eq(taskCompactionSnapshot.sourceType, "chat"), eq(taskCompactionSnapshot.sourceId, conversationId)),
          );
        // Teams spawned in this conversation (team.task_id === convId, polymorphic /
        // no FK). Delete the team rows — team_member / team_task / team_message /
        // team_member_message all cascade via their teamId FK. Covers BOTH the
        // active team (its live streams were already stopped by the caller's
        // dissolveActiveTeam) and any historical/dissolved teams, so nothing is
        // left orphaned pointing at the wiped conversation.
        await tx.delete(team).where(eq(team.taskId, conversationId));
        await tx.delete(chatMessage).where(eq(chatMessage.conversationId, conversationId));
        // Clearing the transcript also invalidates pending activity observations.
        await tx
          .update(chatConversation)
          .set({
            lastMessageContent: null,
            lastMessageAt: null,
            lastMessageSenderType: null,
            lastMessageSenderId: null,
            updatedAt: new Date(),
          })
          .where(eq(chatConversation.id, conversationId));
      });
    },

    async findConversationById(conversationId) {
      const conv = await db.query.chatConversation.findFirst({
        where: eq(chatConversation.id, conversationId),
      });
      return conv ? toConversationSystem(conv) : null;
    },

    async getMessages(conversationId, options) {
      const limit = options?.limit ?? 50;
      // LEFT JOIN team_member on sender_id so each member delivery carries its teamId
      // (sender_id = team_member.id; distinct id-space from agent.id, so a match means a
      // member row). Null for user + non-member-agent messages. Lets the client hydrate a
      // member's team from the message itself, not from the possibly out-of-window
      // `team_create` part — same join precedent as getAgentHistory.
      const rows = await db
        .select({ message: chatMessage, teamId: teamMember.teamId })
        .from(chatMessage)
        .leftJoin(teamMember, eq(chatMessage.senderId, teamMember.id))
        .where(and(eq(chatMessage.conversationId, conversationId), eq(chatMessage.isDeleted, false)))
        .orderBy(chatMessage.createdAt)
        .limit(limit);
      return rows.map((r) => toChatMessage(r.message, r.teamId));
    },

    async sendMessage(conversationId, userId, content, files) {
      // Build parts: text (if present) + file parts (path-form, server-side
      // agent loop's sanitizeFileParts inlines them as text references).
      const parts: Array<Record<string, unknown>> = [];
      if (content) parts.push({ type: "text", text: content });
      for (const f of files ?? []) {
        parts.push({
          type: "file",
          path: f.path,
          filename: f.filename,
          mediaType: f.mediaType,
          ...(f.uploadId && { uploadId: f.uploadId }),
        });
      }
      return db.transaction(async (tx) => {
        const now = new Date();
        const [msg] = await tx
          .insert(chatMessage)
          .values({
            conversationId,
            senderType: "user",
            senderId: userId,
            parts,
            status: "completed",
          })
          .returning();
        const [conv] = await tx
          .update(chatConversation)
          .set({
            lastMessageContent: content.slice(0, 200),
            lastMessageAt: now,
            lastMessageSenderType: "user",
            lastMessageSenderId: userId,
            updatedAt: now,
          })
          .where(eq(chatConversation.id, conversationId))
          .returning();
        if (conv.nudgeAgentId)
          await insertTriggerEvent(
            tx,
            {
              id: msg.id,
              type: CHAT_ACTIVITY_EVENT,
              version: 1,
              scopeId: conversationId,
              subjectId: conversationId,
              occurredAt: now.getTime(),
              data: { messageId: msg.id, nudgeAgentId: conv.nudgeAgentId },
            },
            [CHAT_NUDGE_TRIGGER],
          );
        return toChatMessage(msg);
      });
    },

    async getAgentMembers(conversationId) {
      const [preview] = await db.select().from(studioPreview).where(eq(studioPreview.conversationId, conversationId));
      const members = await db.query.chatMember.findMany({
        where: and(eq(chatMember.conversationId, conversationId), eq(chatMember.memberType, "agent")),
        with: { agent: true },
      });

      return members.flatMap((m) => {
        const live = m.agent;
        if (!live) return [];
        const a = preview?.agentId === live.id ? { ...live, ...preview.spec } : live;
        return [
          {
            id: a.id,
            slug: a.slug,
            name: a.name,
            modelId: a.modelId,
            instructions: a.instructions,
            tools: toToolKeys(a.tools),
          },
        ];
      });
    },

    async createAgentMessage(conversationId, agentId) {
      const [msg] = await db
        .insert(chatMessage)
        .values({ conversationId, senderType: "agent", senderId: agentId, parts: [], status: "streaming" })
        .returning();
      // Return the DB-assigned createdAt so the message:new broadcast sorts on the
      // same clock a reload uses (see interface comment).
      return { id: msg.id, createdAt: msg.createdAt.toISOString() };
    },

    async finalizeAgentMessage(messageId, conversationId, agentId, parts, status) {
      await db.transaction(async (tx) => {
        if (messageLease) {
          const [lease] = await tx
            .select({ id: chatWakeAction.id })
            .from(chatWakeAction)
            .where(
              and(
                eq(chatWakeAction.id, messageLease.actionId),
                eq(chatWakeAction.id, messageId),
                eq(chatWakeAction.conversationId, conversationId),
                eq(chatWakeAction.leaseToken, messageLease.token),
                eq(chatWakeAction.status, "running"),
                gt(chatWakeAction.leaseUntil, new Date()),
              ),
            )
            .for("update");
          if (!lease) throw new Error("Wake lease lost before message finalization");
        }
        const now = new Date();
        await tx.update(chatMessage).set({ parts, status, updatedAt: now }).where(eq(chatMessage.id, messageId));
        const textContent = (parts as { type: string; text?: string }[])
          .filter((part) => part.type === "text" && part.text)
          .map((part) => part.text)
          .join("\n")
          .slice(0, 200);
        const [conv] = await tx
          .update(chatConversation)
          .set({
            lastMessageContent: textContent || "[Agent response]",
            lastMessageAt: now,
            lastMessageSenderType: "agent",
            lastMessageSenderId: agentId,
            updatedAt: now,
          })
          .where(eq(chatConversation.id, conversationId))
          .returning();
        if (status === "completed" && conv.nudgeAgentId && conv.nudgeAgentId !== agentId) {
          await insertTriggerEvent(
            tx,
            {
              id: messageId,
              type: CHAT_ACTIVITY_EVENT,
              version: 1,
              scopeId: conversationId,
              subjectId: conversationId,
              occurredAt: now.getTime(),
              data: { messageId, nudgeAgentId: conv.nudgeAgentId },
            },
            [CHAT_NUDGE_TRIGGER],
          );
        }
      });
    },

    async getAgentHistory(conversationId) {
      // LEFT JOIN team_member on sender_id: a member's delivery is projected into
      // the channel with sender_id = team_member.id (distinct id-space from agent.id),
      // so a matched name marks it as a member delivery and attributes the author.
      // A member row may belong to a since-dissolved team — the join still resolves
      // it (dissolve keeps the rows), so attribution survives across efforts.
      const rows = await db
        .select({
          id: chatMessage.id,
          senderType: chatMessage.senderType,
          parts: chatMessage.parts,
          createdAt: chatMessage.createdAt,
          authorName: teamMember.name,
        })
        .from(chatMessage)
        .leftJoin(teamMember, eq(chatMessage.senderId, teamMember.id))
        .where(and(eq(chatMessage.conversationId, conversationId), eq(chatMessage.isDeleted, false)))
        .orderBy(chatMessage.createdAt);

      return rows.map((row) => ({
        id: row.id,
        role: row.senderType === "agent" ? ("assistant" as const) : ("user" as const),
        parts: row.parts as unknown[],
        authorName: row.authorName ?? null,
      }));
    },

    async getMessage(messageId) {
      const row = await db.query.chatMessage.findFirst({ where: eq(chatMessage.id, messageId) });
      if (!row) return null;
      return toChatMessage(row);
    },

    async finalizeToolPart(messageId, toolCallId, output) {
      // Read-modify-write inside a transaction so concurrent submissions
      // of the same toolCallId can't both mutate state.
      return db.transaction(async (tx) => {
        const row = await tx.query.chatMessage.findFirst({ where: eq(chatMessage.id, messageId) });
        if (!row) throw new Error(`Message ${messageId} not found`);

        const parts = (row.parts ?? []) as Array<{
          type?: string;
          toolCallId?: string;
          state?: string;
          output?: unknown;
        }>;
        const idx = parts.findIndex(
          (p) => typeof p.type === "string" && p.type.startsWith("tool-") && p.toolCallId === toolCallId,
        );
        if (idx === -1) throw new Error(`Tool part ${toolCallId} not found in message ${messageId}`);

        const target = parts[idx];
        if (target.state !== "input-available") {
          // Already resolved (network retry / stale form) — refuse to clobber.
          throw new Error(`Tool part ${toolCallId} is in state "${target.state}", expected "input-available"`);
        }
        const updated = parts.slice();
        updated[idx] = { ...target, state: "output-available", output };

        const [next] = await tx
          .update(chatMessage)
          .set({ parts: updated, updatedAt: new Date() })
          .where(eq(chatMessage.id, messageId))
          .returning();
        return toChatMessage(next);
      });
    },

    // ----- Channel -----

    async createChannel(userId, data) {
      return db.transaction(async (tx) => {
        const [conv] = await tx
          .insert(chatConversation)
          .values({
            type: "channel",
            name: data.name ?? null,
            slug: data.slug,
            description: data.description ?? null,
            topic: data.topic ?? null,
            visibility: data.visibility,
            createdBy: userId,
          })
          .returning();

        await tx.insert(chatMember).values({
          conversationId: conv.id,
          memberType: "user",
          userId,
          role: "owner",
        });

        return conv.id;
      });
    },

    async updateChannelMeta(conversationId, data) {
      const patch: Record<string, unknown> = { updatedAt: new Date() };
      if (data.name !== undefined) patch.name = data.name;
      if (data.description !== undefined) patch.description = data.description;
      if (data.topic !== undefined) patch.topic = data.topic;
      if (data.visibility !== undefined) patch.visibility = data.visibility;
      if (data.defaultAgentId !== undefined) patch.defaultAgentId = data.defaultAgentId;
      if (data.nudgeAgentId !== undefined) patch.nudgeAgentId = data.nudgeAgentId;
      await db.update(chatConversation).set(patch).where(eq(chatConversation.id, conversationId));
    },

    async findChannelBySlug(slug) {
      const row = await db.query.chatConversation.findFirst({
        where: and(eq(chatConversation.slug, slug), eq(chatConversation.type, "channel")),
        columns: { id: true },
      });
      return row ? { id: row.id } : null;
    },

    async addMember(conversationId, member) {
      await db.insert(chatMember).values({
        conversationId,
        memberType: member.userId ? "user" : "agent",
        userId: member.userId ?? null,
        agentId: member.agentId ?? null,
        role: member.role ?? "member",
      });
    },

    async ensureAgentMember(conversationId, agentId) {
      // Idempotent — chat_member has a unique index on (conversation_id, agent_id);
      // onConflictDoNothing turns the duplicate insert into a silent no-op
      // (needed for channel-slot binding where the same agent may already be
      // a member from a prior manual add or a different slot).
      await db
        .insert(chatMember)
        .values({ conversationId, memberType: "agent", agentId, role: "member" })
        .onConflictDoNothing({ target: [chatMember.conversationId, chatMember.agentId] });
    },

    async removeMember(conversationId, member) {
      const memberFilter = member.userId
        ? eq(chatMember.userId, member.userId)
        : eq(chatMember.agentId, member.agentId!);
      await db.delete(chatMember).where(and(eq(chatMember.conversationId, conversationId), memberFilter));
    },

    async listMembers(conversationId): Promise<ChannelMember[]> {
      const members = await db.query.chatMember.findMany({
        where: eq(chatMember.conversationId, conversationId),
        with: { user: true, agent: true },
        orderBy: (m, { asc }) => asc(m.joinedAt),
      });

      return members.map((m): ChannelMember => {
        if (m.memberType === "user" && m.user) {
          return {
            type: "user",
            id: m.user.id,
            role: m.role as ChatMemberRole,
            name: m.user.name,
            avatar: m.user.image ?? null,
            joinedAt: m.joinedAt.toISOString(),
            username: m.user.username ?? null,
            email: m.user.email,
          };
        }
        const a = m.agent!;
        return {
          type: "agent",
          id: a.id,
          role: m.role as ChatMemberRole,
          name: a.name,
          avatar: a.avatar ?? null,
          joinedAt: m.joinedAt.toISOString(),
          slug: a.slug,
          description: a.description ?? null,
        };
      });
    },

    async getMembership(userId, conversationId) {
      const row = await db.query.chatMember.findFirst({
        where: and(eq(chatMember.conversationId, conversationId), eq(chatMember.userId, userId)),
        columns: { role: true, joinedAt: true },
      });
      if (!row) return null;
      return { role: row.role as ChatMemberRole, joinedAt: row.joinedAt.toISOString() };
    },
  };
}
