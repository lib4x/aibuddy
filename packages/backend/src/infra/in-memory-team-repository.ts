/**
 * In-memory TeamRepository — for tests and desktop (SQLite alternative).
 *
 * All state lives in Maps. No persistence — data is lost on process restart.
 * Thread-safe for single-process use (no distributed locks needed).
 */

import { randomUUID } from "crypto";

import type {
  CreateTeamTaskInput,
  SendTeamMessageInput,
  SpawnMemberInput,
  Team,
  TeamMember,
  TeamMemberStatus,
  TeamMessage,
  TeamStatus,
  TeamTask,
  TeamTaskResult,
  TeamTaskStatus,
} from "@zapvol/common";

import type { TeamRepository } from "../repositories/team-repository";

export function createInMemoryTeamRepository(): TeamRepository {
  const teams = new Map<string, Team>();
  const members = new Map<string, TeamMember>();
  const tasks = new Map<string, TeamTask>();
  const messages = new Map<string, TeamMessage>();

  // Secondary indexes
  const teamsByTaskId = new Map<string, string>(); // parent taskId → teamId
  const membersByTeam = new Map<string, Set<string>>(); // teamId → Set<memberId>
  const tasksByTeam = new Map<string, Set<string>>(); // teamId → Set<taskId>
  const messagesByTeam = new Map<string, Set<string>>(); // teamId → Set<messageId>

  function getOrCreateSet<K>(map: Map<K, Set<string>>, key: K): Set<string> {
    let set = map.get(key);
    if (!set) {
      set = new Set();
      map.set(key, set);
    }
    return set;
  }

  return {
    // ── Team CRUD ──

    async createTeam(taskId: string, name: string): Promise<Team> {
      const team: Team = {
        id: randomUUID(),
        taskId,
        name,
        status: "active",
        createdAt: Date.now(),
      };
      teams.set(team.id, team);
      teamsByTaskId.set(taskId, team.id);
      return team;
    },

    async getTeam(teamId: string): Promise<Team | null> {
      return teams.get(teamId) ?? null;
    },

    async getTeamByTaskId(taskId: string): Promise<Team | null> {
      const teamId = teamsByTaskId.get(taskId);
      return teamId ? (teams.get(teamId) ?? null) : null;
    },

    async updateTeamStatus(teamId: string, status: TeamStatus, completedAt?: number): Promise<void> {
      const team = teams.get(teamId);
      if (!team) return;
      team.status = status;
      if (completedAt) team.completedAt = completedAt;
    },

    // ── Members ──

    async addMember(
      teamId: string,
      input: SpawnMemberInput,
      modelId: string,
      role: "lead" | "member",
    ): Promise<TeamMember> {
      const member: TeamMember = {
        id: randomUUID(),
        teamId,
        name: input.name,
        agentType: input.agentType,
        role,
        status: "idle",
        modelId,
        createdAt: Date.now(),
      };
      members.set(member.id, member);
      getOrCreateSet(membersByTeam, teamId).add(member.id);
      return member;
    },

    async getMember(memberId: string): Promise<TeamMember | null> {
      return members.get(memberId) ?? null;
    },

    async getMemberByName(teamId: string, name: string): Promise<TeamMember | null> {
      const ids = membersByTeam.get(teamId);
      if (!ids) return null;
      for (const id of ids) {
        const m = members.get(id);
        if (m && m.name === name) return m;
      }
      return null;
    },

    async listMembers(teamId: string): Promise<TeamMember[]> {
      const ids = membersByTeam.get(teamId);
      if (!ids) return [];
      return [...ids].map((id) => members.get(id)!).filter(Boolean);
    },

    async updateMemberStatus(memberId: string, status: TeamMemberStatus, streamId?: string): Promise<void> {
      const member = members.get(memberId);
      if (!member) return;
      member.status = status;
      if (streamId !== undefined) member.streamId = streamId;
    },

    // ── Team Tasks ──

    async createTask(teamId: string, input: CreateTeamTaskInput): Promise<TeamTask> {
      const hasDeps = input.dependencies && input.dependencies.length > 0;
      const task: TeamTask = {
        id: randomUUID(),
        teamId,
        title: input.title,
        description: input.description,
        status: hasDeps ? "pending" : "claimable",
        assignedTo: input.assignedTo,
        dependencies: input.dependencies ?? [],
        createdAt: Date.now(),
      };
      tasks.set(task.id, task);
      getOrCreateSet(tasksByTeam, teamId).add(task.id);
      return task;
    },

    async getTask(taskId: string): Promise<TeamTask | null> {
      return tasks.get(taskId) ?? null;
    },

    async listTasks(teamId: string): Promise<TeamTask[]> {
      const ids = tasksByTeam.get(teamId);
      if (!ids) return [];
      return [...ids].map((id) => tasks.get(id)!).filter(Boolean);
    },

    async updateTaskStatus(taskId: string, status: TeamTaskStatus, assignedTo?: string): Promise<TeamTask> {
      const task = tasks.get(taskId);
      if (!task) throw new Error(`Team task "${taskId}" not found`);
      // Guard against concurrent claims
      if (status === "in_progress" && assignedTo && task.status !== "claimable") {
        throw new Error(`Task "${taskId}" is no longer claimable (concurrent claim)`);
      }
      task.status = status;
      if (assignedTo) {
        task.assignedTo = assignedTo;
        task.claimedAt = Date.now();
      }
      return { ...task };
    },

    async completeTask(taskId: string, result: TeamTaskResult): Promise<TeamTask> {
      const task = tasks.get(taskId);
      if (!task) throw new Error(`Team task "${taskId}" not found`);
      task.status = "completed";
      task.result = result;
      task.completedAt = Date.now();
      return { ...task };
    },

    // ── Messages ──

    async sendMessage(teamId: string, from: string, input: SendTeamMessageInput): Promise<TeamMessage> {
      const msg: TeamMessage = {
        id: randomUUID(),
        teamId,
        from,
        to: input.to,
        content: input.content,
        createdAt: Date.now(),
      };
      messages.set(msg.id, msg);
      getOrCreateSet(messagesByTeam, teamId).add(msg.id);
      return msg;
    },

    async consumeMessages(teamId: string, memberId: string): Promise<TeamMessage[]> {
      const ids = messagesByTeam.get(teamId);
      if (!ids) return [];

      // Coordinator already splits broadcasts into per-recipient messages,
      // so we only match on msg.to === memberId.
      const result: TeamMessage[] = [];
      for (const id of ids) {
        const msg = messages.get(id);
        if (!msg) continue;
        if (!msg.readAt && msg.to === memberId && msg.from !== memberId) {
          msg.readAt = Date.now();
          result.push({ ...msg });
        }
      }
      return result;
    },

    async countPendingMessages(teamId: string, memberId: string): Promise<number> {
      const ids = messagesByTeam.get(teamId);
      if (!ids) return 0;
      let count = 0;
      for (const id of ids) {
        const msg = messages.get(id);
        if (msg && !msg.readAt && msg.to === memberId && msg.from !== memberId) {
          count++;
        }
      }
      return count;
    },

    async countAllPendingMessages(teamId: string): Promise<number> {
      const ids = messagesByTeam.get(teamId);
      if (!ids) return 0;
      let count = 0;
      for (const id of ids) {
        const msg = messages.get(id);
        if (msg && !msg.readAt) count++;
      }
      return count;
    },
  };
}
