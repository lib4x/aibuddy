import { and, desc, eq, or } from "drizzle-orm";

import { SYSTEM_LEAD_AGENT, SYSTEM_NUDGE_AGENT, type ProactiveEvaluationInput } from "@aibuddy/common";
import { buildNudgeAssessmentInput, type NudgeContext } from "@aibuddy/core";

import type { Database } from "@/db";
import { chatConversation, chatMember, chatMessage } from "@/db/schemas/chat";
import { toChatMessage, toConversationSystem } from "@/mappers/chat-mapper";

import { loadProactiveControlSnapshot } from "./proactive-control-snapshot";

export interface NudgeContextRepository {
  captureAssessmentInput(
    occurrenceId: string,
    context: NudgeContext,
    mode: "observe" | "active",
  ): Promise<ProactiveEvaluationInput | null>;
  canWake(conversationId: string, userId: string, agentId: string): Promise<boolean>;
}
export function createNudgeContextRepository(db: Database): NudgeContextRepository {
  return {
    async captureAssessmentInput(occurrenceId, context, mode) {
      return db.transaction(
        async (tx) => {
          const [conv] = await tx
            .select()
            .from(chatConversation)
            .where(eq(chatConversation.id, context.conversation.id));
          if (
            !conv ||
            conv.nudgeAgentId !== context.conversation.nudgeAgentId ||
            (conv.lastMessageAt?.toISOString() ?? null) !== context.conversation.lastMessageAt
          )
            return null;
          const messages = await tx
            .select()
            .from(chatMessage)
            .where(
              and(
                eq(chatMessage.conversationId, conv.id),
                eq(chatMessage.isDeleted, false),
                eq(chatMessage.status, "completed"),
              ),
            )
            .orderBy(desc(chatMessage.createdAt), desc(chatMessage.id))
            .limit(20);
          const members = await tx.select().from(chatMember).where(eq(chatMember.conversationId, conv.id));
          const systemAgent =
            conv.defaultAgentId === SYSTEM_LEAD_AGENT.id || conv.defaultAgentId === SYSTEM_NUDGE_AGENT.id;
          const wakeAllowed =
            members.some((member) => member.userId === conv.createdBy) &&
            (systemAgent || members.some((member) => member.agentId === conv.defaultAgentId));
          const controls = await loadProactiveControlSnapshot(tx, conv.id);
          return buildNudgeAssessmentInput({
            occurrenceId,
            mode,
            context: {
              ...context,
              conversation: toConversationSystem(conv),
              messages: messages.reverse().map((row) => toChatMessage(row)),
            },
            ownership: [],
            controls,
            capturedAt: Date.now(),
            wakeAllowed,
          });
        },
        { isolationLevel: "repeatable read", accessMode: "read only" },
      );
    },
    async canWake(conversationId, userId, agentId) {
      const rows = await db
        .select({ userId: chatMember.userId, agentId: chatMember.agentId })
        .from(chatMember)
        .where(
          and(
            eq(chatMember.conversationId, conversationId),
            or(eq(chatMember.userId, userId), eq(chatMember.agentId, agentId)),
          ),
        );
      const systemAgent = agentId === SYSTEM_LEAD_AGENT.id || agentId === SYSTEM_NUDGE_AGENT.id;
      return rows.some((row) => row.userId === userId) && (systemAgent || rows.some((row) => row.agentId === agentId));
    },
  };
}
