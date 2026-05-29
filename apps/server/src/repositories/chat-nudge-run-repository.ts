/**
 * ChatNudgeRunRepository — audit log for Nudge agent fires.
 *
 * Server-only (no desktop equivalent because nudge timing requires BullMQ +
 * Redis). Each row records one fire's outcome: the verdict, the reason text
 * from the LLM, and — when the nudge wrote a chat message — the message id
 * for cross-reference. `consecutiveSinceUserOrPeerAgent` counts back-to-back
 * nudges with no intervening user / non-nudge-agent post, used to cap chains.
 */

import { and, eq, gt, isNull, ne, or } from "drizzle-orm";

import type { Database } from "@/db";
import { chatMessage, chatNudgeRun } from "@/db/schemas";

export type NudgeVerdict = "complete" | "continue_agent" | "suggest_user";

export interface NudgeRunRow {
  id: string;
  conversationId: string;
  nudgeAgentId: string;
  firedAt: string;
  verdict: NudgeVerdict;
  reason: string;
  messageId: string | null;
  consecutiveSinceUserOrPeerAgent: number;
}

export interface InsertNudgeRunInput {
  conversationId: string;
  nudgeAgentId: string;
  verdict: NudgeVerdict;
  reason: string;
  messageId: string | null;
  consecutiveSinceUserOrPeerAgent: number;
}

export interface ChatNudgeRunRepository {
  findLatest(conversationId: string): Promise<NudgeRunRow | null>;
  /**
   * Count chat messages on `conversationId` that arrived strictly after
   * `firedAt`, excluding messages whose senderId === `excludeSenderId`
   * (used to skip the nudge agent's own posts when measuring whether anyone
   * else replied between two nudge fires).
   */
  countMessagesAfter(conversationId: string, firedAt: Date, excludeSenderId: string): Promise<number>;
  insert(input: InsertNudgeRunInput): Promise<NudgeRunRow>;
}

function toRow(r: typeof chatNudgeRun.$inferSelect): NudgeRunRow {
  return {
    id: r.id,
    conversationId: r.conversationId,
    nudgeAgentId: r.nudgeAgentId,
    firedAt: r.firedAt.toISOString(),
    verdict: r.verdict as NudgeVerdict,
    reason: r.reason,
    messageId: r.messageId,
    consecutiveSinceUserOrPeerAgent: r.consecutiveSinceUserOrPeerAgent,
  };
}

export function createChatNudgeRunRepository(db: Database): ChatNudgeRunRepository {
  return {
    async findLatest(conversationId) {
      const row = await db.query.chatNudgeRun.findFirst({
        where: eq(chatNudgeRun.conversationId, conversationId),
        orderBy: (t, { desc: d }) => d(t.firedAt),
      });
      return row ? toRow(row) : null;
    },

    async countMessagesAfter(conversationId, firedAt, excludeSenderId) {
      // `senderId` is nullable on chat_message; the `or(isNull, ne)` keeps any
      // null-senderId rows in the count (defensive — we never want a null
      // sender masking activity that the chain counter should respect).
      const rows = await db.query.chatMessage.findMany({
        where: and(
          eq(chatMessage.conversationId, conversationId),
          gt(chatMessage.createdAt, firedAt),
          or(isNull(chatMessage.senderId), ne(chatMessage.senderId, excludeSenderId)),
        ),
        columns: { id: true },
      });
      return rows.length;
    },

    async insert(input) {
      const [row] = await db
        .insert(chatNudgeRun)
        .values({
          conversationId: input.conversationId,
          nudgeAgentId: input.nudgeAgentId,
          verdict: input.verdict,
          reason: input.reason,
          messageId: input.messageId,
          consecutiveSinceUserOrPeerAgent: input.consecutiveSinceUserOrPeerAgent,
        })
        .returning();
      return toRow(row);
    },
  };
}
