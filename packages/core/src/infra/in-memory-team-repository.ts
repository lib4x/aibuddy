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
  TeamMemberMessage,
  TeamMemberStatus,
  TeamMessage,
  TeamStatus,
  TeamTask,
  TeamTaskDelivery,
  TeamTaskFailureCause,
  TeamTaskResult,
  TeamTaskStatus,
} from "@aibuddy/common";

import type {
  FinalizeMemberMessageInput,
  StartMemberMessageInput,
  TeamRepository,
} from "../repositories/team-repository";

export function createInMemoryTeamRepository(): TeamRepository {
  const teams = new Map<string, Team>();
  const members = new Map<string, TeamMember>();
  const tasks = new Map<string, TeamTask>();
  const taskDeliveries = new Map<string, TeamTaskDelivery[]>();
  const messages = new Map<string, TeamMessage>();
  const memberMessages = new Map<string, TeamMemberMessage>();

  // Secondary indexes
  const teamsByTaskId = new Map<string, string>(); // parent taskId → teamId
  const membersByTeam = new Map<string, Set<string>>(); // teamId → Set<memberId>
  const tasksByTeam = new Map<string, Set<string>>(); // teamId → Set<taskId>
  const messagesByTeam = new Map<string, Set<string>>(); // teamId → Set<messageId>
  const memberMessagesByMember = new Map<string, Set<string>>(); // memberId → Set<memberMessageId>
  // Sidecar for stream-liveness columns (not part of TeamMember API type).
  const streamClaims = new Map<string, { runId: string; heartbeatAt: number }>();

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

    async createTeam(taskId: string, name: string, coordinatorAgentId?: string): Promise<Team> {
      const team: Team = {
        id: randomUUID(),
        taskId,
        coordinatorAgentId,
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
      role: "coordinator" | "member",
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

    async memberNameEverUsed(teamId: string, name: string): Promise<boolean> {
      const ids = membersByTeam.get(teamId);
      if (!ids) return false;
      for (const id of ids) {
        const m = members.get(id);
        if (m && m.name === name) return true;
      }
      return false;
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

    // ── Stream liveness ──
    //
    // Parallel state to the PG impl — not surfaced on the TeamMember type
    // (it's a server-side runtime detail), kept in a sidecar Map keyed by
    // memberId. Desktop / test environments where this repo is used are
    // single-process and don't actually run a reaper, but the methods need
    // to exist so the TeamRepository interface is satisfied uniformly.

    async claimMemberStream(memberId: string, runId: string): Promise<boolean> {
      if (!members.has(memberId)) return false;
      if (streamClaims.has(memberId)) return false;
      streamClaims.set(memberId, { runId, heartbeatAt: Date.now() });
      return true;
    },

    async heartbeatMember(memberId: string, runId: string): Promise<boolean> {
      const claim = streamClaims.get(memberId);
      if (!claim || claim.runId !== runId) return false;
      claim.heartbeatAt = Date.now();
      return true;
    },

    async releaseMemberStream(memberId: string, runId: string): Promise<void> {
      const claim = streamClaims.get(memberId);
      if (!claim || claim.runId !== runId) return;
      streamClaims.delete(memberId);
    },

    async reapMemberStream(memberId: string, runId: string, staleBefore: Date): Promise<boolean> {
      const claim = streamClaims.get(memberId);
      if (!claim || claim.runId !== runId || claim.heartbeatAt >= staleBefore.getTime()) return false;
      streamClaims.delete(memberId);
      return true;
    },

    async listStaleStreams(staleBefore: Date): Promise<Array<{ teamId: string; memberId: string; runId: string }>> {
      const cutoff = staleBefore.getTime();
      const out: Array<{ teamId: string; memberId: string; runId: string }> = [];
      for (const [memberId, claim] of streamClaims) {
        if (claim.heartbeatAt >= cutoff) continue;
        const member = members.get(memberId);
        if (!member) continue;
        const t = teams.get(member.teamId);
        if (!t || t.status !== "active") continue;
        out.push({ teamId: member.teamId, memberId, runId: claim.runId });
      }
      return out;
    },

    async forceReleaseAllStreams(): Promise<Array<{ memberId: string; runId: string }>> {
      const claims = [...streamClaims].map(([memberId, claim]) => ({ memberId, runId: claim.runId }));
      streamClaims.clear();
      return claims;
    },

    // ── Team Tasks ──

    async createTask(teamId: string, input: CreateTeamTaskInput): Promise<TeamTask> {
      // Status is always provisional — coordinator calls refreshTaskStatuses
      // right after createTask to compute the real status from dependencies.
      const task: TeamTask = {
        id: randomUUID(),
        teamId,
        title: input.title,
        prompt: input.prompt,
        revision: 1,
        status: "pending",
        assignedTo: input.assignedTo,
        dependencies: input.dependencies ?? [],
        dependencyRevisions: {},
        createdAt: Date.now(),
      };
      tasks.set(task.id, task);
      getOrCreateSet(tasksByTeam, teamId).add(task.id);
      return task;
    },

    async getTask(taskId: string): Promise<TeamTask | null> {
      return tasks.get(taskId) ?? null;
    },

    async getInProgressTaskByMember(teamId: string, memberId: string): Promise<TeamTask | null> {
      const ids = tasksByTeam.get(teamId);
      if (!ids) return null;
      for (const id of ids) {
        const t = tasks.get(id);
        if (!t) continue;
        if (t.assignedTo === memberId && t.status === "in_progress") return { ...t };
      }
      return null;
    },

    async listTasks(teamId: string): Promise<TeamTask[]> {
      const ids = tasksByTeam.get(teamId);
      if (!ids) return [];
      return [...ids].map((id) => tasks.get(id)!).filter(Boolean);
    },

    async transitionTaskStatus(
      taskId: string,
      expectedStatuses: TeamTaskStatus[],
      status: TeamTaskStatus,
      assignedTo?: string,
    ): Promise<TeamTask> {
      const task = tasks.get(taskId);
      if (!task) throw new Error(`Team task "${taskId}" not found`);
      if (!expectedStatuses.includes(task.status)) {
        throw new Error(`Task "${taskId}" is no longer in expected state: ${expectedStatuses.join(", ")}`);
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
      if (task.status === "completed") return { ...task };
      if (task.status !== "in_progress") {
        throw new Error(`Team task "${taskId}" is ${task.status}, not in_progress`);
      }
      const delivery: TeamTaskDelivery = {
        id: randomUUID(),
        taskId,
        revision: task.revision,
        instruction: task.revisionInstruction,
        dependencyRevisions: { ...task.dependencyRevisions },
        result,
        completedAt: Date.now(),
      };
      const deliveries = taskDeliveries.get(taskId) ?? [];
      deliveries.push(delivery);
      taskDeliveries.set(taskId, deliveries);
      task.status = "completed";
      task.result = result;
      task.completedAt = Date.now();
      return { ...task };
    },

    async reviseTask(
      taskId: string,
      instruction: string,
      status: "in_progress" | "stale" = "in_progress",
    ): Promise<TeamTask> {
      const task = tasks.get(taskId);
      if (!task) throw new Error(`Team task "${taskId}" not found`);
      if (task.status !== "completed") throw new Error(`Team task "${taskId}" is not completed and cannot be revised`);
      task.status = status;
      task.revision += 1;
      task.revisionInstruction = instruction;
      task.completedAt = undefined;
      task.failureCause = undefined;
      task.failureReason = undefined;
      task.failedAt = undefined;
      return { ...task };
    },

    async updateTaskDependencyRevisions(taskId: string, revisions: Record<string, number>): Promise<TeamTask> {
      const task = tasks.get(taskId);
      if (!task) throw new Error(`Team task "${taskId}" not found`);
      task.dependencyRevisions = { ...revisions };
      return { ...task };
    },

    async listTaskDeliveries(taskId: string): Promise<TeamTaskDelivery[]> {
      return (taskDeliveries.get(taskId) ?? []).map((delivery) => ({ ...delivery }));
    },

    async failTask(taskId: string, cause: TeamTaskFailureCause, reason: string): Promise<TeamTask> {
      const task = tasks.get(taskId);
      if (!task) throw new Error(`Team task "${taskId}" not found`);
      if (task.status === "failed") return { ...task };
      if (task.status !== "claimable" && task.status !== "in_progress") {
        throw new Error(`Team task "${taskId}" cannot transition to failed`);
      }
      task.status = "failed";
      task.failureCause = cause;
      task.failureReason = reason;
      task.failedAt = Date.now();
      return { ...task };
    },

    async cancelTask(taskId: string, reason: string): Promise<TeamTask> {
      const task = tasks.get(taskId);
      if (!task) throw new Error(`Team task "${taskId}" not found`);
      if (task.status === "cancelled") return { ...task };
      if (!["pending", "blocked", "stale", "claimable", "in_progress"].includes(task.status)) {
        throw new Error(`Team task "${taskId}" cannot transition to cancelled`);
      }
      task.status = "cancelled";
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

    // ── Messages (inter-member async communication) ──

    async sendMessage(teamId: string, from: string, input: SendTeamMessageInput): Promise<TeamMessage> {
      const message: TeamMessage = {
        id: randomUUID(),
        teamId,
        from,
        to: input.to,
        content: input.content,
        createdAt: Date.now(),
      };
      messages.set(message.id, message);
      getOrCreateSet(messagesByTeam, teamId).add(message.id);
      return message;
    },

    async consumeMessages(teamId: string, memberId: string): Promise<TeamMessage[]> {
      const ids = messagesByTeam.get(teamId);
      if (!ids) return [];

      // Coordinator already splits broadcasts into per-recipient messages,
      // so we only match on message.to === memberId.
      const result: TeamMessage[] = [];
      for (const id of ids) {
        const message = messages.get(id);
        if (!message) continue;
        if (!message.readAt && message.to === memberId && message.from !== memberId) {
          message.readAt = Date.now();
          result.push({ ...message });
        }
      }
      return result;
    },

    async countPendingMessages(teamId: string, memberId: string): Promise<number> {
      const ids = messagesByTeam.get(teamId);
      if (!ids) return 0;
      let count = 0;
      for (const id of ids) {
        const message = messages.get(id);
        if (message && !message.readAt && message.to === memberId && message.from !== memberId) {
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
        const message = messages.get(id);
        if (message && !message.readAt) count++;
      }
      return count;
    },

    // ── Member Messages (execution records) ──

    async startMemberMessage(input: StartMemberMessageInput): Promise<TeamMemberMessage> {
      const msg: TeamMemberMessage = {
        id: randomUUID(),
        runId: input.runId,
        teamId: input.teamId,
        memberId: input.memberId,
        trigger: input.trigger,
        activationMode: input.activationMode,
        taskId: input.taskId,
        runStatus: "running",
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
      if (msg.endedAt !== undefined) return { ...msg };
      msg.finishReason = input.finishReason;
      msg.runStatus =
        input.finishReason === "cancelled"
          ? "interrupted"
          : input.finishReason === "error" || input.finishReason === "maxSteps"
            ? "failed"
            : "completed";
      msg.parts = input.parts;
      msg.stepCount = input.stepCount;
      msg.inputTokens = input.inputTokens;
      msg.outputTokens = input.outputTokens;
      msg.totalTokens = input.totalTokens;
      msg.endedAt = input.endedAt ?? Date.now();
      msg.errorMessage = input.errorMessage;
      return { ...msg };
    },

    async interruptMemberRun(memberId: string, runId: string, reason: string): Promise<boolean> {
      const ids = memberMessagesByMember.get(memberId);
      if (!ids) return false;
      for (const id of ids) {
        const msg = memberMessages.get(id);
        if (!msg || msg.runId !== runId || msg.runStatus !== "running") continue;
        msg.runStatus = "interrupted";
        msg.finishReason = "cancelled";
        msg.endedAt = Date.now();
        msg.errorMessage = reason;
        return true;
      }
      return false;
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
