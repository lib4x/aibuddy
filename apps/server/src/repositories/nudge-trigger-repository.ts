import { and, desc, eq, gt, isNull } from "drizzle-orm";

import type { ChatMessageItem } from "@aibuddy/common";

import type { Database } from "@/db";
import { chatConversation, chatMessage, chatNudgeRun } from "@/db/schemas";
import { chatWakeAction } from "@/db/schemas/chat-wake-action";
import { proactiveHold } from "@/db/schemas/proactive-control";
import { triggerOccurrence } from "@/db/schemas/trigger";
import { toChatMessage } from "@/mappers/chat-mapper";

export interface NudgeCommitParams {
  occurrenceId: string;
  token: string;
  conversationId: string;
  nudgeAgentId: string;
  observedAt: number;
  verdict: "complete" | "suggest_user" | "continue_agent";
  reason: string;
  message: string | null;
  consecutive: number;
}

export interface NudgeTriggerRepository {
  /** Atomic audit + message publication. Rechecks ownership and observed business state. */
  commit(input: NudgeCommitParams): Promise<boolean>;
  hasCommitted(occurrenceId: string): Promise<boolean>;
  getRecentMessages(conversationId: string): Promise<ChatMessageItem[]>;
}

export function createNudgeTriggerRepository(db: Database): NudgeTriggerRepository {
  return {
    async getRecentMessages(conversationId) {
      const rows = await db
        .select()
        .from(chatMessage)
        .where(
          and(
            eq(chatMessage.conversationId, conversationId),
            eq(chatMessage.isDeleted, false),
            eq(chatMessage.status, "completed"),
          ),
        )
        .orderBy(desc(chatMessage.createdAt), desc(chatMessage.id))
        .limit(20);
      return rows.reverse().map((row) => toChatMessage(row));
    },
    async hasCommitted(occurrenceId) {
      const [row] = await db
        .select({ id: chatNudgeRun.id })
        .from(chatNudgeRun)
        .where(eq(chatNudgeRun.id, occurrenceId));
      return Boolean(row);
    },
    async commit(input) {
      return db.transaction(async (tx) => {
        const [lease] = await tx
          .select({ id: triggerOccurrence.id })
          .from(triggerOccurrence)
          .where(
            and(
              eq(triggerOccurrence.id, input.occurrenceId),
              eq(triggerOccurrence.leaseToken, input.token),
              eq(triggerOccurrence.status, "running"),
              gt(triggerOccurrence.leaseUntil, new Date()),
            ),
          )
          .for("update");
        if (!lease) throw new Error("Trigger lease lost before nudge publication");
        const [conv] = await tx
          .select()
          .from(chatConversation)
          .where(eq(chatConversation.id, input.conversationId))
          .for("update");
        if (
          !conv ||
          conv.nudgeAgentId !== input.nudgeAgentId ||
          (conv.lastMessageAt?.getTime() ?? 0) !== input.observedAt
        )
          return false;
        const [hold] = await tx
          .select({ id: proactiveHold.id })
          .from(proactiveHold)
          .where(and(eq(proactiveHold.conversationId, input.conversationId), isNull(proactiveHold.releasedAt)))
          .limit(1);
        if (hold) return false;
        const verdict =
          input.verdict === "continue_agent" && (!conv.defaultAgentId || !conv.createdBy)
            ? "suggest_user"
            : input.verdict;
        const [audit] = await tx
          .insert(chatNudgeRun)
          .values({
            id: input.occurrenceId,
            conversationId: input.conversationId,
            nudgeAgentId: input.nudgeAgentId,
            verdict,
            reason: input.reason,
            messageId: input.message ? input.occurrenceId : null,
            consecutiveSinceUserOrPeerAgent: input.consecutive,
          })
          .onConflictDoNothing()
          .returning({ id: chatNudgeRun.id });
        if (!audit) return false;
        if (input.message) {
          const now = new Date();
          await tx.insert(chatMessage).values({
            id: input.occurrenceId,
            conversationId: input.conversationId,
            senderType: "agent",
            senderId: input.nudgeAgentId,
            parts: [{ type: "text", text: input.message }],
            status: "completed",
          });
          await tx
            .update(chatConversation)
            .set({
              lastMessageContent: input.message.slice(0, 200),
              lastMessageAt: now,
              lastMessageSenderType: "agent",
              lastMessageSenderId: input.nudgeAgentId,
              updatedAt: now,
            })
            .where(eq(chatConversation.id, input.conversationId));
          if (verdict === "continue_agent" && conv.defaultAgentId && conv.createdBy) {
            await tx.insert(chatWakeAction).values({
              sourceMessageId: input.occurrenceId,
              conversationId: conv.id,
              userId: conv.createdBy,
              agentId: conv.defaultAgentId,
              reminder: input.message,
            });
          }
        }
        return true;
      });
    },
  };
}
