/**
 * Team Coordinator — runtime coordination for Agent Teams.
 *
 * Manages team lifecycle, task dependency resolution, message routing,
 * and member status tracking. This is the core service that team tools
 * and the team execution service interact with.
 *
 * Does NOT manage agent streams — that's the responsibility of
 * TeamExecutionService (which calls agentFactory / runAgentStream).
 */

import type {
  CompleteTeamTaskInput,
  CreateTeamTaskInput,
  SendTeamMessageInput,
  SpawnMemberInput,
  Team,
  TeamMember,
  TeamMessage,
  TeamStatusView,
  TeamTask,
} from "@zapvol/common";

import { AppError } from "../app-error";
import type { Logger } from "../logger";
import type { TeamRepository } from "../repositories/team-repository";

export function createTeamCoordinator(repo: TeamRepository, log: Logger) {
  // ── Closure-level helpers ──

  /**
   * Recalculate statuses of tasks whose dependencies may have changed.
   * A task moves from "blocked" → "claimable" when all deps are "completed",
   * and from "pending" → "blocked" when it has unfinished deps.
   */
  async function refreshTaskStatuses(teamId: string): Promise<void> {
    const tasks = await repo.listTasks(teamId);
    const completedIds = new Set(tasks.filter((t) => t.status === "completed").map((t) => t.id));

    for (const task of tasks) {
      if (task.status === "completed" || task.status === "in_progress") continue;

      const allDepsComplete = task.dependencies.every((depId) => completedIds.has(depId));

      if (allDepsComplete && (task.status === "blocked" || task.status === "pending")) {
        await repo.updateTaskStatus(task.id, "claimable");
      } else if (!allDepsComplete && task.status === "claimable") {
        await repo.updateTaskStatus(task.id, "blocked");
      }
    }
  }

  function assertTeamActive(team: Team): void {
    if (team.status !== "active") {
      throw AppError.conflict(`Team "${team.name}" is ${team.status}, not active`);
    }
  }

  // ── Public API ──

  return {
    // ════════════════════════════════════════════════════════════
    // Team lifecycle
    // ════════════════════════════════════════════════════════════

    async createTeam(taskId: string, name: string): Promise<Team> {
      const existing = await repo.getTeamByTaskId(taskId);
      if (existing && existing.status === "active") {
        throw AppError.conflict(`Task "${taskId}" already has an active team`);
      }

      const team = await repo.createTeam(taskId, name);
      log.info("team.created", { teamId: team.id, taskId, name });
      return team;
    },

    async spawnMember(
      teamId: string,
      input: SpawnMemberInput,
      modelId: string,
      role: "lead" | "member" = "member",
    ): Promise<TeamMember> {
      const team = await repo.getTeam(teamId);
      if (!team) throw AppError.notFound("Team not found");
      assertTeamActive(team);

      const existing = await repo.getMemberByName(teamId, input.name);
      if (existing) {
        throw AppError.conflict(`Member "${input.name}" already exists in this team`);
      }

      const member = await repo.addMember(teamId, input, modelId, role);
      log.info("team.member.spawned", {
        teamId,
        memberId: member.id,
        name: input.name,
        role,
        agentType: input.agentType,
      });
      return member;
    },

    async dissolveTeam(teamId: string): Promise<void> {
      const team = await repo.getTeam(teamId);
      if (!team) throw AppError.notFound("Team not found");
      if (team.status !== "active") return;

      // Mark all running members as completed
      const members = await repo.listMembers(teamId);
      for (const member of members) {
        if (member.status === "running" || member.status === "idle") {
          await repo.updateMemberStatus(member.id, "completed");
        }
      }

      await repo.updateTeamStatus(teamId, "completed", Date.now());
      log.info("team.dissolved", { teamId });
    },

    // ════════════════════════════════════════════════════════════
    // Task coordination
    // ════════════════════════════════════════════════════════════

    async createTask(teamId: string, input: CreateTeamTaskInput): Promise<TeamTask> {
      const team = await repo.getTeam(teamId);
      if (!team) throw AppError.notFound("Team not found");
      assertTeamActive(team);

      const task = await repo.createTask(teamId, input);

      // Resolve initial status based on dependencies
      await refreshTaskStatuses(teamId);
      const updated = await repo.getTask(task.id);

      log.info("team.task.created", { teamId, taskId: task.id, title: input.title, deps: input.dependencies });
      return updated ?? task;
    },

    async claimTask(teamId: string, taskId: string, memberId: string): Promise<TeamTask> {
      const task = await repo.getTask(taskId);
      if (!task) throw AppError.notFound("Team task not found");
      if (task.teamId !== teamId) throw AppError.forbidden("Task does not belong to this team");

      if (task.status !== "claimable") {
        throw AppError.conflict(`Task "${task.title}" is ${task.status}, not claimable`);
      }

      const updated = await repo.updateTaskStatus(taskId, "in_progress", memberId);
      log.info("team.task.claimed", { teamId, taskId, memberId });
      return updated;
    },

    async completeTask(taskId: string, input: CompleteTeamTaskInput): Promise<TeamTask> {
      const task = await repo.getTask(taskId);
      if (!task) throw AppError.notFound("Team task not found");
      if (task.status !== "in_progress") {
        throw AppError.conflict(`Task "${task.title}" is ${task.status}, not in_progress`);
      }

      const updated = await repo.completeTask(taskId, {
        summary: input.summary,
        artifactPaths: input.artifactPaths,
      });

      // Refresh: tasks blocked by this one may now become claimable
      await refreshTaskStatuses(task.teamId);

      log.info("team.task.completed", { teamId: task.teamId, taskId, summary: input.summary });
      return updated;
    },

    async getClaimableTasks(teamId: string): Promise<TeamTask[]> {
      const tasks = await repo.listTasks(teamId);
      return tasks.filter((t) => t.status === "claimable");
    },

    // ════════════════════════════════════════════════════════════
    // Message routing
    // ════════════════════════════════════════════════════════════

    async sendMessage(teamId: string, from: string, input: SendTeamMessageInput): Promise<TeamMessage> {
      const team = await repo.getTeam(teamId);
      if (!team) throw AppError.notFound("Team not found");
      assertTeamActive(team);

      if (input.to === "broadcast") {
        // Broadcast: create a message for each member except the sender
        const members = await repo.listMembers(teamId);
        const recipients = members.filter((m) => m.id !== from);

        let lastMsg: TeamMessage | undefined;
        for (const recipient of recipients) {
          lastMsg = await repo.sendMessage(teamId, from, { to: recipient.id, content: input.content });
        }
        log.info("team.message.broadcast", { teamId, from, recipientCount: recipients.length });
        return lastMsg!;
      }

      const msg = await repo.sendMessage(teamId, from, input);
      log.info("team.message.sent", { teamId, from, to: input.to });
      return msg;
    },

    async consumeMessages(teamId: string, memberId: string): Promise<TeamMessage[]> {
      return repo.consumeMessages(teamId, memberId);
    },

    // ════════════════════════════════════════════════════════════
    // Status queries
    // ════════════════════════════════════════════════════════════

    async getTeamStatus(teamId: string): Promise<TeamStatusView> {
      const team = await repo.getTeam(teamId);
      if (!team) throw AppError.notFound("Team not found");

      const [members, tasks, pendingMessages] = await Promise.all([
        repo.listMembers(teamId),
        repo.listTasks(teamId),
        repo.countAllPendingMessages(teamId),
      ]);

      return { team, members, tasks, pendingMessages };
    },

    async getMember(memberId: string): Promise<TeamMember | null> {
      return repo.getMember(memberId);
    },

    async listMembers(teamId: string): Promise<TeamMember[]> {
      return repo.listMembers(teamId);
    },

    async listTasks(teamId: string): Promise<TeamTask[]> {
      return repo.listTasks(teamId);
    },

    async updateMemberStatus(memberId: string, status: TeamMember["status"], streamId?: string): Promise<void> {
      await repo.updateMemberStatus(memberId, status, streamId);
    },

    async getTeamByTaskId(taskId: string): Promise<Team | null> {
      return repo.getTeamByTaskId(taskId);
    },
  };
}

export type TeamCoordinatorInstance = ReturnType<typeof createTeamCoordinator>;
