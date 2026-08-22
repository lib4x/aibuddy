/**
 * 聊天相关类型定义
 */
import type { ChannelVisibility, ChatMemberRole, ChatType, MemberType, MessageStatus } from "../constants/chat";

export type { ChannelVisibility, ChatMemberRole, ChatType, MemberType, MessageStatus };

export interface ChatSender {
  type: MemberType;
  id: string;
  name: string | null;
  avatar: string | null;
  username?: string | null;
  slug?: string;
}

export interface ChatConversation {
  id: string;
  type: ChatType;
  name: string | null;
  avatar: string | null;
  /** Channel-only: URL slug, unique. Null for direct/group. */
  slug: string | null;
  /** Channel-only: long-form purpose. */
  description: string | null;
  /** Channel-only: short topic line shown in header. */
  topic: string | null;
  /** Channel-only: "public" | "private". MVP only emits "private". */
  visibility: ChannelVisibility | null;
  /**
   * Channel-only: the channel's main agent — receives every user message not
   * @-mentioned to a specific member. It dispatches work to members (acting as
   * team lead) when it has the Team tool AND other member agents exist;
   * otherwise it just answers directly. Routing is an emergent capability of
   * this one agent, not a separate configured mode.
   */
  defaultAgentId: string | null;
  /** Channel-only: agent that analyses idle conversations 5 min after last activity. */
  nudgeAgentId: string | null;
  /**
   * userId of the conversation creator — for channels this is also the
   * "owner" chat member. Background flows (nudge fire, schedule fire) use it
   * as the user context for credit attribution + tier resolution.
   */
  createdBy: string | null;
  lastMessageContent: string | null;
  lastMessageAt: string | null;
  lastMessageSenderType: MemberType | null;
  lastMessageSenderId: string | null;
  createdAt: string;
  isMuted: boolean;
  isPinned: boolean;
  isArchived: boolean;
  unreadCount: number;
  otherMember?: ChatSender;
}

/** Conversation with embedded agent member list — returned by GET /api/chats/:id. */
export interface ChatConversationDetail extends ChatConversation {
  members?: ChatSender[];
}

export interface ChatMessageItem {
  id: string;
  conversationId: string;
  senderType: MemberType;
  senderId: string | null;
  /**
   * Owning team id, when this message is a team member's delivery (senderId is a
   * team_member id). Null for user messages and non-member agents. Resolved at read
   * time via chat_message.senderId → team_member.teamId, so each row self-describes
   * its team — the client hydrates the team from THIS field, not from the (possibly
   * out-of-window) `team_create` tool part. Keeps member identity + shortcut resolving
   * under history pagination.
   */
  teamId?: string | null;
  parts: unknown[];
  metadata?: Record<string, unknown> | null;
  status: MessageStatus;
  isDeleted: boolean;
  createdAt: string;
  readBy?: string[];
}

export interface ChatAgent {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  avatar: string | null;
  isBuiltin: boolean;
}

/** A member of a channel — user or agent. Returned by GET /api/chats/:id/members. */
export interface ChannelMember {
  type: MemberType;
  /** user.id when type="user", agent.id when type="agent". */
  id: string;
  role: ChatMemberRole;
  name: string | null;
  avatar: string | null;
  joinedAt: string;
  username?: string | null;
  email?: string | null;
  slug?: string;
  /** Agent description (one-line blurb). Only populated for type="agent". */
  description?: string | null;
}
