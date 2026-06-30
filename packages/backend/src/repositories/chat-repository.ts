import type {
  ChannelMember,
  ChannelVisibility,
  ChatConversation,
  ChatMemberRole,
  ChatMessageItem,
} from "@zapvol/common";

export type { ChannelMember };

export interface ChatMemberInfo {
  type: "agent";
  id: string;
  name: string;
  avatar: string | null;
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

// ---------------------------------------------------------------------------
// Channel-specific input/output shapes
// ---------------------------------------------------------------------------

export interface CreateChannelInput {
  slug: string;
  name?: string | null;
  description?: string | null;
  topic?: string | null;
  visibility: ChannelVisibility;
}

export interface UpdateChannelInput {
  name?: string | null;
  description?: string | null;
  topic?: string | null;
  visibility?: ChannelVisibility;
  /** Default-agent slot — null clears the binding; undefined means no change. */
  defaultAgentId?: string | null;
  /** Nudge-agent slot — null clears the binding; undefined means no change. */
  nudgeAgentId?: string | null;
}

export interface AddMemberInput {
  userId?: string;
  agentId?: string;
  role?: ChatMemberRole;
}

export interface RemoveMemberInput {
  userId?: string;
  agentId?: string;
}

export interface MembershipInfo {
  role: ChatMemberRole;
  joinedAt: string;
}

export interface ChatRepository {
  list(userId: string): Promise<ChatConversation[]>;
  get(userId: string, conversationId: string): Promise<(ChatConversation & { members?: ChatMemberInfo[] }) | null>;
  /**
   * System-actor read: load a conversation without the membership check.
   * Used by background jobs (nudge fire, schedule fire) that act on behalf
   * of the system rather than a specific user. Returns null if not found.
   */
  findConversationById(conversationId: string): Promise<ChatConversation | null>;
  create(userId: string, data: { type?: "direct" | "group"; name?: string; agentId?: string }): Promise<string>;
  remove(userId: string, conversationId: string): Promise<void>;
  getMessages(conversationId: string, options?: { limit?: number }): Promise<ChatMessageItem[]>;
  sendMessage(
    conversationId: string,
    userId: string,
    content: string,
    files?: Array<{ path: string; filename?: string; mediaType?: string; uploadId?: string }>,
  ): Promise<ChatMessageItem>;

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
  /** Read a single message (for HITL tool-output state validation). */
  getMessage(messageId: string): Promise<ChatMessageItem | null>;
  /**
   * HITL: finalize a pending tool call within a message by transitioning its
   * `tool-${name}` part from `input-available` to `output-available` with the
   * given output (parallels `finalizeAgentMessage` — terminal state write).
   * Throws if the part is not in `input-available` state (idempotency /
   * concurrent-finalize guard).
   */
  finalizeToolPart(messageId: string, toolCallId: string, output: unknown): Promise<ChatMessageItem>;

  // Channel-specific
  createChannel(userId: string, data: CreateChannelInput): Promise<string>;
  updateChannelMeta(conversationId: string, data: UpdateChannelInput): Promise<void>;
  findChannelBySlug(slug: string): Promise<{ id: string } | null>;
  addMember(conversationId: string, member: AddMemberInput): Promise<void>;
  /**
   * Idempotent insert — used when binding an agent to a channel slot
   * (defaultAgentId / nudgeAgentId) so the agent is also represented in the
   * chatMember roster. Silently no-ops if the membership already exists.
   */
  ensureAgentMember(conversationId: string, agentId: string): Promise<void>;
  removeMember(conversationId: string, member: RemoveMemberInput): Promise<void>;
  listMembers(conversationId: string): Promise<ChannelMember[]>;
  getMembership(userId: string, conversationId: string): Promise<MembershipInfo | null>;
}
