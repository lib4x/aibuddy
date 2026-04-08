import { relations } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { agent } from "./agent";
import { user } from "./user";

// ============================================================================
// Enums
// ============================================================================

export const chatTypeEnum = pgEnum("chat_type", ["direct", "group"]);
export const memberTypeEnum = pgEnum("member_type", ["user", "agent"]);
export const messageStatusEnum = pgEnum("message_status", ["completed", "streaming", "error", "cancelled"]);

// ============================================================================
// Chat Conversation
// ============================================================================

export const chatConversation = pgTable(
  "chat_conversation",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    type: chatTypeEnum("type").default("direct").notNull(),
    name: varchar("name", { length: 255 }),
    avatar: text("avatar"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    lastMessageContent: text("last_message_content"),
    lastMessageAt: timestamp("last_message_at"),
    lastMessageSenderType: memberTypeEnum("last_message_sender_type"),
    lastMessageSenderId: uuid("last_message_sender_id"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [
    index("chat_conv_type_idx").on(t.type),
    index("chat_conv_last_message_at_idx").on(t.lastMessageAt),
    index("chat_conv_created_by_idx").on(t.createdBy),
  ],
);

// ============================================================================
// Chat Member
// ============================================================================

export const chatMember = pgTable(
  "chat_member",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => chatConversation.id, { onDelete: "cascade" }),
    memberType: memberTypeEnum("member_type").default("user").notNull(),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id").references(() => agent.id, { onDelete: "cascade" }),
    role: varchar("role", { length: 20 }).default("member").notNull(),
    isMuted: boolean("is_muted").default(false).notNull(),
    isPinned: boolean("is_pinned").default(false).notNull(),
    isArchived: boolean("is_archived").default(false).notNull(),
    unreadCount: integer("unread_count").default(0).notNull(),
    lastReadMessageId: uuid("last_read_message_id"),
    joinedAt: timestamp("joined_at").defaultNow().notNull(),
  },
  (t) => [
    index("chat_member_conv_id_idx").on(t.conversationId),
    index("chat_member_user_id_idx").on(t.userId),
    index("chat_member_agent_id_idx").on(t.agentId),
    index("chat_member_type_idx").on(t.memberType),
    uniqueIndex("chat_member_conv_user_idx").on(t.conversationId, t.userId),
    uniqueIndex("chat_member_conv_agent_idx").on(t.conversationId, t.agentId),
  ],
);

// ============================================================================
// Chat Message
// ============================================================================

export const chatMessage = pgTable(
  "chat_message",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => chatConversation.id, { onDelete: "cascade" }),
    senderType: memberTypeEnum("sender_type").notNull(),
    senderId: uuid("sender_id"),
    parts: jsonb("parts").notNull(),
    metadata: jsonb("metadata"),
    status: messageStatusEnum("status").default("completed").notNull(),
    isDeleted: boolean("is_deleted").default(false).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [
    index("chat_msg_conv_id_idx").on(t.conversationId),
    index("chat_msg_sender_idx").on(t.senderType, t.senderId),
    index("chat_msg_conv_created_idx").on(t.conversationId, t.createdAt),
    index("chat_msg_status_idx").on(t.status),
  ],
);

// ============================================================================
// Chat Message Read Receipt
// ============================================================================

export const chatMessageReadReceipt = pgTable(
  "chat_message_read_receipt",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    messageId: uuid("message_id")
      .notNull()
      .references(() => chatMessage.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    readAt: timestamp("read_at").defaultNow().notNull(),
  },
  (t) => [
    index("read_receipt_message_id_idx").on(t.messageId),
    index("read_receipt_user_id_idx").on(t.userId),
    uniqueIndex("read_receipt_unique_idx").on(t.messageId, t.userId),
  ],
);

// ============================================================================
// Relations
// ============================================================================

export const chatConversationRelations = relations(chatConversation, ({ one, many }) => ({
  creator: one(user, { fields: [chatConversation.createdBy], references: [user.id] }),
  members: many(chatMember),
  messages: many(chatMessage),
}));

export const chatMemberRelations = relations(chatMember, ({ one }) => ({
  conversation: one(chatConversation, { fields: [chatMember.conversationId], references: [chatConversation.id] }),
  user: one(user, { fields: [chatMember.userId], references: [user.id] }),
  agent: one(agent, { fields: [chatMember.agentId], references: [agent.id] }),
}));

export const chatMessageRelations = relations(chatMessage, ({ one, many }) => ({
  conversation: one(chatConversation, { fields: [chatMessage.conversationId], references: [chatConversation.id] }),
  readReceipts: many(chatMessageReadReceipt),
}));

export const chatMessageReadReceiptRelations = relations(chatMessageReadReceipt, ({ one }) => ({
  message: one(chatMessage, { fields: [chatMessageReadReceipt.messageId], references: [chatMessage.id] }),
  user: one(user, { fields: [chatMessageReadReceipt.userId], references: [user.id] }),
}));
