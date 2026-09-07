/**
 * Team Coordinator — runtime coordination for Agent Teams.
 *
 * Manages team lifecycle, task dependency resolution, message routing,
 * and member status tracking. This is the core service that team tools
 * and the team execution service interact with.
 *
 * Does NOT manage agent streams — that's the responsibility of
 * TeamExecutionService (which calls agentLoop).
 */

import {
  TEAM_MESSAGE_BROADCAST,
  TEAM_ROLE_COORDINATOR,
  type CompleteTeamTaskInput,
  type CreateTeamTaskInput,
  type SendTeamMessageInput,
  type SpawnMemberInput,
  type Team,
  type TeamMember,
  type TeamMemberActivationMode,
  type TeamMemberMessage,
  type TeamMemberMessageFinishReason,
  type TeamMessage,
  type TeamRole,
  type TeamStatusView,
  type TeamTask,
  type TeamTaskDelivery,
  type TeamTaskFailureCause,
} from "@aibuddy/common";
import { AppError } from "@aibuddy/errors";
import { getLogger } from "@aibuddy/logger";

import type { TeamRepository } from "../../repositories/team-repository";
import type { TeamChangeType, TeamEventBus } from "./team-event-bus";

const log = getLogger("team-coordinator");

/**
 * Runtime coordination surface for Agent Teams — the stable contract team tools
 * and the team execution service consume. Authored first; `createTeamCoordinator`
 * must satisfy it (the `: TeamCoordinator` return annotation enforces conformance).
 */
export interface TeamCoordinator {
  // ── Team lifecycle ──
  createTeam(taskId: string, name: string, coordinatorAgentId?: string): Promise<Team>;
  spawnMember(teamId: string, input: SpawnMemberInput, modelId: string, role?: TeamRole): Promise<TeamMember>;
  dissolveTeam(teamId: string): Promise<void>;

  // ── Task coordination ──
  createTask(teamId: string, input: CreateTeamTaskInput): Promise<TeamTask>;
  claimTask(teamId: string, taskId: string, memberId: string): Promise<TeamTask>;
  completeTask(taskId: string, input: CompleteTeamTaskInput): Promise<TeamTask>;
  reviseTask(taskId: string, instruction: string): Promise<TeamTask>;
  listTaskDeliveries(taskId: string): Promise<TeamTaskDelivery[]>;
  getClaimableTasks(teamId: string): Promise<TeamTask[]>;
  getInProgressTaskForMember(teamId: string, memberId: string): Promise<TeamTask | null>;
  /**
   * Cancel a member + their open tasks + cascade downstream. Coordinator-initiated
   * (via replan). Distinct from reconcileMemberExit (stream-exit / failure).
   */
  cancelMemberCascade(teamId: string, memberId: string, reason: string): Promise<{ cancelledTaskIds: string[] }>;

  // ── Messages (inter-member async communication) ──
  /**
   * Persist a message to the recipient's inbox. `opts.emit` (default true)
   * controls whether the `message_sent` event fires now; pass `emit: false` to
   * write without waking and call `notifyMessageSent` later.
   */
  sendMessage(
    teamId: string,
    from: string,
    input: SendTeamMessageInput,
    opts?: { emit?: boolean },
  ): Promise<TeamMessage>;
  /** Emit the `message_sent` event for an already-written message (see `sendMessage({ emit: false })`). */
  notifyMessageSent(teamId: string, from: string, to: string): void;
  consumeMessages(teamId: string, memberId: string): Promise<TeamMessage[]>;
  /** Count unread messages without consuming them; used by post-run wake reconciliation. */
  countPendingMessages(teamId: string, memberId: string): Promise<number>;

  // ── Status queries ──
  getTeamStatus(teamId: string): Promise<TeamStatusView>;
  getMember(memberId: string): Promise<TeamMember | null>;
  getMemberByName(teamId: string, name: string): Promise<TeamMember | null>;
  listMembers(teamId: string): Promise<TeamMember[]>;
  getTask(taskId: string): Promise<TeamTask | null>;
  listTasks(teamId: string): Promise<TeamTask[]>;
  listOpenTasksByAssignee(teamId: string, memberId: string): Promise<TeamTask[]>;
  updateMemberStatus(teamId: string, memberId: string, status: TeamMember["status"]): Promise<void>;

