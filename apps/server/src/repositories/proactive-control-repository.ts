import { and, eq } from "drizzle-orm";

import type { ProactiveControlSnapshot } from "@aibuddy/common";
import type { ProactiveControlRepository } from "@aibuddy/core";

import type { Database } from "@/db";
import { chatConversation, chatMember } from "@/db/schemas/chat";
import { proactiveCoverageReview, proactiveHold, proactiveTaskOwnership } from "@/db/schemas/proactive-control";
import { task } from "@/db/schemas/task";
import { toProactiveHold } from "@/mappers/proactive-control-mapper";

import { loadProactiveControlSnapshot } from "./proactive-control-snapshot";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

async function findMembership(tx: Database | Transaction, userId: string, conversationId: string) {
  const [member] = await tx
    .select({ id: chatMember.id })
    .from(chatMember)
    .where(and(eq(chatMember.conversationId, conversationId), eq(chatMember.userId, userId)))
    .limit(1);
  return Boolean(member);
}
async function lockMembership(tx: Transaction, userId: string, conversationId: string) {
  const [member] = await tx
    .select({ id: chatMember.id })
    .from(chatMember)
    .where(and(eq(chatMember.conversationId, conversationId), eq(chatMember.userId, userId)))
    .limit(1)
    .for("share");
  return Boolean(member);
}

export function createProactiveControlRepository(db: Database): ProactiveControlRepository {
  return {
    async reviewCoverage(userId, input) {
      if (input.confirmation !== "historical_holds_and_ownership_reconciled") return false;
      return db.transaction(async (tx) => {
        const [conversation] = await tx
          .select()
          .from(chatConversation)
          .where(eq(chatConversation.id, input.conversationId))
          .for("update");
        if (
          !conversation ||
          conversation.createdBy !== userId ||
          !(await lockMembership(tx, userId, input.conversationId))
        )
          return false;
        const snapshot = await loadProactiveControlSnapshot(tx, input.conversationId);
        if (snapshot.truncated || snapshot.stateKey !== input.expectedStateKey) return false;
        await tx.insert(proactiveCoverageReview).values({
          conversationId: input.conversationId,
          stateKey: snapshot.stateKey,
          coverageKey: snapshot.coverageKey,
          reviewedBy: userId,
          note: input.note,
          expiresAt: new Date(Date.now() + 86_400_000),
        });
        return true;
      });
    },
    canRead: (userId, conversationId) => findMembership(db, userId, conversationId),
    async addHold(userId, input) {
      return db.transaction(async (tx) => {
        await tx
          .select({ id: chatConversation.id })
          .from(chatConversation)
          .where(eq(chatConversation.id, input.conversationId))
          .for("update");
        if (!(await lockMembership(tx, userId, input.conversationId))) return null;
        const [inserted] = await tx
          .insert(proactiveHold)
          .values({ ...input, createdBy: userId })
          .onConflictDoNothing()
          .returning();
        const row =
          inserted ??
          (
            await tx
              .select()
              .from(proactiveHold)
              .where(and(eq(proactiveHold.createdBy, userId), eq(proactiveHold.requestId, input.requestId)))
          )[0];
        // A retried command returns its original state, including a prior release; it never reactivates it.
        if (
          !row ||
          row.conversationId !== input.conversationId ||
          row.requirement !== input.requirement ||
          row.reason !== input.reason
        )
          return null;
        return toProactiveHold(row);
      });
    },
    async releaseHold(userId, id, reason) {
      return db.transaction(async (tx) => {
        const [row] = await tx.select().from(proactiveHold).where(eq(proactiveHold.id, id)).for("update");
        if (!row || row.createdBy !== userId || !(await lockMembership(tx, userId, row.conversationId))) return false;
        if (row.releasedAt) return true;
        await tx
          .update(proactiveHold)
          .set({ releasedBy: userId, releasedAt: new Date(), releaseReason: reason })
          .where(eq(proactiveHold.id, id));
        return true;
      });
    },
    async registerOwnership(userId, conversationId, taskId) {
      return db.transaction(async (tx) => {
        if (!(await lockMembership(tx, userId, conversationId))) return false;
        const [owned] = await tx
          .select({ id: task.id })
          .from(task)
          .where(and(eq(task.id, taskId), eq(task.userId, userId)))
          .for("share");
        if (!owned) return false;
        await tx
          .insert(proactiveTaskOwnership)
          .values({ conversationId, taskId, registeredBy: userId })
          .onConflictDoNothing();
        return true;
      });
    },
    async removeOwnership(userId, conversationId, taskId) {
      return db.transaction(async (tx) => {
        if (!(await lockMembership(tx, userId, conversationId))) return false;
        const [owned] = await tx
          .select({ id: task.id })
          .from(task)
          .where(and(eq(task.id, taskId), eq(task.userId, userId)))
          .for("share");
        if (!owned) return false;
        await tx
          .delete(proactiveTaskOwnership)
          .where(
            and(eq(proactiveTaskOwnership.conversationId, conversationId), eq(proactiveTaskOwnership.taskId, taskId)),
          );
        return true;
      });
    },
    async loadSnapshot(conversationId): Promise<ProactiveControlSnapshot> {
      return db.transaction(
        async (tx) => {
          return loadProactiveControlSnapshot(tx, conversationId);
        },
        { isolationLevel: "repeatable read", accessMode: "read only" },
      );
    },
  };
}
