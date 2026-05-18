/**
 * In-memory TeamRepository — for tests and desktop (SQLite alternative).
 *
 * All state lives in Maps. No persistence — data is lost on process restart.
 * Thread-safe for single-process use (no distributed locks needed).
 */

import { randomUUID } from "crypto";

import type {
  CreateTeamTaskInput,
  SendTeamMailInput,
  SpawnMemberInput,
  Team,
  TeamMail,
  TeamMember,
  TeamMemberMessage,
  TeamMemberStatus,
  TeamStatus,
  TeamTask,
  TeamTaskFailureCause,
  TeamTaskResult,
  TeamTaskStatus,
} from "@zapvol/common";

import type {
  FinalizeMemberMessageInput,
  StartMemberMessageInput,
  TeamRepository,
} from "../repositories/team-repository";

export function createInMemoryTeamRepository(): TeamRepository {
  const teams = new Map<string, Team>();
  const members = new Map<string, TeamMember>();
  const tasks = new Map<string, TeamTask>();
  const mails = new Map<string, TeamMail>();
  const memberMessages = new Map<string, TeamMemberMessage>();

  // Secondary indexes
  const teamsByTaskId = new Map<string, string>(); // parent taskId → teamId
  const membersByTeam = new Map<string, Set<string>>(); // teamId → Set<memberId>
  const tasksByTeam = new Map<string, Set<string>>(); // teamId → Set<taskId>
  const mailsByTeam = new Map<string, Set<string>>(); // teamId → Set<mailId>
  const memberMessagesByMember = new Map<string, Set<string>>(); // memberId → Set<memberMessageId>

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

    async createTeam(taskId: string, name: string, leadAgentId?: string): Promise<Team> {
      const team: Team = {
        id: randomUUID(),
        taskId,
        leadAgentId,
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
        status: "spawning",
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

    async updateMemberStatus(memberId: string, status: TeamMemberStatus): Promise<void> {
      const member = members.get(memberId);
      if (!member) return;
      member.status = status;
    },

    // ── Team Tasks ──

    async createTask(teamId: string, input: CreateTeamTaskInput): Promise<TeamTask> {
      const hasDeps = input.dependencies && input.dependencies.length > 0;
      // Pre-assigned + no deps → start in_progress directly. This skips the
      // claim_task step entirely for pre-assigned work: the member just executes
      // and calls complete_team_task. Reasoning: pre-assigning is already a
      // commitment by Lead; the two-step (claimable → claim → in_progress)
      // flow only matters for free-claim tasks where multiple members compete.
      const preAssignedReady = !hasDeps && !!input.assignedTo;
      const now = Date.now();
      const task: TeamTask = {
        id: randomUUID(),
        teamId,
        title: input.title,
        prompt: input.prompt,
        status: hasDeps ? "pending" : preAssignedReady ? "in_progress" : "claimable",
        assignedTo: input.assignedTo,
        dependencies: input.dependencies ?? [],
        createdAt: now,
        ...(preAssignedReady && { claimedAt: now }),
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

    async failTask(taskId: string, cause: TeamTaskFailureCause, reason: string): Promise<TeamTask> {
      const task = tasks.get(taskId);
      if (!task) throw new Error(`Team task "${taskId}" not found`);
      task.status = "failed";
      task.failureCause = cause;
      task.failureReason = reason;
      task.failedAt = Date.now();
      return { ...task };
    },

    async listOpenTasksByAssignee(teamId: string, memberId: string): Promise<TeamTask[]> {
      const ids = tasksByTeam.get(teamId);
      if (!ids) return [];
      const open: TeamTask[] = [];
      for (const id of ids) {
        const t = tasks.get(id);
        if (!t) continue;
        if (t.assignedTo !== memberId) continue;
        if (t.status === "claimable" || t.status === "in_progress") {
          open.push({ ...t });
        }
      }
      return open;
    },

    // ── Mail (inter-member async communication) ──

    async sendMail(teamId: string, from: string, input: SendTeamMailInput): Promise<TeamMail> {
      const mail: TeamMail = {
        id: randomUUID(),
        teamId,
        from,
        to: input.to,
        content: input.content,
        createdAt: Date.now(),
      };
      mails.set(mail.id, mail);
      getOrCreateSet(mailsByTeam, teamId).add(mail.id);
      return mail;
    },

    async consumeMail(teamId: string, memberId: string): Promise<TeamMail[]> {
      const ids = mailsByTeam.get(teamId);
      if (!ids) return [];

      // Coordinator already splits broadcasts into per-recipient mails,
      // so we only match on mail.to === memberId.
      const result: TeamMail[] = [];
      for (const id of ids) {
        const mail = mails.get(id);
        if (!mail) continue;
        if (!mail.readAt && mail.to === memberId && mail.from !== memberId) {
          mail.readAt = Date.now();
          result.push({ ...mail });
        }
      }
      return result;
    },

    async countPendingMail(teamId: string, memberId: string): Promise<number> {
      const ids = mailsByTeam.get(teamId);
      if (!ids) return 0;
      let count = 0;
      for (const id of ids) {
        const mail = mails.get(id);
        if (mail && !mail.readAt && mail.to === memberId && mail.from !== memberId) {
          count++;
        }
      }
      return count;
    },

    async countAllPendingMail(teamId: string): Promise<number> {
      const ids = mailsByTeam.get(teamId);
      if (!ids) return 0;
      let count = 0;
      for (const id of ids) {
        const mail = mails.get(id);
        if (mail && !mail.readAt) count++;
      }
      return count;
    },

    // ── Member Messages (execution records) ──

    async startMemberMessage(input: StartMemberMessageInput): Promise<TeamMemberMessage> {
      const msg: TeamMemberMessage = {
        id: randomUUID(),
        teamId: input.teamId,
        memberId: input.memberId,
        trigger: input.trigger,
        wakeReason: input.wakeReason,
        finishReason: "idle", // placeholder until finalize
        parts: [],
        stepCount: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        startedAt: input.startedAt ?? Date.now(),
        creditConsumed: false,
      };
      memberMessages.set(msg.id, msg);
      getOrCreateSet(memberMessagesByMember, input.memberId).add(msg.id);
      return { ...msg };
    },

    async finalizeMemberMessage(input: FinalizeMemberMessageInput): Promise<TeamMemberMessage> {
      const msg = memberMessages.get(input.messageId);
      if (!msg) throw new Error(`team_member_message "${input.messageId}" not found`);
      msg.finishReason = input.finishReason;
      msg.parts = input.parts;
      msg.stepCount = input.stepCount;
      msg.inputTokens = input.inputTokens;
      msg.outputTokens = input.outputTokens;
      msg.totalTokens = input.totalTokens;
      msg.endedAt = input.endedAt ?? Date.now();
      msg.errorMessage = input.errorMessage;
      return { ...msg };
    },

    async markMemberMessageCreditConsumed(messageId: string): Promise<void> {
      const msg = memberMessages.get(messageId);
      if (!msg) return;
      msg.creditConsumed = true;
    },

    async listMemberMessages(memberId: string, limit?: number): Promise<TeamMemberMessage[]> {
      const ids = memberMessagesByMember.get(memberId);
      if (!ids) return [];
      const list = [...ids]
        .map((id) => memberMessages.get(id)!)
        .filter(Boolean)
        .sort((a, b) => b.startedAt - a.startedAt);
      return (limit ? list.slice(0, limit) : list).map((m) => ({ ...m }));
    },
  };
}
