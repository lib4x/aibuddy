/**
 * 聊天相关类型定义
 */

export type ChatType = "direct" | "group";
export type MemberType = "user" | "agent";
export type MessageStatus = "completed" | "streaming" | "error" | "cancelled";

export interface ChatSender {
  type: MemberType;
  id: string;
  name: string | null;
  avatar: string | null;
  /** Iconify icon name, e.g. "twemoji:technologist" */
  emoji?: string | null;
  username?: string | null;
  slug?: string;
}

export interface ChatConversation {
  id: string;
  type: ChatType;
  name: string | null;
  avatar: string | null;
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
  members?: ChatSender[];
}

export interface ChatMessageItem {
  id: string;
  conversationId: string;
  senderType: MemberType;
  senderId: string | null;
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