  // ── Stream liveness ──
  claimMemberStream(memberId: string, runId: string): Promise<boolean>;
  heartbeatMember(memberId: string, runId: string): Promise<boolean>;
  releaseMemberStream(memberId: string, runId: string): Promise<void>;
  reapMemberStream(memberId: string, runId: string, staleBefore: Date): Promise<boolean>;
  listStaleStreams(staleBefore: Date): Promise<Array<{ teamId: string; memberId: string; runId: string }>>;
  forceReleaseAllStreams(): Promise<Array<{ memberId: string; runId: string }>>;
  reconcileMemberExit(
    teamId: string,
    memberId: string,
    cause: TeamTaskFailureCause,
    lastAssistantSnippet?: string,
  ): Promise<{ failedTaskIds: string[] }>;
  getTeamByTaskId(taskId: string): Promise<Team | null>;
  getTeam(teamId: string): Promise<Team | null>;

  // ── Member Messages (execution records) ──
  startMemberMessage(input: Parameters<TeamRepository["startMemberMessage"]>[0]): Promise<TeamMemberMessage>;
  finalizeMemberMessage(input: Parameters<TeamRepository["finalizeMemberMessage"]>[0]): Promise<TeamMemberMessage>;
  interruptMemberRun(memberId: string, runId: string, reason: string): Promise<boolean>;
  markMemberMessageCreditConsumed(messageId: string): Promise<void>;
  listMemberMessages(memberId: string, limit?: number): Promise<TeamMemberMessage[]>;
  /**
   * Cumulative token + step usage across all of a member's runs. Used for
   * the live `member_status_changed` WS payload and any per-member rollup.
   */
  getMemberUsage(memberId: string): Promise<{ totalTokens: number; stepCount: number }>;
  getTeamSnapshot(teamId: string): Promise<{
    team: Team;
    members: TeamMember[];
    tasks: TeamTask[];
    taskDeliveries: TeamTaskDelivery[];
    pendingMessages: number;
    memberMessages: Array<{
      memberId: string;
      runId?: string;
      activationMode?: TeamMemberActivationMode;
      taskId?: string;
      runStatus: TeamMemberMessage["runStatus"];
      parts: unknown[];
      startedAt: number;
      endedAt: number | undefined;
      finishReason: TeamMemberMessageFinishReason;
    }>;
    memberUsage: Array<{ memberId: string; totalTokens: number; stepCount: number }>;
  }>;
}

