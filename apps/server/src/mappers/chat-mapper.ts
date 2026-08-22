import type { ChatConversation, ChatMessageItem } from "@aibuddy/common";

import type { chatConversation, chatMember, chatMessage } from "@/db/schemas";

type ConversationRow = typeof chatConversation.$inferSelect;
type MemberRow = typeof chatMember.$inferSelect;
type MessageRow = typeof chatMessage.$inferSelect;

// ---- DB -> API ----

export function toConversation(conv: ConversationRow, member: MemberRow): ChatConversation {
  return {
    id: conv.id,
    type: conv.type as ChatConversation["type"],
    name: conv.name,
    avatar: conv.avatar,
    slug: conv.slug,
    description: conv.description,
    topic: conv.topic,
    visibility: conv.visibility as ChatConversation["visibility"],
    defaultAgentId: conv.defaultAgentId,
    nudgeAgentId: conv.nudgeAgentId,
    createdBy: conv.createdBy,
    lastMessageContent: conv.lastMessageContent,
    lastMessageAt: conv.lastMessageAt?.toISOString() ?? null,
    lastMessageSenderType: conv.lastMessageSenderType as ChatConversation["lastMessageSenderType"],
    lastMessageSenderId: conv.lastMessageSenderId,
    createdAt: conv.createdAt.toISOString(),
    isMuted: member.isMuted,
    isPinned: member.isPinned,
    isArchived: member.isArchived,
    unreadCount: member.unreadCount,
  };
}

export function toConversationFromMembership(member: MemberRow & { conversation: ConversationRow }): ChatConversation {
  return toConversation(member.conversation, member);
}

/**
 * System-actor variant: maps a conversation row without a membership context.
 * Per-user fields (isMuted / isPinned / isArchived / unreadCount) are zeroed
 * since the caller (background job) has no user context. Use only for
 * non-user-facing flows like nudge fire / schedule fire.
 */
export function toConversationSystem(conv: ConversationRow): ChatConversation {
  return {
    id: conv.id,
    type: conv.type as ChatConversation["type"],
    name: conv.name,
    avatar: conv.avatar,
    slug: conv.slug,
    description: conv.description,
    topic: conv.topic,
    visibility: conv.visibility as ChatConversation["visibility"],
    defaultAgentId: conv.defaultAgentId,
    nudgeAgentId: conv.nudgeAgentId,
    createdBy: conv.createdBy,
    lastMessageContent: conv.lastMessageContent,
    lastMessageAt: conv.lastMessageAt?.toISOString() ?? null,
    lastMessageSenderType: conv.lastMessageSenderType as ChatConversation["lastMessageSenderType"],
    lastMessageSenderId: conv.lastMessageSenderId,
    createdAt: conv.createdAt.toISOString(),
    isMuted: false,
    isPinned: false,
    isArchived: false,
    unreadCount: 0,
  };
}

/**
 * `teamId` is joined in by the caller (chat_message.senderId → team_member.teamId) and
 * is non-null only for team member deliveries; it stays `null` for user + non-member
 * agent messages. Kept out of `MessageRow` because chat_message has no teamId column —
 * it's a read-time join, not a stored field.
 */
export function toChatMessage(row: MessageRow, teamId: string | null = null): ChatMessageItem {
  return {
    id: row.id,
    conversationId: row.conversationId,
    senderType: row.senderType as ChatMessageItem["senderType"],
    senderId: row.senderId,
    teamId,
    parts: row.parts as unknown[],
    metadata: row.metadata as Record<string, unknown> | null,
    status: row.status as ChatMessageItem["status"],
    isDeleted: row.isDeleted,
    createdAt: row.createdAt.toISOString(),
  };
}
