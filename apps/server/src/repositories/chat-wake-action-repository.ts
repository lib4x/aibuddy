import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";

import { SYSTEM_LEAD_AGENT, SYSTEM_NUDGE_AGENT } from "@aibuddy/common";
import type { ChatWakeActionRepository } from "@aibuddy/core";

import type { Database } from "@/db";
import { chatConversation, chatMember, chatMessage } from "@/db/schemas/chat";
import { chatWakeAction } from "@/db/schemas/chat-wake-action";
import { proactiveHold } from "@/db/schemas/proactive-control";

const LEASE_MS = 90_000;

export function createChatWakeActionRepository(db: Database): ChatWakeActionRepository {
  const owned = (id: string, token: string) =>
    and(
      eq(chatWakeAction.id, id),
      eq(chatWakeAction.leaseToken, token),
      inArray(chatWakeAction.status, ["accepted", "running"]),
      gt(chatWakeAction.leaseUntil, new Date()),
    );
  return {
    async reconcileExpired(now) {
      await db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(chatWakeAction)
          .where(and(eq(chatWakeAction.status, "running"), lte(chatWakeAction.leaseUntil, new Date(now))))
          .limit(20)
          .for("update", { skipLocked: true });
        for (const row of rows) {
          const [message] = await tx.select().from(chatMessage).where(eq(chatMessage.id, row.id));
          const status =
            message?.status === "completed" ? "succeeded" : message?.status === "cancelled" ? "cancelled" : "failed";
          const error =
            status === "failed"
              ? "Execution interrupted or failed; tool effects must be checked before retrying"
              : null;
          await tx
            .update(chatWakeAction)
            .set({ status, error, finishedAt: new Date(), leaseToken: null, leaseUntil: null })
            .where(eq(chatWakeAction.id, row.id));
          if (message?.status === "streaming")
            await tx
              .update(chatMessage)
              .set({ status: "error", updatedAt: new Date() })
              .where(eq(chatMessage.id, row.id));
        }
      });
    },
    async claimDue(now) {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .select()
          .from(chatWakeAction)
          .where(
            or(
              and(eq(chatWakeAction.status, "pending"), lte(chatWakeAction.nextAttemptAt, new Date(now))),
              and(eq(chatWakeAction.status, "accepted"), lte(chatWakeAction.leaseUntil, new Date(now))),
            ),
          )
          .orderBy(asc(chatWakeAction.nextAttemptAt))
          .limit(1)
          .for("update", { skipLocked: true });
        if (!row) return null;
        const token = randomUUID();
        await tx
          .update(chatWakeAction)
          .set({ status: "accepted", leaseToken: token, leaseUntil: new Date(now + LEASE_MS) })
          .where(eq(chatWakeAction.id, row.id));
        return {
          action: {
            id: row.id,
            conversationId: row.conversationId,
            userId: row.userId,
            agentId: row.agentId,
            reminder: row.reminder,
          },
          token,
        };
      });
    },
    async renew(id, token) {
      const rows = await db
        .update(chatWakeAction)
        .set({ leaseUntil: new Date(Date.now() + LEASE_MS) })
        .where(owned(id, token))
        .returning({ id: chatWakeAction.id });
      return rows.length === 1;
    },
    async start(id, token) {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .select()
          .from(chatWakeAction)
          .where(and(owned(id, token), eq(chatWakeAction.status, "accepted")))
          .for("update");
        if (!row) throw new Error("Wake action is not owned or already started");
        const [conv] = await tx
          .select()
          .from(chatConversation)
          .where(eq(chatConversation.id, row.conversationId))
          .for("update");
        const [hold] = await tx
          .select({ id: proactiveHold.id })
          .from(proactiveHold)
          .where(and(eq(proactiveHold.conversationId, row.conversationId), isNull(proactiveHold.releasedAt)))
          .limit(1);
        if (hold) return null;
        const [membership] = await tx
          .select({ id: chatMember.id })
          .from(chatMember)
          .where(and(eq(chatMember.conversationId, row.conversationId), eq(chatMember.userId, row.userId)))
          .for("share");
        const [agentMembership] = await tx
          .select({ id: chatMember.id })
          .from(chatMember)
          .where(and(eq(chatMember.conversationId, row.conversationId), eq(chatMember.agentId, row.agentId)))
          .for("share");
        const systemAgent = row.agentId === SYSTEM_LEAD_AGENT.id || row.agentId === SYSTEM_NUDGE_AGENT.id;
        const [source] = await tx
          .select({ id: chatMessage.id })
          .from(chatMessage)
          .where(
            and(
              eq(chatMessage.id, row.sourceMessageId),
              eq(chatMessage.conversationId, row.conversationId),
              eq(chatMessage.isDeleted, false),
            ),
          );
        if (
          !conv ||
          !membership ||
          !source ||
          (!agentMembership && !systemAgent) ||
          conv.defaultAgentId !== row.agentId ||
          conv.createdBy !== row.userId
        ) {
          return null;
        }
        const [message] = await tx
          .insert(chatMessage)
          .values({
            id,
            conversationId: row.conversationId,
            senderType: "agent",
            senderId: row.agentId,
            parts: [],
            status: "streaming",
          })
          .returning();
        await tx
          .update(chatWakeAction)
          .set({ status: "running", startedAt: new Date() })
          .where(eq(chatWakeAction.id, id));
        return { id: message.id, createdAt: message.createdAt.toISOString() };
      });
    },
    async defer(id, token) {
      await db
        .update(chatWakeAction)
        .set({ status: "pending", nextAttemptAt: new Date(Date.now() + 5_000), leaseToken: null, leaseUntil: null })
        .where(and(owned(id, token), eq(chatWakeAction.status, "accepted")));
    },
    async cancelPending(conversationId) {
      await db
        .update(chatWakeAction)
        .set({ status: "cancelled", finishedAt: new Date(), leaseToken: null, leaseUntil: null })
        .where(
          and(
            eq(chatWakeAction.conversationId, conversationId),
            inArray(chatWakeAction.status, ["pending", "accepted"]),
          ),
        );
    },
    async fail(id, token, error) {
      await db.transaction(async (tx) => {
        const [row] = await tx.select().from(chatWakeAction).where(owned(id, token)).for("update");
        if (!row) return;
        const retry = row.status === "accepted" && row.failureCount < 2;
        const [message] =
          row.status === "running"
            ? await tx.select({ status: chatMessage.status }).from(chatMessage).where(eq(chatMessage.id, id))
            : [];
        const terminalStatus =
          message?.status === "completed" ? "succeeded" : message?.status === "cancelled" ? "cancelled" : "failed";
        await tx
          .update(chatWakeAction)
          .set({
            status: retry ? "pending" : terminalStatus,
            error: terminalStatus === "failed" || retry ? error.slice(0, 500) : null,
            failureCount: sql`${chatWakeAction.failureCount} + 1`,
            nextAttemptAt: new Date(Date.now() + 30_000),
            leaseToken: null,
            leaseUntil: null,
            finishedAt: retry ? null : new Date(),
          })
          .where(eq(chatWakeAction.id, id));
        if (row.status === "running" && message?.status === "streaming") {
          await tx.update(chatMessage).set({ status: "error", updatedAt: new Date() }).where(eq(chatMessage.id, id));
        }
      });
    },
    async finish(id, token, status) {
      await db.transaction(async (tx) => {
        const [row] = await tx
          .select({ id: chatWakeAction.id })
          .from(chatWakeAction)
          .where(and(owned(id, token), eq(chatWakeAction.status, "running")))
          .for("update");
        if (!row) return;
        const [message] = await tx
          .select({ status: chatMessage.status })
          .from(chatMessage)
          .where(eq(chatMessage.id, id));
        const result =
          message?.status === "completed" ? "succeeded" : message?.status === "cancelled" ? "cancelled" : "failed";
        await tx
          .update(chatWakeAction)
          .set({
            status: result,
            error: result === "failed" ? `Agent execution did not complete (${message?.status ?? status})` : null,
            finishedAt: new Date(),
            leaseToken: null,
            leaseUntil: null,
          })
          .where(eq(chatWakeAction.id, id));
        if (message?.status === "streaming")
          await tx.update(chatMessage).set({ status: "error", updatedAt: new Date() }).where(eq(chatMessage.id, id));
      });
    },
  };
}
