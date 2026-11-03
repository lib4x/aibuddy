import { createHash } from "node:crypto";
import { and, desc, eq, gt, inArray, isNull, ne, notInArray, or, sql } from "drizzle-orm";

import type { ProactiveControlSnapshot, ProactiveOwnership } from "@aibuddy/common";

import type { Database } from "@/db";
import { chatConversation, chatMember, chatMessage } from "@/db/schemas/chat";
import { chatWakeAction } from "@/db/schemas/chat-wake-action";
import { proactiveAction } from "@/db/schemas/proactive-action";
import { proactiveCoverageReview, proactiveHold, proactiveTaskOwnership } from "@/db/schemas/proactive-control";
import { task } from "@/db/schemas/task";
import { team } from "@/db/schemas/team";
import { toProactiveHold } from "@/mappers/proactive-control-mapper";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

export async function loadProactiveControlSnapshot(
  tx: Transaction,
  conversationId: string,
  excludedActionId?: string,
): Promise<ProactiveControlSnapshot> {
  const holds = await tx
    .select()
    .from(proactiveHold)
    .where(and(eq(proactiveHold.conversationId, conversationId), isNull(proactiveHold.releasedAt)))
    .orderBy(desc(proactiveHold.createdAt), proactiveHold.id)
    .limit(17);
  const tasks = await tx
    .select({
      id: task.id,
      linkId: proactiveTaskOwnership.id,
      linkedAt: proactiveTaskOwnership.createdAt,
      updatedAt: task.updatedAt,
      isActive: task.isActive,
      reason: task.lastFinishReason,
    })
    .from(proactiveTaskOwnership)
    .innerJoin(task, eq(task.id, proactiveTaskOwnership.taskId))
    .where(
      and(
        eq(proactiveTaskOwnership.conversationId, conversationId),
        or(
          eq(task.isActive, true),
          isNull(task.lastFinishReason),
          notInArray(task.lastFinishReason, ["completed", "failed", "aborted"]),
        ),
      ),
    )
    .orderBy(desc(task.isActive), desc(task.updatedAt), task.id)
    .limit(17);
  const teams = await tx
    .select()
    .from(team)
    .where(and(eq(team.taskId, conversationId), ne(team.status, "completed"), ne(team.status, "dissolved")))
    .orderBy(sql`case when ${team.status} in ('completed', 'dissolved') then 1 else 0 end`, desc(team.createdAt))
    .limit(17);
  const wakes = await tx
    .select()
    .from(chatWakeAction)
    .where(
      and(
        eq(chatWakeAction.conversationId, conversationId),
        inArray(chatWakeAction.status, ["pending", "accepted", "running"]),
      ),
    )
    .orderBy(
      sql`case when ${chatWakeAction.status} in ('pending', 'accepted', 'running') then 0 else 1 end`,
      desc(chatWakeAction.createdAt),
      chatWakeAction.id,
    )
    .limit(17);
  const actions = await tx
    .select()
    .from(proactiveAction)
    .where(
      and(
        eq(proactiveAction.conversationId, conversationId),
        eq(proactiveAction.status, "pending"),
        excludedActionId ? ne(proactiveAction.id, excludedActionId) : undefined,
      ),
    )
    .orderBy(
      sql`case when ${proactiveAction.status} = 'pending' then 0 else 1 end`,
      desc(proactiveAction.createdAt),
      proactiveAction.id,
    )
    .limit(17);
  const ownership: ProactiveOwnership[] = [
    ...actions.map(
      (row): ProactiveOwnership => ({
        id: row.id,
        kind: "proactive_action",
        status: row.status === "pending" ? "active" : row.status === "succeeded" ? "completed" : "cancelled",
        source: "proactive_action:" + row.id,
        acceptsInput: false,
        subscribed: false,
      }),
    ),
    ...tasks.map(
      (row): ProactiveOwnership => ({
        id: row.id,
        kind: "task",
        status: row.isActive
          ? "active"
          : row.reason === "aborted"
            ? "cancelled"
            : row.reason === "failed"
              ? "failed"
              : row.reason === "completed"
                ? "completed"
                : "active",
        source: "task:" + row.id,
        acceptsInput: false,
        subscribed: false,
      }),
    ),
    ...teams.map(
      (row): ProactiveOwnership => ({
        id: row.id,
        kind: "team",
        status: row.status === "completed" ? "completed" : row.status === "dissolved" ? "cancelled" : "active",
        source: "team:" + row.id,
        acceptsInput: false,
        subscribed: false,
      }),
    ),
    ...wakes.map(
      (row): ProactiveOwnership => ({
        id: row.id,
        kind: "chat_wake_action",
        status:
          row.status === "succeeded"
            ? "completed"
            : row.status === "cancelled"
              ? "cancelled"
              : row.status === "failed"
                ? "failed"
                : "active",
        source: "chat_wake_action:" + row.id,
        acceptsInput: false,
        subscribed: false,
      }),
    ),
  ].sort((a, b) => Number(b.status === "active") - Number(a.status === "active"));
  const capturedAt = Date.now();
  const [conversation] = await tx.select().from(chatConversation).where(eq(chatConversation.id, conversationId));
  const members = await tx
    .select({ id: chatMember.id, userId: chatMember.userId, agentId: chatMember.agentId, role: chatMember.role })
    .from(chatMember)
    .where(eq(chatMember.conversationId, conversationId))
    .orderBy(chatMember.id);
  const [history] = await tx
    .select({ count: sql<string>`count(*)`, updatedAt: sql<string | null>`max(${chatMessage.updatedAt})` })
    .from(chatMessage)
    .where(eq(chatMessage.conversationId, conversationId));
  const [holdHistory] = await tx
    .select({ count: sql<string>`count(*)`, releasedAt: sql<string | null>`max(${proactiveHold.releasedAt})` })
    .from(proactiveHold)
    .where(eq(proactiveHold.conversationId, conversationId));
  const [humanHistory] = await tx
    .select({ count: sql<string>`count(*)`, updatedAt: sql<string | null>`max(${chatMessage.updatedAt})` })
    .from(chatMessage)
    .where(and(eq(chatMessage.conversationId, conversationId), eq(chatMessage.senderType, "user")));
  const links = await tx
    .select({ id: proactiveTaskOwnership.id, taskId: proactiveTaskOwnership.taskId })
    .from(proactiveTaskOwnership)
    .where(eq(proactiveTaskOwnership.conversationId, conversationId))
    .orderBy(proactiveTaskOwnership.id);
  // Coverage is a historical human-instruction/registration boundary, not a version of every agent response.
  // New free-text human input still invalidates it until a trustworthy instruction intake exists.
  const coverageKey = createHash("sha256")
    .update(
      JSON.stringify({
        members,
        humanHistory,
        holdHistory,
        links,
        binding: {
          owner: conversation?.createdBy,
          nudge: conversation?.nudgeAgentId,
          agent: conversation?.defaultAgentId,
        },
      }),
    )
    .digest("hex");
  const stateKey = createHash("sha256")
    .update(JSON.stringify({ conversation, members, history, holdHistory, holds, tasks, teams, wakes, actions }))
    .digest("hex");
  const truncated = holds.length > 16 || ownership.length > 16;
  const [review] = await tx
    .select()
    .from(proactiveCoverageReview)
    .where(
      and(
        eq(proactiveCoverageReview.conversationId, conversationId),
        eq(proactiveCoverageReview.coverageKey, coverageKey),
        eq(proactiveCoverageReview.reviewedBy, conversation?.createdBy ?? ""),
        gt(proactiveCoverageReview.expiresAt, new Date(capturedAt)),
      ),
    )
    .orderBy(desc(proactiveCoverageReview.reviewedAt))
    .limit(1);
  const reviewed = Boolean(review && !truncated && members.some((member) => member.userId === review.reviewedBy));
  return {
    holds: holds.slice(0, 16).map(toProactiveHold),
    ownership: ownership.slice(0, 16),
    capturedAt,
    stateKey,
    coverageKey,
    truncated,
    review: reviewed
      ? {
          id: review.id,
          reviewedBy: review.reviewedBy,
          reviewedAt: review.reviewedAt.getTime(),
          expiresAt: review.expiresAt.getTime(),
        }
      : null,
    coverage: { holds: reviewed ? "complete" : "partial", ownership: reviewed ? "complete" : "partial" },
    evidenceGaps: reviewed
      ? []
      : [
          "Hold ledger covers authenticated structured controls and recorded Stop operations; historical or free-text stop/wait instructions have not been authoritatively reconciled.",
          "Ownership covers explicit task links, conversation teams and wake actions; unlinked historical tasks are not discoverable. Registration does not authorize task input delivery.",
          ...(holds.length > 16 || ownership.length > 16
            ? ["Snapshot truncated to 16 holds and 16 owners; absence cannot establish completeness."]
            : []),
        ],
  };
}
