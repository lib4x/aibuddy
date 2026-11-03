/**
 * PG TeamRepository — PostgreSQL implementation of the TeamRepository interface.
 */

import { and, count, desc, eq, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";

import type {
  CreateTeamTaskInput,
  SendTeamMessageInput,
  SpawnMemberInput,
  TeamMemberStatus,
  TeamStatus,
  TeamTaskFailureCause,
  TeamTaskResult,
  TeamTaskStatus,
} from "@aibuddy/common";
import type { FinalizeMemberMessageInput, StartMemberMessageInput, TeamRepository } from "@aibuddy/core";

import type { Database } from "@/db";
import { team, teamMember, teamMemberMessage, teamMessage, teamTask, teamTaskDelivery } from "@/db/schemas";
import {
  toTeam,
  toTeamMember,
  toTeamMemberMessage,
  toTeamMessage,
  toTeamTask,
  toTeamTaskDelivery,
} from "@/mappers/team-mapper";

export function createTeamRepository(db: Database): TeamRepository {
  return {
    // ── Team CRUD ──

    async createTeam(taskId, name, coordinatorAgentId) {
      const [row] = await db.insert(team).values({ taskId, name, coordinatorAgentId }).returning();
      return toTeam(row);
    },

    async getTeam(teamId) {
      const row = await db.query.team.findFirst({ where: eq(team.id, teamId) });
      return row ? toTeam(row) : null;
    },

    async getTeamByTaskId(taskId) {
      const row = await db.query.team.findFirst({
        where: and(eq(team.taskId, taskId), eq(team.status, "active")),
      });
      return row ? toTeam(row) : null;
    },

    async updateTeamStatus(teamId, status: TeamStatus, completedAt) {
      await db
        .update(team)
        .set({ status, completedAt: completedAt ? new Date(completedAt) : undefined })
        .where(eq(team.id, teamId));
    },

    // ── Members ──

    async addMember(teamId, input: SpawnMemberInput, modelId, role) {
      const [row] = await db
        .insert(teamMember)
        .values({
          teamId,
          name: input.name,
          agentType: input.agentType,
          modelId,
          role,
        })
        .returning();
      return toTeamMember(row);
    },

    async getMember(memberId) {
      const row = await db.query.teamMember.findFirst({ where: eq(teamMember.id, memberId) });
      return row ? toTeamMember(row) : null;
    },

    async getMemberByName(teamId, name) {
      const row = await db.query.teamMember.findFirst({
        where: and(eq(teamMember.teamId, teamId), eq(teamMember.name, name)),
      });
      return row ? toTeamMember(row) : null;
    },

    async memberNameEverUsed(teamId, name) {
      const [row] = await db
        .select({ value: count() })
        .from(teamMember)
        .where(and(eq(teamMember.teamId, teamId), eq(teamMember.name, name)));
      return (row?.value ?? 0) > 0;
    },

    async listMembers(teamId) {
      const rows = await db.query.teamMember.findMany({
        where: eq(teamMember.teamId, teamId),
        orderBy: (m, { asc }) => asc(m.createdAt),
      });
      return rows.map(toTeamMember);
    },

    async updateMemberStatus(memberId, status: TeamMemberStatus) {
      await db.update(teamMember).set({ status }).where(eq(teamMember.id, memberId));
    },

    // ── Stream liveness ──
    //
    // All four methods write/read the (stream_run_id, heartbeat_at) pair on
    // team_member. Keep them isolated from the status-vocabulary methods
    // above: status is "agent's work intent" (declared to the team); run_id +
    // heartbeat are "process liveness" (declared by the runtime to itself).
    // Conflating the two in earlier drafts produced confusing logic ("idle"
    // covers both alive-between-turns and stream-ended-waiting; only run_id
    // can tell them apart at the DB level).

    async claimMemberStream(memberId, runId) {
      // Cross-instance CAS: only an unowned member can acquire a run. Stale
      // owners are cleared explicitly by boot recovery / the heartbeat reaper.
      const result = await db
        .update(teamMember)
        .set({ streamRunId: runId, heartbeatAt: new Date() })
        .where(and(eq(teamMember.id, memberId), isNull(teamMember.streamRunId)))
        .returning({ id: teamMember.id });
      return result.length > 0;
    },

    async heartbeatMember(memberId, runId) {
      // CAS by runId — only the rightful owner can bump heartbeat. If the
      // reaper has cleared run_id (treated the stream as zombie), or a new
      // stream has taken over, this update touches zero rows → caller learns
      // it's been disowned and aborts.
      const result = await db
        .update(teamMember)
        .set({ heartbeatAt: new Date() })
        .where(and(eq(teamMember.id, memberId), eq(teamMember.streamRunId, runId)))
        .returning({ id: teamMember.id });
      return result.length > 0;
    },

    async releaseMemberStream(memberId, runId) {
      // CAS — only clear if we're still the owner. Silent on mismatch:
      // someone (reaper / replacement) already won and we don't want to
      // accidentally wipe their claim.
      await db
        .update(teamMember)
        .set({ streamRunId: null, heartbeatAt: null })
        .where(and(eq(teamMember.id, memberId), eq(teamMember.streamRunId, runId)));
    },

    async reapMemberStream(memberId, runId, staleBefore) {
      const rows = await db
        .update(teamMember)
        .set({ streamRunId: null, heartbeatAt: null })
        .where(
          and(eq(teamMember.id, memberId), eq(teamMember.streamRunId, runId), lt(teamMember.heartbeatAt, staleBefore)),
        )
        .returning({ id: teamMember.id });
      return rows.length > 0;
    },

    async listStaleStreams(staleBefore) {
      // Active teams only — historical / completed teams can't have living
      // streams worth recovering. role filter skips Lead (no team-execution stream).
      const rows = await db
        .select({
          teamId: teamMember.teamId,
          memberId: teamMember.id,
          runId: teamMember.streamRunId,
        })
        .from(teamMember)
        .innerJoin(team, eq(team.id, teamMember.teamId))
        .where(
          and(eq(team.status, "active"), isNotNull(teamMember.streamRunId), lt(teamMember.heartbeatAt, staleBefore)),
        );
      return rows.filter((r): r is { teamId: string; memberId: string; runId: string } => r.runId !== null);
    },

    async forceReleaseAllStreams() {
      // Boot-time cleanup — wipe every active claim. Safe because the only
      // processes that could legitimately hold a claim are dead by the time
      // this runs (server startup). Returns the row count for boot logs.
      return db.transaction(async (tx) => {
        const rows = await tx
          .select({ memberId: teamMember.id, runId: teamMember.streamRunId })
          .from(teamMember)
          .innerJoin(team, eq(team.id, teamMember.teamId))
          .where(and(eq(team.status, "active"), isNotNull(teamMember.streamRunId)));
        const claims = rows.filter((row): row is { memberId: string; runId: string } => row.runId !== null);
        if (claims.length > 0) {
          await tx
            .update(teamMember)
            .set({ streamRunId: null, heartbeatAt: null })
            .where(
              inArray(
                teamMember.id,
                claims.map((claim) => claim.memberId),
              ),
            );
        }
        return claims;
      });
    },

    // ── Team Tasks ──

    async createTask(teamId, input: CreateTeamTaskInput) {
      // Status is always provisional — coordinator calls refreshTaskStatuses
      // right after createTask to compute the real status from dependencies.
      // Default "pending" lets refreshTaskStatuses do its job uniformly.
      const [row] = await db
        .insert(teamTask)
        .values({
          teamId,
          title: input.title,
          prompt: input.prompt,
          status: "pending",
          assignedTo: input.assignedTo ?? null,
          dependencies: input.dependencies ?? [],
        })
        .returning();
      return toTeamTask(row);
    },

    async getTask(taskId) {
      const row = await db.query.teamTask.findFirst({ where: eq(teamTask.id, taskId) });
      return row ? toTeamTask(row) : null;
    },

    async getInProgressTaskByMember(teamId, memberId) {
      const row = await db.query.teamTask.findFirst({
        where: and(eq(teamTask.teamId, teamId), eq(teamTask.assignedTo, memberId), eq(teamTask.status, "in_progress")),
      });
      return row ? toTeamTask(row) : null;
    },

    async listTasks(teamId) {
      const rows = await db.query.teamTask.findMany({
        where: eq(teamTask.teamId, teamId),
        orderBy: (t, { asc }) => asc(t.createdAt),
      });
      return rows.map(toTeamTask);
    },

    async transitionTaskStatus(taskId, expectedStatuses, status: TeamTaskStatus, assignedTo) {
      const updates: Record<string, unknown> = { status };
      if (assignedTo) {
        updates.assignedTo = assignedTo;
        updates.claimedAt = new Date();
      }
      const [row] = await db
        .update(teamTask)
        .set(updates)
        .where(and(eq(teamTask.id, taskId), inArray(teamTask.status, expectedStatuses)))
        .returning();
      if (!row) throw new Error(`Task "${taskId}" is no longer in expected state: ${expectedStatuses.join(", ")}`);
      return toTeamTask(row);
    },

    async completeTask(taskId, result: TeamTaskResult) {
      return db.transaction(async (tx) => {
        // Win the state transition before appending the delivery. Only one
        // concurrent caller can move this revision out of in_progress.
        const [completed] = await tx
          .update(teamTask)
          .set({ status: "completed", result, completedAt: new Date() })
          .where(and(eq(teamTask.id, taskId), eq(teamTask.status, "in_progress")))
          .returning();
        if (!completed) {
          const current = await tx.query.teamTask.findFirst({ where: eq(teamTask.id, taskId) });
          if (!current) throw new Error(`Team task "${taskId}" not found`);
          // Retry after a successful complete is idempotent and must not add
          // another delivery row for the same logical revision.
          if (current.status === "completed") return toTeamTask(current);
          throw new Error(`Team task "${taskId}" is ${current.status}, not in_progress`);
        }
        await tx.insert(teamTaskDelivery).values({
          taskId,
          revision: completed.revision,
          instruction: completed.revisionInstruction,
          dependencyRevisions: completed.dependencyRevisions,
          result,
        });
        return toTeamTask(completed);
      });
    },

    async reviseTask(taskId, instruction, status = "in_progress") {
      const [row] = await db
        .update(teamTask)
        .set({
          status,
          revision: sql`${teamTask.revision} + 1`,
          revisionInstruction: instruction,
          completedAt: null,
          failureCause: null,
          failureReason: null,
          failedAt: null,
        })
        .where(and(eq(teamTask.id, taskId), eq(teamTask.status, "completed")))
        .returning();
      if (!row) throw new Error(`Team task "${taskId}" is not completed and cannot be revised`);
      return toTeamTask(row);
    },

    async updateTaskDependencyRevisions(taskId, revisions) {
      const [row] = await db
        .update(teamTask)
        .set({ dependencyRevisions: revisions })
        .where(eq(teamTask.id, taskId))
        .returning();
      if (!row) throw new Error(`Team task "${taskId}" not found`);
      return toTeamTask(row);
    },

    async listTaskDeliveries(taskId) {
      const rows = await db.query.teamTaskDelivery.findMany({
        where: eq(teamTaskDelivery.taskId, taskId),
        orderBy: (delivery, { asc }) => asc(delivery.revision),
      });
      return rows.map(toTeamTaskDelivery);
    },

    async failTask(taskId, cause: TeamTaskFailureCause, reason: string) {
      const [row] = await db
        .update(teamTask)
        .set({
          status: "failed",
          failureCause: cause,
          failureReason: reason,
          failedAt: new Date(),
        })
        .where(and(eq(teamTask.id, taskId), inArray(teamTask.status, ["claimable", "in_progress"])))
        .returning();
      if (!row) {
        const current = await db.query.teamTask.findFirst({ where: eq(teamTask.id, taskId) });
        if (current?.status === "failed") return toTeamTask(current);
        throw new Error(`Team task "${taskId}" cannot transition to failed`);
      }
      return toTeamTask(row);
    },

    async cancelTask(taskId, reason: string) {
      const [row] = await db
        .update(teamTask)
        .set({
          status: "cancelled",
          failureReason: reason,
          failedAt: new Date(),
        })
        .where(
          and(
            eq(teamTask.id, taskId),
            inArray(teamTask.status, ["pending", "blocked", "stale", "claimable", "in_progress"]),
          ),
        )
        .returning();
      if (!row) {
        const current = await db.query.teamTask.findFirst({ where: eq(teamTask.id, taskId) });
        if (current?.status === "cancelled") return toTeamTask(current);
        throw new Error(`Team task "${taskId}" cannot transition to cancelled`);
      }
      return toTeamTask(row);
    },

    async listOpenTasksByAssignee(teamId, memberId) {
      const rows = await db.query.teamTask.findMany({
        where: and(
          eq(teamTask.teamId, teamId),
          eq(teamTask.assignedTo, memberId),
          or(eq(teamTask.status, "claimable"), eq(teamTask.status, "in_progress")),
        ),
        orderBy: (t, { asc }) => asc(t.createdAt),
      });
      return rows.map(toTeamTask);
    },

    // ── Messages (inter-member async communication) ──

    async sendMessage(teamId, from, input: SendTeamMessageInput) {
      const [row] = await db
        .insert(teamMessage)
        .values({
          teamId,
          fromMemberId: from,
          toMemberId: input.to,
          content: input.content,
        })
        .returning();
      return toTeamMessage(row);
    },

    async consumeMessages(teamId, memberId) {
      // Find unread messages addressed to this member (not from self).
      // Coordinator already splits broadcasts into per-recipient messages,
      // so we only need to match on toMemberId === memberId.
      const rows = await db.query.teamMessage.findMany({
        where: and(eq(teamMessage.teamId, teamId), eq(teamMessage.toMemberId, memberId), isNull(teamMessage.readAt)),
        orderBy: (m, { asc }) => asc(m.createdAt),
      });

      // Exclude self-sent messages (edge case: lead sends to self)
      const forMe = rows.filter((r) => r.fromMemberId !== memberId);
      if (forMe.length === 0) return [];

      // Mark as read in a single UPDATE
      const ids = forMe.map((r) => r.id);
      await db.update(teamMessage).set({ readAt: new Date() }).where(inArray(teamMessage.id, ids));

      return forMe.map(toTeamMessage);
    },

    async countPendingMessages(teamId, memberId) {
      const [row] = await db
        .select({ value: count() })
        .from(teamMessage)
        .where(and(eq(teamMessage.teamId, teamId), eq(teamMessage.toMemberId, memberId), isNull(teamMessage.readAt)));
      return row?.value ?? 0;
    },

    async countAllPendingMessages(teamId) {
      const [row] = await db
        .select({ value: count() })
        .from(teamMessage)
        .where(and(eq(teamMessage.teamId, teamId), isNull(teamMessage.readAt)));
      return row?.value ?? 0;
    },

    // ── Member Messages (execution records) ──

    async startMemberMessage(input: StartMemberMessageInput) {
      const [row] = await db
        .insert(teamMemberMessage)
        .values({
          streamRunId: input.runId,
          teamId: input.teamId,
          memberId: input.memberId,
          trigger: input.trigger,
          activationMode: input.activationMode,
          taskId: input.taskId,
          runStatus: "running",
          wakeReason: input.wakeReason,
          finishReason: "idle", // placeholder until finalize updates
          startedAt: input.startedAt ? new Date(input.startedAt) : new Date(),
        })
        .returning();
      return toTeamMemberMessage(row);
    },

    async finalizeMemberMessage(input: FinalizeMemberMessageInput) {
      const [row] = await db
        .update(teamMemberMessage)
        .set({
          runStatus:
            input.finishReason === "cancelled"
              ? "interrupted"
              : input.finishReason === "error" || input.finishReason === "maxSteps"
                ? "failed"
                : "completed",
          finishReason: input.finishReason,
          parts: input.parts,
          stepCount: input.stepCount,
          inputTokens: input.inputTokens,
          outputTokens: input.outputTokens,
          totalTokens: input.totalTokens,
          endedAt: input.endedAt ? new Date(input.endedAt) : new Date(),
          errorMessage: input.errorMessage,
        })
        .where(and(eq(teamMemberMessage.id, input.messageId), isNull(teamMemberMessage.endedAt)))
        .returning();
      if (!row) {
        const current = await db.query.teamMemberMessage.findFirst({
          where: eq(teamMemberMessage.id, input.messageId),
        });
        if (!current) throw new Error(`team_member_message "${input.messageId}" not found`);
        return toTeamMemberMessage(current);
      }
      return toTeamMemberMessage(row);
    },

    async interruptMemberRun(memberId, runId, reason) {
      const rows = await db
        .update(teamMemberMessage)
        .set({
          runStatus: "interrupted",
          finishReason: "cancelled",
          endedAt: new Date(),
          errorMessage: reason,
        })
        .where(
          and(
            eq(teamMemberMessage.memberId, memberId),
            eq(teamMemberMessage.streamRunId, runId),
            eq(teamMemberMessage.runStatus, "running"),
          ),
        )
        .returning({ id: teamMemberMessage.id });
      return rows.length > 0;
    },

    async markMemberMessageCreditConsumed(messageId) {
      await db.update(teamMemberMessage).set({ creditConsumed: true }).where(eq(teamMemberMessage.id, messageId));
    },

    async listMemberMessages(memberId, limit) {
      const rows = await db.query.teamMemberMessage.findMany({
        where: eq(teamMemberMessage.memberId, memberId),
        orderBy: [desc(teamMemberMessage.startedAt)],
        limit: limit ?? 50,
      });
      return rows.map(toTeamMemberMessage);
    },
  };
}
