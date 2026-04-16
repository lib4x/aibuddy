/**
 * PG TeamRepository — PostgreSQL implementation of the TeamRepository interface.
 */

import { and, count, eq, inArray, isNull } from "drizzle-orm";

import type {
  CreateTeamTaskInput,
  SendTeamMessageInput,
  SpawnMemberInput,
  TeamMemberStatus,
  TeamStatus,
  TeamTaskResult,
  TeamTaskStatus,
} from "@zapvol/common";
import type { TeamRepository } from "@zapvol/backend";

import type { Database } from "@/db";
import { team, teamMember, teamMessage, teamTask } from "@/db/schemas";
import { toTeam, toTeamMember, toTeamMessage, toTeamTask } from "@/mappers/team-mapper";

export function createTeamRepository(db: Database): TeamRepository {
  return {
    // ── Team CRUD ──

    async createTeam(taskId, name) {
      const [row] = await db.insert(team).values({ taskId, name }).returning();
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

    async updateMemberStatus(memberId, status: TeamMemberStatus, streamId) {
      const updates: Record<string, unknown> = { status };
      if (streamId !== undefined) updates.streamId = streamId;
      await db.update(teamMember).set(updates).where(eq(teamMember.id, memberId));
    },

    // ── Team Tasks ──

    async createTask(teamId, input: CreateTeamTaskInput) {
      const hasDeps = input.dependencies && input.dependencies.length > 0;
      const [row] = await db
        .insert(teamTask)
        .values({
          teamId,
          title: input.title,
          description: input.description,
          status: hasDeps ? "pending" : "claimable",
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

    // ── Messages ──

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
  };
}
