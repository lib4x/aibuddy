import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const chatConversation = sqliteTable("chat_conversation", {
  id: text("id").primaryKey(),
  type: text("type").default("direct").notNull(), // "direct" | "group"
  name: text("name"),
  avatar: text("avatar"),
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
