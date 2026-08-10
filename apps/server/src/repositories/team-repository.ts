/**
 * PG TeamRepository — PostgreSQL implementation of the TeamRepository interface.
 */

import { and, count, desc, eq, inArray, isNotNull, isNull, lt, or } from "drizzle-orm";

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
import type { FinalizeMemberMessageInput, StartMemberMessageInput, TeamRepository } from "@aibuddy/backend";

import type { Database } from "@/db";
import { team, teamMember, teamMemberMessage, teamMessage, teamTask } from "@/db/schemas";
import { toTeam, toTeamMember, toTeamMemberMessage, toTeamMessage, toTeamTask } from "@/mappers/team-mapper";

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
      // No CAS condition — the in-process activeStreams map is the primary
      // reservation; this just persists the current owner so the reaper has
      // something to match against. If there's a stale run_id from a dead
      // process, we overwrite it: that process is gone by definition.
      const result = await db
        .update(teamMember)
        .set({ streamRunId: runId, heartbeatAt: new Date() })
        .where(eq(teamMember.id, memberId))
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
      const result = await db
        .update(teamMember)
        .set({ streamRunId: null, heartbeatAt: null })
        .from(team)
        .where(and(eq(team.id, teamMember.teamId), eq(team.status, "active"), isNotNull(teamMember.streamRunId)))
        .returning({ id: teamMember.id });
      return result.length;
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

    async updateTaskStatus(taskId, status: TeamTaskStatus, assignedTo) {
      // For claims (claimable → in_progress), use a conditional update for atomicity:
      // only update if current status matches expected, preventing concurrent claims.
      if (status === "in_progress" && assignedTo) {
        const [row] = await db
          .update(teamTask)
          .set({ status, assignedTo, claimedAt: new Date() })
          .where(and(eq(teamTask.id, taskId), eq(teamTask.status, "claimable")))
          .returning();
        if (!row) throw new Error(`Task "${taskId}" is no longer claimable (concurrent claim)`);
        return toTeamTask(row);
      }

      const updates: Record<string, unknown> = { status };
      const [row] = await db.update(teamTask).set(updates).where(eq(teamTask.id, taskId)).returning();
      if (!row) throw new Error(`Team task "${taskId}" not found`);
      return toTeamTask(row);
    },

    async completeTask(taskId, result: TeamTaskResult) {
      const [row] = await db
        .update(teamTask)
        .set({
          status: "completed",
          result,
          completedAt: new Date(),
        })
        .where(eq(teamTask.id, taskId))
        .returning();
      if (!row) throw new Error(`Team task "${taskId}" not found`);
      return toTeamTask(row);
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
        .where(eq(teamTask.id, taskId))
        .returning();
      if (!row) throw new Error(`Team task "${taskId}" not found`);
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
        .where(eq(teamTask.id, taskId))
        .returning();
      if (!row) throw new Error(`Team task "${taskId}" not found`);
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
          teamId: input.teamId,
          memberId: input.memberId,
          trigger: input.trigger,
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
          finishReason: input.finishReason,
          parts: input.parts,
          stepCount: input.stepCount,
          inputTokens: input.inputTokens,
          outputTokens: input.outputTokens,
          totalTokens: input.totalTokens,
          endedAt: input.endedAt ? new Date(input.endedAt) : new Date(),
          errorMessage: input.errorMessage,
        })
        .where(eq(teamMemberMessage.id, input.messageId))
        .returning();
      if (!row) throw new Error(`team_member_message "${input.messageId}" not found`);
      return toTeamMemberMessage(row);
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
