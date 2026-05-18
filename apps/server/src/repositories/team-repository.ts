/**
 * PG TeamRepository — PostgreSQL implementation of the TeamRepository interface.
 */

import { and, count, desc, eq, inArray, isNull, or } from "drizzle-orm";

import type {
  CreateTeamTaskInput,
  SendTeamMailInput,
  SpawnMemberInput,
  TeamMemberStatus,
  TeamStatus,
  TeamTaskFailureCause,
  TeamTaskResult,
  TeamTaskStatus,
} from "@zapvol/common";
import type { FinalizeMemberMessageInput, StartMemberMessageInput, TeamRepository } from "@zapvol/backend";

import type { Database } from "@/db";
import { team, teamMail, teamMember, teamMemberMessage, teamTask } from "@/db/schemas";
import { toTeam, toTeamMail, toTeamMember, toTeamMemberMessage, toTeamTask } from "@/mappers/team-mapper";

export function createTeamRepository(db: Database): TeamRepository {
  return {
    // ── Team CRUD ──

    async createTeam(taskId, name, leadAgentId) {
      const [row] = await db.insert(team).values({ taskId, name, leadAgentId }).returning();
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

    // ── Team Tasks ──

    async createTask(teamId, input: CreateTeamTaskInput) {
      const hasDeps = input.dependencies && input.dependencies.length > 0;
      // Pre-assigned + no deps → in_progress directly. See in-memory repo for rationale.
      const preAssignedReady = !hasDeps && !!input.assignedTo;
      const status: TeamTaskStatus = hasDeps ? "pending" : preAssignedReady ? "in_progress" : "claimable";
      const [row] = await db
        .insert(teamTask)
        .values({
          teamId,
          title: input.title,
          prompt: input.prompt,
          status,
          assignedTo: input.assignedTo ?? null,
          dependencies: input.dependencies ?? [],
          ...(preAssignedReady && { claimedAt: new Date() }),
        })
        .returning();
      return toTeamTask(row);
    },

    async getTask(taskId) {
      const row = await db.query.teamTask.findFirst({ where: eq(teamTask.id, taskId) });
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

    // ── Mail (inter-member async communication) ──

    async sendMail(teamId, from, input: SendTeamMailInput) {
      const [row] = await db
        .insert(teamMail)
        .values({
          teamId,
          fromMemberId: from,
          toMemberId: input.to,
          content: input.content,
        })
        .returning();
      return toTeamMail(row);
    },

    async consumeMail(teamId, memberId) {
      // Find unread mails addressed to this member (not from self).
      // Coordinator already splits broadcasts into per-recipient mails,
      // so we only need to match on toMemberId === memberId.
      const rows = await db.query.teamMail.findMany({
        where: and(eq(teamMail.teamId, teamId), eq(teamMail.toMemberId, memberId), isNull(teamMail.readAt)),
        orderBy: (m, { asc }) => asc(m.createdAt),
      });

      // Exclude self-sent mails (edge case: lead sends to self)
      const forMe = rows.filter((r) => r.fromMemberId !== memberId);
      if (forMe.length === 0) return [];

      // Mark as read in a single UPDATE
      const ids = forMe.map((r) => r.id);
      await db.update(teamMail).set({ readAt: new Date() }).where(inArray(teamMail.id, ids));

      return forMe.map(toTeamMail);
    },

    async countPendingMail(teamId, memberId) {
      const [row] = await db
        .select({ value: count() })
        .from(teamMail)
        .where(and(eq(teamMail.teamId, teamId), eq(teamMail.toMemberId, memberId), isNull(teamMail.readAt)));
      return row?.value ?? 0;
    },

    async countAllPendingMail(teamId) {
      const [row] = await db
        .select({ value: count() })
        .from(teamMail)
        .where(and(eq(teamMail.teamId, teamId), isNull(teamMail.readAt)));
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
