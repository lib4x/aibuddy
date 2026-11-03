import { eq } from "drizzle-orm";

import type { ChatMessageItem } from "@aibuddy/common";

import type { Database } from "@/db";
import { chatConversation, chatMessage } from "@/db/schemas/chat";
import { toChatMessage } from "@/mappers/chat-mapper";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
interface ChatReminderPublication {
  id: string;
  conversationId: string;
  text: string;
  now: Date;
}

/** DB-only adapter. The caller holds the conversation lock and completes its intent in this same transaction. */
export async function persistProactiveChatReminder(
  tx: Transaction,
  input: ChatReminderPublication,
): Promise<ChatMessageItem> {
  const [conv] = await tx.select().from(chatConversation).where(eq(chatConversation.id, input.conversationId));
  const [published] = await tx
    .insert(chatMessage)
    .values({
      id: input.id,
      conversationId: input.conversationId,
      senderType: "agent",
      senderId: conv.nudgeAgentId,
      parts: [{ type: "text", text: input.text }],
      status: "completed",
      metadata: { proactiveActionId: input.id, completion: "chat.reminder.persisted" },
    })
    .returning();
  await tx
    .update(chatConversation)
    .set({
      lastMessageAt: input.now,
      lastMessageContent: input.text.slice(0, 200),
      lastMessageSenderType: "agent",
      lastMessageSenderId: conv.nudgeAgentId,
      updatedAt: input.now,
    })
    .where(eq(chatConversation.id, input.conversationId));
  // No activity event: an internal reminder must not recursively trigger itself.
  return toChatMessage(published);
}
