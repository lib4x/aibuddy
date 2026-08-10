import { relations } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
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
// Chat Conversation
// ============================================================================
//
// Discriminator columns (`type`, `*_sender_type`, `status`) are typed as
// varchar — single source of truth lives in @aibuddy/common/constants/chat
// (CHAT_TYPES / CHAT_MEMBER_TYPES / CHAT_MESSAGE_STATUSES). Drizzle types
// are widened to plain string; mappers cast to the literal union at the
// repo→service boundary.

export const chatConversation = pgTable(
  "chat_conversation",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    type: varchar("type", { length: 20 }).default("direct").notNull(),
    name: varchar("name", { length: 255 }),
    avatar: text("avatar"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    // Channel-only fields (NULL for direct/group)
    slug: varchar("slug", { length: 80 }),
    description: text("description"),
    topic: text("topic"),
    visibility: varchar("visibility", { length: 20 }),
    // Channel agent slots — no FK; service layer enforces referential integrity.
    // Both are channel-only and NULL for direct/group conversations.
    // defaultAgentId is the channel's main agent: it answers un-@-mentioned
    // messages and dispatches to members (as team lead) when it has the Team
    // tool and other members exist. Routing is emergent, not a separate slot.
    defaultAgentId: uuid("default_agent_id"),
    nudgeAgentId: uuid("nudge_agent_id"),
    lastMessageContent: text("last_message_content"),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }),
    lastMessageSenderType: varchar("last_message_sender_type", { length: 20 }),
    lastMessageSenderId: uuid("last_message_sender_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("chat_conv_type_idx").on(t.type),
    index("chat_conv_last_message_at_idx").on(t.lastMessageAt),
    index("chat_conv_created_by_idx").on(t.createdBy),
    uniqueIndex("chat_conv_slug_idx").on(t.slug),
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
    memberType: varchar("member_type", { length: 20 }).default("user").notNull(),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id").references(() => agent.id, { onDelete: "cascade" }),
    role: varchar("role", { length: 20 }).default("member").notNull(),
    isMuted: boolean("is_muted").default(false).notNull(),
    isPinned: boolean("is_pinned").default(false).notNull(),
    isArchived: boolean("is_archived").default(false).notNull(),
    unreadCount: integer("unread_count").default(0).notNull(),
    lastReadMessageId: uuid("last_read_message_id"),
    joinedAt: timestamp("joined_at", { withTimezone: true }).defaultNow().notNull(),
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
    senderType: varchar("sender_type", { length: 20 }).notNull(),
    senderId: uuid("sender_id"),
    parts: jsonb("parts").notNull(),
    metadata: jsonb("metadata"),
    status: varchar("status", { length: 20 }).default("completed").notNull(),
    isDeleted: boolean("is_deleted").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("chat_msg_conv_id_idx").on(t.conversationId),
    index("chat_msg_sender_idx").on(t.senderType, t.senderId),
    index("chat_msg_conv_created_idx").on(t.conversationId, t.createdAt),
    index("chat_msg_status_idx").on(t.status),
  ],
);

// ============================================================================
// Chat Nudge Run (audit log)
// ============================================================================
//
// One row per Nudge fire. `verdict` carries the analysis outcome; `messageId`
// is set when the Nudge wrote a chatMessage (suggest_user / continue_agent);
// `consecutiveSinceUserOrPeerAgent` counts back-to-back nudge fires with no
// intervening user / non-nudge-agent message — worker uses it to cap chains.

export const chatNudgeRun = pgTable(
  "chat_nudge_run",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id").notNull(),
    nudgeAgentId: uuid("nudge_agent_id").notNull(),
    firedAt: timestamp("fired_at", { withTimezone: true }).defaultNow().notNull(),
    verdict: varchar("verdict", { length: 20 }).notNull(),
    reason: text("reason").notNull(),
    messageId: uuid("message_id"),
    consecutiveSinceUserOrPeerAgent: integer("consecutive_since_user_or_peer_agent").default(0).notNull(),
  },
  (t) => [
    index("chat_nudge_run_conv_idx").on(t.conversationId, t.firedAt),
    index("chat_nudge_run_fired_at_idx").on(t.firedAt),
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
    readAt: timestamp("read_at", { withTimezone: true }).defaultNow().notNull(),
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