export function createTeamCoordinator(repo: TeamRepository, bus: TeamEventBus): TeamCoordinator {
  // ── Event publishing ──

  function emitChange(
    teamId: string,
    type: TeamChangeType,
    extras?: { messageFrom?: string; messageTo?: string; taskId?: string; memberId?: string },
  ): void {
    void bus.emit({ teamId, type, at: Date.now(), ...extras });
  }

  // ── Closure-level helpers ──

  async function loadStatus(teamId: string): Promise<TeamStatusView> {
    const team = await repo.getTeam(teamId);
    if (!team) throw AppError.notFound("Team not found");
    const [members, tasks, pendingMessages] = await Promise.all([
      repo.listMembers(teamId),
      repo.listTasks(teamId),
      repo.countAllPendingMessages(teamId),
    ]);
    return { team, members, tasks, pendingMessages };
  }

  /**
   * Recalculate statuses of tasks whose dependencies may have changed.
   *  - pending / blocked → claimable, when every dep is "completed"
   *  - pending / blocked → blocked, when any dep is missing
   *  - claimable → blocked, when any dep is no longer completed (rare; replan path)
   *
   * Terminal states (in_progress, completed, failed, cancelled) are skipped.
   * Failed/cancelled deps keep downstream `blocked` forever — Coordinator must replan.
   */
  async function refreshTaskStatuses(teamId: string): Promise<void> {
    const tasks = await repo.listTasks(teamId);
    const completedIds = new Set(tasks.filter((t) => t.status === "completed").map((t) => t.id));

    for (const task of tasks) {
      if (
        task.status === "completed" ||
        task.status === "in_progress" ||
        task.status === "failed" ||
        task.status === "cancelled"
      ) {
        continue;
      }

      const allDepsComplete = task.dependencies.every((depId) => completedIds.has(depId));

      if (allDepsComplete && (task.status === "blocked" || task.status === "pending" || task.status === "stale")) {
        await repo.transitionTaskStatus(task.id, [task.status], "claimable");
      } else if (!allDepsComplete && task.status === "claimable") {
        await repo.transitionTaskStatus(task.id, [task.status], "blocked");
      } else if (!allDepsComplete && task.status === "pending") {
        await repo.transitionTaskStatus(task.id, [task.status], "blocked");
      }
    }
  }

  async function snapshotDependencyRevisions(task: TeamTask): Promise<TeamTask> {
    if (task.dependencies.length === 0) return repo.updateTaskDependencyRevisions(task.id, {});
    const tasks = await repo.listTasks(task.teamId);
    const byId = new Map(tasks.map((candidate) => [candidate.id, candidate]));
    const revisions: Record<string, number> = {};
    for (const dependencyId of task.dependencies) {
      const dependency = byId.get(dependencyId);
      if (!dependency || dependency.status !== "completed") {
        throw AppError.conflict(`Task "${task.title}" has an incomplete dependency and cannot start`);
      }
      revisions[dependencyId] = dependency.revision;
    }
    return repo.updateTaskDependencyRevisions(task.id, revisions);
  }

  function assertTeamActive(team: Team): void {
    if (team.status !== "active") {
      throw AppError.conflict(`Team "${team.name}" is ${team.status}, not active`);
    }
  }

  /**
   * Reconcile a member's exit at the stream-termination boundary.
   *
   * Closes any tasks the member was holding (claimable / in_progress) as `failed`
   * with the given cause, then sets the member's own status. Single enforcement
   * point of the invariant: member.status === "done" ⇒ no open tasks.
   */
  async function reconcileMemberExitInternal(
    teamId: string,
    memberId: string,
    cause: TeamTaskFailureCause,
    lastAssistantSnippet?: string,
  ): Promise<{ failedTaskIds: string[] }> {
    const current = await repo.getMember(memberId);
    if (!current) return { failedTaskIds: [] };
    if (current.status === "done" || current.status === "failed" || current.status === "cancelled") {
      return { failedTaskIds: [] };
    }

    const openTasks = await repo.listOpenTasksByAssignee(teamId, memberId);
    const failedTaskIds: string[] = [];

    if (openTasks.length > 0) {
      const reason = buildFailureReason(cause, lastAssistantSnippet);
      for (const t of openTasks) {
        await repo.failTask(t.id, cause, reason);
        failedTaskIds.push(t.id);
        // Emit per-task so broadcastStateUpdate can fetch+forward each row;
        // its "task_failed" branch hard-requires event.taskId and silently
        // drops events without it.
        emitChange(teamId, "task_failed", { taskId: t.id, memberId });
      }
      await refreshTaskStatuses(teamId);
    }

    // Terminal member status by cause. The old catch-all ("no open task → done")
    // marked never-run members "done" on teardown — a dissolved team showed its
    // blocked members as phantom-complete (their tasks stay blocked, openTasks is
    // empty because blocked ∉ claimable/in_progress, so they fell into "done").
    // A member is only "done" if it actually delivered (has a completed task) or
    // exited naturally with nothing left; a team torn down before it finished is
    // "cancelled", not "done".
    let memberStatus: TeamMember["status"];
    if (cause === "errored" || openTasks.length > 0) {
      memberStatus = "failed";
    } else if (cause === "dissolved" || cause === "aborted") {
      // Teardown / pre-empt with no open task. A member is "done" ONLY if it actually
      // delivered (has a completed task); otherwise it was torn down before finishing →
      // "cancelled", never a phantom "done". Covers BOTH the dissolve loop's "dissolved"
      // AND stopAllMembers'/pre-empt's "aborted" — the latter fires FIRST on a user Stop
      // (stopAllMembers → member catch → reconcile("aborted")) and would otherwise hit the
      // old "no open task → done" catch-all. A member that was mid-task took the "failed"
      // branch above (openTasks non-empty); a re-run overwrites any transient "cancelled".
      const myTasks = (await repo.listTasks(teamId)).filter((t) => t.assignedTo === memberId);
      memberStatus = myTasks.some((t) => t.status === "completed") ? "done" : "cancelled";
    } else {
      memberStatus = "done";
    }
    await repo.updateMemberStatus(memberId, memberStatus);
    emitChange(teamId, "member_status_changed", { memberId });

    if (failedTaskIds.length > 0) {
      log.info("team.member.reconciled", { teamId, memberId, cause, failedTaskIds, memberStatus });
    }

    return { failedTaskIds };
  }

  function buildFailureReason(cause: TeamTaskFailureCause, snippet?: string): string {
    const base: Record<TeamTaskFailureCause, string> = {
      natural: "Member ended its turn without calling complete. Task left unresolved.",
      maxSteps: "Member hit its step budget before calling complete. Task left unresolved.",
      aborted: "Member stream was aborted (team dissolved or stop requested).",
      errored: "Member stream threw an error before completing the task.",
      dissolved: "Team was dissolved while the task was still in progress.",
    };
    const trimmed = snippet?.trim().slice(0, 280);
    return trimmed ? `${base[cause]} Last message: ${trimmed}` : base[cause];
  }

  /**
   * Cancel a member: mark member.status = "cancelled", mark all open tasks
   * assigned to it as "cancelled", then recursively cascade cancellation to
   * every downstream task (not yet complete) that depends on a cancelled task.
   *
   * Used by replan and by team dissolve's cleanup. Distinct from failed exits —
   * cancellation is a Coordinator decision, not a runtime failure.
   */
  async function cancelMemberCascadeInternal(
    teamId: string,
    memberId: string,
    reason: string,
  ): Promise<{ cancelledTaskIds: string[] }> {
    const member = await repo.getMember(memberId);
    if (!member) return { cancelledTaskIds: [] };
    if (member.status === "done" || member.status === "failed" || member.status === "cancelled") {
      return { cancelledTaskIds: [] };
    }

    const allTasks = await repo.listTasks(teamId);
    const cancelledIds = new Set<string>();

    // 1. Cancel this member's open tasks
    for (const t of allTasks) {
      if (
        t.assignedTo === memberId &&
        (t.status === "claimable" ||
          t.status === "in_progress" ||
          t.status === "blocked" ||
          t.status === "stale" ||
          t.status === "pending")
      ) {
        await repo.cancelTask(t.id, reason);
        cancelledIds.add(t.id);
        emitChange(teamId, "task_cancelled", { taskId: t.id, memberId });
      }
    }

    // 2. Walk downstream — repeatedly mark tasks whose deps include any
    //    cancelled task as cancelled too, until no new cancellations.
    let changed = true;
    while (changed) {
      changed = false;
      const fresh = await repo.listTasks(teamId);
      for (const t of fresh) {
        if (
          t.status === "completed" ||
          t.status === "in_progress" ||
          t.status === "failed" ||
          t.status === "cancelled"
        ) {
          continue;
        }
        if (t.dependencies.some((depId) => cancelledIds.has(depId))) {
          await repo.cancelTask(t.id, `Upstream cancelled: ${reason}`);
          cancelledIds.add(t.id);
          // Downstream tasks may belong to OTHER members — emit per-task so
          // broadcastStateUpdate can route the right memberId from the task row.
          emitChange(teamId, "task_cancelled", { taskId: t.id, memberId: t.assignedTo ?? undefined });
          changed = true;
        }
      }
    }

    // 3. Set member status
    await repo.updateMemberStatus(memberId, "cancelled");
    emitChange(teamId, "member_status_changed", { memberId });

    // 4. Refresh any remaining tasks whose deps may have changed
    await refreshTaskStatuses(teamId);

    log.info("team.member.cancelled", { teamId, memberId, name: member.name, cancelledTaskIds: [...cancelledIds] });
    return { cancelledTaskIds: [...cancelledIds] };
  }

  // ── Public API ──

  return {
    // ════════════════════════════════════════════════════════════
    // Team lifecycle
    // ════════════════════════════════════════════════════════════

    async createTeam(taskId: string, name: string, coordinatorAgentId?: string): Promise<Team> {
      const existing = await repo.getTeamByTaskId(taskId);
      if (existing && existing.status === "active") {
        throw AppError.conflict(`Task "${taskId}" already has an active team`);
      }

      const team = await repo.createTeam(taskId, name, coordinatorAgentId);
      log.info("team.created", { teamId: team.id, taskId, name, coordinatorAgentId });
      return team;
    },

    async spawnMember(
      teamId: string,
      input: SpawnMemberInput,
      modelId: string,
      role: TeamRole = "member",
    ): Promise<TeamMember> {
      const team = await repo.getTeam(teamId);
      if (!team) throw AppError.notFound("Team not found");
      assertTeamActive(team);

      // Names are unique across the team's entire history (including cancelled / failed).
      // Prevents the ambiguity of "is this the Auditor before or after replan?"
      const everUsed = await repo.memberNameEverUsed(teamId, input.name);
      if (everUsed) {
        throw AppError.conflict(
          `Member name "${input.name}" has already been used in this team. Pick a different name.`,
        );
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

      const members = await repo.listMembers(teamId);
      for (const member of members) {
        if (member.role === TEAM_ROLE_COORDINATOR) continue;
        if (member.status === "done" || member.status === "failed" || member.status === "cancelled") continue;
        await reconcileMemberExitInternal(teamId, member.id, "dissolved");
      }

      await repo.updateTeamStatus(teamId, "completed", Date.now());
      emitChange(teamId, "team_dissolved");
      log.info("team.dissolved", { teamId });
    },

    // ════════════════════════════════════════════════════════════
    // Task coordination
    // ════════════════════════════════════════════════════════════

    async createTask(teamId: string, input: CreateTeamTaskInput): Promise<TeamTask> {
      const team = await repo.getTeam(teamId);
      if (!team) throw AppError.notFound("Team not found");
      assertTeamActive(team);

      // A member is the persistent agent identity for exactly one logical task.
      // Revisions/resumes reopen that task; unrelated work must create a new
      // member from the same subagent definition instead of mixing contexts.
      if (input.assignedTo) {
        const assignedTask = (await repo.listTasks(teamId)).find(
          (candidate) => candidate.assignedTo === input.assignedTo,
        );
        if (assignedTask) {
          throw AppError.conflict(
            `Member already owns task "${assignedTask.title}". Create a new member for a different task.`,
          );
        }
      }

      const task = await repo.createTask(teamId, input);

      // Resolve initial status (claimable / blocked / pending) based on deps + assignment.
      await refreshTaskStatuses(teamId);
      const updated = await repo.getTask(task.id);

      // Pre-assigned + no deps → repo created as "pending", refreshTaskStatuses
      // promoted to "claimable". For pre-assigned tasks, transition further to
      // in_progress so the member starts executing immediately (skip the redundant
      // claim step that would just re-do what we already know: this member owns it).
      if (updated && updated.status === "claimable" && input.assignedTo) {
        const claimed = await repo.transitionTaskStatus(task.id, ["claimable"], "in_progress", input.assignedTo);
        emitChange(teamId, "task_created", { taskId: task.id });
        log.info("team.task.created", {
          teamId,
          taskId: task.id,
          title: input.title,
          deps: input.dependencies,
          status: claimed.status,
        });
        return claimed;
      }

      emitChange(teamId, "task_created", { taskId: task.id });
      log.info("team.task.created", {
        teamId,
        taskId: task.id,
        title: input.title,
        deps: input.dependencies,
        status: updated?.status,
      });
      return updated ?? task;
    },

    async claimTask(teamId: string, taskId: string, memberId: string): Promise<TeamTask> {
      const task = await repo.getTask(taskId);
      if (!task) throw AppError.notFound("Team task not found");
      if (task.teamId !== teamId) throw AppError.forbidden("Task does not belong to this team");
      if (task.status !== "claimable") {
        throw AppError.conflict(`Task "${task.title}" is ${task.status}, not claimable`);
      }

      const updated = await repo.transitionTaskStatus(taskId, ["claimable"], "in_progress", memberId);
      const withDependencyVersions = await snapshotDependencyRevisions(updated);
      emitChange(teamId, "task_claimed", { taskId, memberId });
      log.info("team.task.claimed", { teamId, taskId, memberId });
      return withDependencyVersions;
    },

    async completeTask(taskId: string, input: CompleteTeamTaskInput): Promise<TeamTask> {
      const task = await repo.getTask(taskId);
      if (!task) throw AppError.notFound("Team task not found");
      if (task.status !== "in_progress") {
        throw AppError.conflict(`Task "${task.title}" is ${task.status}, not in_progress`);
      }

      // artifactPaths arrives ALREADY translated to parent-workspace absolute paths
      // (the complete tool's team branch does the translation before calling here).
      const updated = await repo.completeTask(taskId, { summary: input.summary, artifactPaths: input.artifactPaths });

      // Refresh: tasks blocked by this one may now become claimable
      await refreshTaskStatuses(task.teamId);

      emitChange(task.teamId, "task_completed", { taskId, memberId: task.assignedTo });
      log.info("team.task.completed", { teamId: task.teamId, taskId, summary: input.summary });
      return updated;
    },

    async reviseTask(taskId: string, instruction: string): Promise<TeamTask> {
      const task = await repo.getTask(taskId);
      if (!task) throw AppError.notFound("Team task not found");
      if (task.status !== "completed") {
        throw AppError.conflict(`Task "${task.title}" is ${task.status}, not completed`);
      }
      const tasks = await repo.listTasks(task.teamId);
      const downstream: TeamTask[] = [];
      const frontier = [task.id];
      const seen = new Set(frontier);
      while (frontier.length > 0) {
        const upstreamId = frontier.shift()!;
        for (const candidate of tasks) {
          if (seen.has(candidate.id) || !candidate.dependencies.includes(upstreamId)) continue;
          seen.add(candidate.id);
          frontier.push(candidate.id);
          downstream.push(candidate);
        }
      }
      const nonDelivered = downstream.filter(
        (candidate) => candidate.status !== "completed" && candidate.status !== "cancelled",
      );
      if (nonDelivered.length > 0) {
        throw AppError.conflict(
          `Cannot revise "${task.title}" while downstream work is active: ${nonDelivered
            .map((candidate) => candidate.title)
            .join(", ")}`,
        );
      }
      const updated = await repo.reviseTask(taskId, instruction);
      for (const dependent of downstream) {
        if (dependent.status === "cancelled") continue;
        const dependentInstruction =
          `Upstream task "${task.title}" advanced to revision ${updated.revision}. ` +
          `Re-evaluate your previous delivery against the new upstream result and update every affected conclusion.`;
        const stale = await repo.reviseTask(dependent.id, dependentInstruction, "stale");
        emitChange(task.teamId, "task_revised", { taskId: stale.id, memberId: stale.assignedTo });
      }
      await refreshTaskStatuses(task.teamId);
      emitChange(task.teamId, "task_revised", { taskId, memberId: task.assignedTo });
      log.info("team.task.revised", { teamId: task.teamId, taskId, revision: updated.revision });
      return updated;
    },

    async listTaskDeliveries(taskId: string): Promise<TeamTaskDelivery[]> {
      return repo.listTaskDeliveries(taskId);
    },

    async getClaimableTasks(teamId: string): Promise<TeamTask[]> {
      const tasks = await repo.listTasks(teamId);
      return tasks.filter((t) => t.status === "claimable");
    },

    async getInProgressTaskForMember(teamId: string, memberId: string): Promise<TeamTask | null> {
      return repo.getInProgressTaskByMember(teamId, memberId);
    },

    /**
     * Cancel a member + their open tasks + cascade downstream. Coordinator-initiated
     * (via replan). Distinct from reconcileMemberExit (stream-exit / failure).
     */
    async cancelMemberCascade(teamId: string, memberId: string, reason: string) {
      return cancelMemberCascadeInternal(teamId, memberId, reason);
    },

    // ════════════════════════════════════════════════════════════
    // Messages (inter-member async communication)
    // ════════════════════════════════════════════════════════════

    /**
     * Persist a message to the recipient's inbox. `opts.emit` (default true)
     * controls whether the `message_sent` event — which drives the recipient
     * WAKE + the UI counter — fires now. Pass `emit: false` to write without
     * waking, then call `notifyMessageSent` later (used to defer a Coordinator's
     * wake to its turn commit, so a member it @-mentions starts only after the
     * Coordinator has finished its turn). The returned message's `to` is the
     * resolved recipient id (for a direct send).
     */
    async sendMessage(
      teamId: string,
      from: string,
      input: SendTeamMessageInput,
      opts?: { emit?: boolean },
    ): Promise<TeamMessage> {
      const emit = opts?.emit !== false;
      const team = await repo.getTeam(teamId);
      if (!team) throw AppError.notFound("Team not found");
      assertTeamActive(team);

      const members = await repo.listMembers(teamId);

      if (input.to === TEAM_MESSAGE_BROADCAST) {
        const recipients = members.filter((m) => m.id !== from);
        const delivered = await Promise.all(
          recipients.map((r) => repo.sendMessage(teamId, from, { to: r.id, content: input.content })),
        );
        if (emit) emitChange(teamId, "message_sent", { messageFrom: from, messageTo: TEAM_MESSAGE_BROADCAST });
        log.info("team.message.broadcast", { teamId, from, recipientCount: recipients.length });
        return delivered[delivered.length - 1]!;
      }

      // Resolve `to` — accept memberId OR member name (case-insensitive).
      const toRaw = input.to.trim();
      const lower = toRaw.toLowerCase();
      let recipient = members.find((m) => m.id === toRaw);
      if (!recipient) {
        recipient = members.find((m) => m.name.toLowerCase() === lower);
      }
      // "lead" is an accepted alias for the coordinator member. The lead-agent redesign
      // refers to it as the "lead" in prompts, while its member name is "Coordinator";
      // accept both so a worker following either wording reaches it.
      if (!recipient && lower === "lead") {
        recipient = members.find((m) => m.role === TEAM_ROLE_COORDINATOR);
      }
      if (!recipient) {
        const known = members.map((m) => m.name).join(", ");
        throw AppError.validation(
          `Unknown recipient "${toRaw}". Use a member name, "Coordinator" (or "Lead"), or "broadcast". Known members: ${known}`,
        );
      }

      const message = await repo.sendMessage(teamId, from, { to: recipient.id, content: input.content });
      if (emit) emitChange(teamId, "message_sent", { messageFrom: from, messageTo: recipient.id });
      log.info("team.message.sent", { teamId, from, to: recipient.id, toName: recipient.name });
      return message;
    },

    /**
     * Emit the `message_sent` event for an already-written message (see
     * `sendMessage({ emit: false })`). Fires the recipient wake + UI counter.
     * `to` is a recipient member id or `TEAM_MESSAGE_BROADCAST`.
     */
    notifyMessageSent(teamId: string, from: string, to: string): void {
      emitChange(teamId, "message_sent", { messageFrom: from, messageTo: to });
    },

    async consumeMessages(teamId: string, memberId: string): Promise<TeamMessage[]> {
      return repo.consumeMessages(teamId, memberId);
    },

    // ════════════════════════════════════════════════════════════
    // Status queries
    // ════════════════════════════════════════════════════════════

    async getTeamStatus(teamId: string): Promise<TeamStatusView> {
      return loadStatus(teamId);
    },

    async getMember(memberId: string): Promise<TeamMember | null> {
      return repo.getMember(memberId);
    },

    async getMemberByName(teamId: string, name: string): Promise<TeamMember | null> {
      return repo.getMemberByName(teamId, name);
    },

    async listMembers(teamId: string): Promise<TeamMember[]> {
      return repo.listMembers(teamId);
    },

    async getTask(taskId: string): Promise<TeamTask | null> {
      return repo.getTask(taskId);
    },

    async listTasks(teamId: string): Promise<TeamTask[]> {
      return repo.listTasks(teamId);
    },

    async listOpenTasksByAssignee(teamId: string, memberId: string): Promise<TeamTask[]> {
      return repo.listOpenTasksByAssignee(teamId, memberId);
    },

    async countPendingMessages(teamId: string, memberId: string): Promise<number> {
      return repo.countPendingMessages(teamId, memberId);
    },

    async updateMemberStatus(teamId: string, memberId: string, status: TeamMember["status"]): Promise<void> {
      await repo.updateMemberStatus(memberId, status);
      emitChange(teamId, "member_status_changed", { memberId });
    },

    // ── Stream liveness ──
    //
    // Thin pass-through to the repository. Coordinator owns the surface so
    // runMemberStream / reaper / recover don't need a direct repo reference
    // (the team-execution package only ever sees coordinator). No event
    // emission — these are runtime liveness signals, not state changes the
    // team needs to react to.

    async claimMemberStream(memberId: string, runId: string): Promise<boolean> {
      return repo.claimMemberStream(memberId, runId);
    },

    async heartbeatMember(memberId: string, runId: string): Promise<boolean> {
      return repo.heartbeatMember(memberId, runId);
    },

    async releaseMemberStream(memberId: string, runId: string): Promise<void> {
      await repo.releaseMemberStream(memberId, runId);
    },

    async reapMemberStream(memberId: string, runId: string, staleBefore: Date): Promise<boolean> {
      return repo.reapMemberStream(memberId, runId, staleBefore);
    },

    async listStaleStreams(staleBefore: Date): Promise<Array<{ teamId: string; memberId: string; runId: string }>> {
      return repo.listStaleStreams(staleBefore);
    },

    async forceReleaseAllStreams(): Promise<Array<{ memberId: string; runId: string }>> {
      return repo.forceReleaseAllStreams();
    },

    async reconcileMemberExit(
      teamId: string,
      memberId: string,
      cause: TeamTaskFailureCause,
      lastAssistantSnippet?: string,
    ): Promise<{ failedTaskIds: string[] }> {
      return reconcileMemberExitInternal(teamId, memberId, cause, lastAssistantSnippet);
    },

    async getTeamByTaskId(taskId: string): Promise<Team | null> {
      return repo.getTeamByTaskId(taskId);
    },

    async getTeam(teamId: string): Promise<Team | null> {
      return repo.getTeam(teamId);
    },

    // ════════════════════════════════════════════════════════════
    // Member Messages (execution records)
    // ════════════════════════════════════════════════════════════

    async startMemberMessage(input: Parameters<TeamRepository["startMemberMessage"]>[0]) {
      return repo.startMemberMessage(input);
    },

    async finalizeMemberMessage(input: Parameters<TeamRepository["finalizeMemberMessage"]>[0]) {
      return repo.finalizeMemberMessage(input);
    },

    async interruptMemberRun(memberId: string, runId: string, reason: string): Promise<boolean> {
      return repo.interruptMemberRun(memberId, runId, reason);
    },

    async markMemberMessageCreditConsumed(messageId: string): Promise<void> {
      return repo.markMemberMessageCreditConsumed(messageId);
    },

    async listMemberMessages(memberId: string, limit?: number) {
      return repo.listMemberMessages(memberId, limit);
    },

    /** Cumulative token + step usage across all of a member's runs. Used for
     *  the live `member_status_changed` WS payload and any per-member rollup. */
    async getMemberUsage(memberId: string): Promise<{ totalTokens: number; stepCount: number }> {
      const msgs = await repo.listMemberMessages(memberId, 1000);
      let totalTokens = 0;
      let stepCount = 0;
      for (const msg of msgs) {
        totalTokens += msg.totalTokens;
        stepCount += msg.stepCount;
      }
      return { totalTokens, stepCount };
    },

    async getTeamSnapshot(teamId: string) {
      const view = await loadStatus(teamId);
      const PARTS_PER_MEMBER = 10;
      // One fetch per member (most-recent first): the capped tail feeds the
      // parts feed; the FULL set feeds the exact token / step rollup.
      const perMember = await Promise.all(
        view.members.map(async (m) => {
          const all = await repo.listMemberMessages(m.id, 1000);
          let totalTokens = 0;
          let stepCount = 0;
          for (const msg of all) {
            totalTokens += msg.totalTokens;
            stepCount += msg.stepCount;
          }
          const messages = all
            .slice(0, PARTS_PER_MEMBER)
            .reverse()
            .map((msg) => ({
              memberId: m.id,
              runId: msg.runId,
              activationMode: msg.activationMode,
              taskId: msg.taskId,
              runStatus: msg.runStatus,
              parts: msg.parts ?? [],
              startedAt: msg.startedAt,
              endedAt: msg.endedAt,
              finishReason: msg.finishReason,
            }));
          return { messages, usage: { memberId: m.id, totalTokens, stepCount } };
        }),
      );
      const taskDeliveries = (await Promise.all(view.tasks.map((task) => repo.listTaskDeliveries(task.id)))).flat();
      return {
        team: view.team,
        members: view.members,
        tasks: view.tasks,
        taskDeliveries,
        pendingMessages: view.pendingMessages,
        memberMessages: perMember.flatMap((p) => p.messages),
        memberUsage: perMember.map((p) => p.usage),
      };
    },
  };
}
