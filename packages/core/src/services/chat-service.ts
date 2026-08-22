import type { ChatConversation, ChatMessageItem } from "@aibuddy/common";
import { CHAT_ADMIN_ROLES } from "@aibuddy/common";

import { AppError } from "@aibuddy/errors";
import type { NudgeScheduler } from "../infra/nudge-scheduler";
import { getLogger } from "@aibuddy/logger";
import type {
  AddMemberInput,
  AgentMemberInfo,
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

/**
 * Default Nudge debounce window. Each non-nudge write to a watched channel
 * cancels the prior arm and re-arms with this delay; if no new write arrives,
 * the worker fires at this elapsed time.
 */
const NUDGE_DELAY_MS = 5 * 60 * 1000;

export interface ChatServiceOptions {
  /**
   * Optional nudge scheduler. When provided, the service arms a debounced
   * Nudge fire after every non-nudge write to a conversation whose
   * `nudgeAgentId` is set. Pass null/undefined to disable the feature
   * (desktop, dev without Redis, etc.).
   */
  nudgeScheduler?: NudgeScheduler | null;
}

const log = getLogger("chat-service");

/**
 * Public contract of the chat service — the stable surface both the server and
 * the desktop consume. Authored first; `createChatService` must satisfy it.
 */
export interface ChatService {
  list(userId: string): Promise<ChatConversation[]>;
  create(
    userId: string,
    data: { type?: "direct" | "group"; name?: string; agentId?: string },
  ): Promise<string>;
  get(userId: string, conversationId: string): Promise<ChatConversation & { members?: ChatMemberInfo[] }>;
  remove(userId: string, conversationId: string): Promise<void>;
  /** Clear the transcript (messages + compaction state), keeping the conversation, members, and settings. */
  clearConversation(userId: string, conversationId: string): Promise<void>;
  getMessages(userId: string, conversationId: string, options?: { limit?: number }): Promise<ChatMessageItem[]>;
  sendMessage(
    userId: string,
    conversationId: string,
    content: string,
    files?: Array<{ path: string; filename?: string; mediaType?: string; uploadId?: string }>,
  ): Promise<ChatMessageItem>;

  // Agent execution support
  getAgentMembers(conversationId: string): Promise<AgentMemberInfo[]>;
  createAgentMessage(conversationId: string, agentId: string): Promise<{ id: string; createdAt: string }>;
  finalizeAgentMessage(
    messageId: string,
    conversationId: string,
    agentId: string,
    parts: unknown[],
    status: "completed" | "error" | "cancelled",
  ): Promise<void>;
  getAgentHistory(
    conversationId: string,
  ): Promise<Array<{ id: string; role: "user" | "assistant"; parts: unknown[]; authorName: string | null }>>;

  // ----- HITL tool output -----
  /** Apply a structured output to a pending tool call; returns the updated message + owning agentId. */
  applyToolOutput(
    userId: string,
    conversationId: string,
    messageId: string,
    toolCallId: string,
    output: unknown,
  ): Promise<{ message: ChatMessageItem; agentId: string }>;

  // ----- Channel operations -----
  createChannel(userId: string, data: CreateChannelInput): Promise<string>;
  updateChannel(userId: string, conversationId: string, data: UpdateChannelInput): Promise<void>;
  addMember(userId: string, conversationId: string, member: AddMemberInput): Promise<void>;
  removeMember(userId: string, conversationId: string, target: RemoveMemberInput): Promise<void>;
  listMembers(userId: string, conversationId: string): Promise<ChannelMember[]>;
}

export function createChatService(repo: ChatRepository, opts: ChatServiceOptions = {}): ChatService {
  const nudgeScheduler = opts.nudgeScheduler ?? null;

  /**
   * Arm the Nudge debounce after write — except when the writer IS the
   * conversation's nudge agent (would otherwise self-loop) or when the
   * conversation has no nudge bound (feature off for this channel).
   */
  async function armNudgeIfNeeded(conversationId: string, senderId: string | null): Promise<void> {
    if (!nudgeScheduler) return;
    try {
      const conv = await repo.findConversationById(conversationId);
      if (!conv?.nudgeAgentId) return;
      if (senderId && senderId === conv.nudgeAgentId) return;
      await nudgeScheduler.armNudge(conversationId, NUDGE_DELAY_MS);
    } catch (err) {
      // Arming is best-effort — never let a scheduling hiccup turn a
      // successful message write into a user-visible failure.
      log.warn("nudge.arm_failed", {
        conversationId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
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

    /**
     * Clear the conversation's transcript (messages + compaction state) while
     * keeping the conversation, members, and settings. Caller (chat-orchestrator)
     * guards against clearing while an agent is actively responding.
     */
    async clearConversation(userId: string, conversationId: string): Promise<void> {
      await assertAccess(userId, conversationId);
      await repo.clearMessages(conversationId);
      log.info("chat.cleared", { conversationId, userId });
    },

    async getMessages(
      userId: string,
      conversationId: string,
      options?: { limit?: number },
    ): Promise<ChatMessageItem[]> {
      await assertAccess(userId, conversationId);
      return repo.getMessages(conversationId, options);
    },

    async sendMessage(
      userId: string,
      conversationId: string,
      content: string,
      files?: Array<{ path: string; filename?: string; mediaType?: string; uploadId?: string }>,
    ): Promise<ChatMessageItem> {
      await assertAccess(userId, conversationId);
      const message = await repo.sendMessage(conversationId, userId, content, files);
      log.info("chat.messageSent", { conversationId, userId, fileCount: files?.length ?? 0 });
      await armNudgeIfNeeded(conversationId, userId);
      return message;
    },

    // Agent execution support
    async getAgentMembers(conversationId: string) {
      return repo.getAgentMembers(conversationId);
    },

    async createAgentMessage(conversationId: string, agentId: string): Promise<{ id: string; createdAt: string }> {
      return repo.createAgentMessage(conversationId, agentId);
    },

    async finalizeAgentMessage(
      messageId: string,
      conversationId: string,
      agentId: string,
      parts: unknown[],
      status: "completed" | "error" | "cancelled",
    ): Promise<void> {
      await repo.finalizeAgentMessage(messageId, conversationId, agentId, parts, status);
      // Only completed agent messages count as "new activity" for nudge timing
      // — cancelled / errored runs leave the conversation in the same state it
      // was before the run; we don't want them to reset the idle clock.
      if (status === "completed") {
        await armNudgeIfNeeded(conversationId, agentId);
      }
    },

    async getAgentHistory(conversationId: string) {
      return repo.getAgentHistory(conversationId);
    },

    // ----- HITL tool output -----

    /**
     * Apply a structured output to a pending tool call on an existing
     * assistant message. Returns the updated message + the senderId (used by
     * the caller to identify which agent should run the next turn).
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

      // The channel's responder (the built-in lead, "aibuddy") and its idle
      // follow-up (nudge) are code-defined system agents (see SYSTEM_LEAD_AGENT
      // in @aibuddy/common), NOT DB rows — nothing to resolve or attach here. An
      // un-@-mentioned message routes to the lead in chat-orchestrator; the
      // members invited afterwards are the specialists it marshals.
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
      // Ensure agents bound to channel slots also appear in the member roster.
      // Clearing a slot (null) leaves the agent as a normal member — admin can
      // remove it via the member list if they want it gone entirely.
      if (data.defaultAgentId) await repo.ensureAgentMember(conversationId, data.defaultAgentId);
      if (data.nudgeAgentId) await repo.ensureAgentMember(conversationId, data.nudgeAgentId);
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
