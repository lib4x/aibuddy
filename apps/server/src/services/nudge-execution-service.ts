import { CHAT_ACTIVITY_EVENT, CHAT_NUDGE_TRIGGER } from "@aibuddy/common";

import type { Database } from "@/db";
import { createChatRepository } from "@/repositories/chat-repository";
import { insertTriggerEvent } from "@/repositories/trigger-repository";

export interface NudgeExecutionService {
  fire(conversationId: string): Promise<void>;
}

/** Upgrade adapter: drain previously queued BullMQ nudges into the durable event path.
 * New chat activity never produces these legacy jobs.
 */
export function createNudgeExecutionService(db: Database): NudgeExecutionService {
  const chat = createChatRepository(db);
  return {
    async fire(conversationId) {
      const conversation = await chat.findConversationById(conversationId);
      if (!conversation?.nudgeAgentId || !conversation.lastMessageAt) return;
      const occurredAt = new Date(conversation.lastMessageAt).getTime();
      await db.transaction((tx) =>
        insertTriggerEvent(
          tx,
          {
            id: `legacy-nudge-${conversationId}-${occurredAt}`,
            type: CHAT_ACTIVITY_EVENT,
            version: 1,
            scopeId: conversationId,
            subjectId: conversationId,
            occurredAt,
            data: { nudgeAgentId: conversation.nudgeAgentId },
          },
          [CHAT_NUDGE_TRIGGER],
        ),
      );
    },
  };
}
