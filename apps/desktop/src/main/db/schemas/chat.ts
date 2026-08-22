import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const chatConversation = sqliteTable("chat_conversation", {
  id: text("id").primaryKey(),
  type: text("type").default("direct").notNull(), // "direct" | "group" | "channel"
  name: text("name"),
  avatar: text("avatar"),
  createdBy: text("created_by"),
  // Channel-only fields (null for direct/group).
  slug: text("slug"),
  description: text("description"),
  topic: text("topic"),
  visibility: text("visibility"),
  // Channel agent slots — the lead (answers + dispatches to members) and the nudge.
  defaultAgentId: text("default_agent_id"),
  nudgeAgentId: text("nudge_agent_id"),
  // Direct 1:1 bound agent (legacy; still how direct chats resolve their responder).
  agentId: text("agent_id"),
  lastMessageContent: text("last_message_content"),
  lastMessageAt: integer("last_message_at"),
  lastMessageSenderType: text("last_message_sender_type"),
  lastMessageSenderId: text("last_message_sender_id"),
  isPinned: integer("is_pinned").default(0).notNull(),
  isArchived: integer("is_archived").default(0).notNull(),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

// Channel roster — one row per user/agent member. Direct chats keep using the
// conversation's `agentId` and have no member rows; channels use this table.
export const chatMember = sqliteTable(
  "chat_member",
  {
    id: text("id").primaryKey(),
    conversationId: text("conversation_id").notNull(),
    memberType: text("member_type").default("user").notNull(), // "user" | "agent"
    userId: text("user_id"),
    agentId: text("agent_id"),
    role: text("role").default("member").notNull(),
    joinedAt: integer("joined_at").notNull(),
  },
  (t) => [
    index("chat_member_conv_idx").on(t.conversationId),
    index("chat_member_agent_idx").on(t.agentId),
    uniqueIndex("chat_member_conv_user_idx").on(t.conversationId, t.userId),
    uniqueIndex("chat_member_conv_agent_idx").on(t.conversationId, t.agentId),
  ],
);

export const chatMessage = sqliteTable(
  "chat_message",
  {
    id: text("id").primaryKey(),
    conversationId: text("conversation_id").notNull(),
    senderType: text("sender_type").notNull(), // "user" | "agent"
    senderId: text("sender_id"),
    parts: text("parts"), // JSON
    metadata: text("metadata"), // JSON
    status: text("status").default("completed").notNull(),
    isDeleted: integer("is_deleted").default(0).notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("chat_message_conversation_idx").on(t.conversationId, t.createdAt)],
);
