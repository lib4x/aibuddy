/**
 * Team Coordinator — runtime coordination for Agent Teams.
 *
 * Manages team lifecycle, task dependency resolution, message routing,
 * and member status tracking. This is the core service that team tools
 * and the team execution service interact with.
 *
 * Does NOT manage agent streams — that's the responsibility of
 * TeamExecutionService (which calls createAgent / startAgentRound).
 */

import {
  TEAM_MAIL_BROADCAST,
  TEAM_ROLE_LEAD,
  type CompleteTeamTaskInput,
  type CreateTeamTaskInput,
  type SendTeamMailInput,
  type SpawnMemberInput,
  type Team,
  type TeamMail,
  type TeamMember,
  type TeamMemberRole,
  type TeamStatusView,
  type TeamTask,
  type TeamTaskFailureCause,
} from "@zapvol/common";

import { AppError } from "../../app-error";
import type { Logger } from "../../logger";
import type { TeamRepository } from "../../repositories/team-repository";
import type { TeamChangeType, TeamEventBus } from "./team-event-bus";

export function createTeamCoordinator(repo: TeamRepository, bus: TeamEventBus, log: Logger) {
  // ── Event publishing ──
  //
  // All state-changing methods below call emitChange after a successful
  // mutation. `waitForChange` subscribes to the same bus, so the long-poll
  // resolves as soon as ANY mutation touches this team. Transport is owned
  // by the injected bus — see `team-event-bus.ts` for in-memory vs future
  // cross-process implementations.

  function emitChange(
    teamId: string,
    type: TeamChangeType,
    extras?: { mailFrom?: string; mailTo?: string; taskId?: string; memberId?: string },
  ): void {
    void bus.emit({ teamId, type, at: Date.now(), ...extras });
  }

  // ── Closure-level helpers ──

  async function loadStatus(teamId: string): Promise<TeamStatusView> {
    const team = await repo.getTeam(teamId);
    if (!team) throw AppError.notFound("Team not found");
    const [members, tasks, pendingMails] = await Promise.all([
      repo.listMembers(teamId),
      repo.listTasks(teamId),
      repo.countAllPendingMail(teamId),
    ]);
    return { team, members, tasks, pendingMails };
  }

  /**
   * Recalculate statuses of tasks whose dependencies may have changed.
   *  - blocked / pending → claimable, when every dep is "completed"
   *  - claimable → blocked, when any dep is missing (not completed)
   *
   * `failed` and `completed` and `in_progress` are terminal-or-active: skipped.
   * Crucially, a `failed` dep keeps downstream `blocked` forever — the framework
   * does NOT auto-unblock. Lead must explicitly respawn, edit deps, or accept the gap.
   */
  async function refreshTaskStatuses(teamId: string): Promise<void> {
    const tasks = await repo.listTasks(teamId);
    const completedIds = new Set(tasks.filter((t) => t.status === "completed").map((t) => t.id));

    for (const task of tasks) {
      if (task.status === "completed" || task.status === "in_progress" || task.status === "failed") {
        continue;
      }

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

  /**
   * Reconcile a member's exit at the stream-termination boundary.
   *
   * Closes any tasks the member was holding (claimable / in_progress) as `failed`
   * with the given cause, then sets the member's own status:
   *  - `done`   when no tasks needed closing
   *  - `failed` otherwise (or when cause is "errored")
   *
   * This is the single enforcement point of the invariant
   *   member.status === "done"  ⇒  no in_progress / claimable task assigned to them
   *
   * Returns the list of task ids that were forcibly failed, so the caller can log /
   * emit per-task events.
   */
  async function reconcileMemberExitInternal(
    teamId: string,
    memberId: string,
    cause: TeamTaskFailureCause,
    lastAssistantSnippet?: string,
  ): Promise<{ failedTaskIds: string[] }> {
    // Idempotent: if the member is already in a terminal state (done/failed),
    // skip. This handles the dissolve race where both stopAllMembers' catch and
    // coordinator.dissolveTeam call reconcile for the same member.
    const current = await repo.getMember(memberId);
    if (!current) return { failedTaskIds: [] };
    if (current.status === "done" || current.status === "failed") {
      return { failedTaskIds: [] };
    }

    const openTasks = await repo.listOpenTasksByAssignee(teamId, memberId);
    const failedTaskIds: string[] = [];

    if (openTasks.length > 0) {
      const reason = buildFailureReason(cause, lastAssistantSnippet);
      for (const t of openTasks) {
        await repo.failTask(t.id, cause, reason);
        failedTaskIds.push(t.id);
      }
      // Downstream of these tasks stays blocked — refreshTaskStatuses skips failed deps.
      // We still call refresh so any sibling `claimable` tasks get re-evaluated.
      await refreshTaskStatuses(teamId);
    }

    const memberStatus = cause === "errored" || openTasks.length > 0 ? "failed" : "done";
    await repo.updateMemberStatus(memberId, memberStatus);

    if (failedTaskIds.length > 0) {
      emitChange(teamId, "task_failed");
      log.info("team.member.reconciled", {
        teamId,
        memberId,
        cause,
        failedTaskIds,
        memberStatus,
      });
    } else {
      emitChange(teamId, "member_status_changed");
    }

    return { failedTaskIds };
  }

  function buildFailureReason(cause: TeamTaskFailureCause, snippet?: string): string {
    const base: Record<TeamTaskFailureCause, string> = {
      natural: "Member ended its turn without calling complete_team_task. Task left unresolved.",
      maxSteps: "Member hit its step budget before calling complete_team_task. Task left unresolved.",
      aborted: "Member stream was aborted (team dissolved or stop requested).",
      errored: "Member stream threw an error before completing the task.",
      dissolved: "Team was dissolved while the task was still in progress.",
    };
    const trimmed = snippet?.trim().slice(0, 280);
    return trimmed ? `${base[cause]} Last message: ${trimmed}` : base[cause];
  }

  // ── Public API ──

  return {
    // ════════════════════════════════════════════════════════════
    // Team lifecycle
    // ════════════════════════════════════════════════════════════

    async createTeam(taskId: string, name: string, leadAgentId?: string): Promise<Team> {
      const existing = await repo.getTeamByTaskId(taskId);
      if (existing && existing.status === "active") {
        throw AppError.conflict(`Task "${taskId}" already has an active team`);
      }

      const team = await repo.createTeam(taskId, name, leadAgentId);
      log.info("team.created", { teamId: team.id, taskId, name, leadAgentId });
      return team;
    },

    async spawnMember(
      teamId: string,
      input: SpawnMemberInput,
      modelId: string,
      role: TeamMemberRole = "member",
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

      // For every non-terminal member, reconcile their open tasks as "dissolved"
      // and set their status to done/failed accordingly. This keeps the invariant
      // (no member.done with open tasks) at the team-level termination boundary too.
      const members = await repo.listMembers(teamId);
      for (const member of members) {
        if (member.role === TEAM_ROLE_LEAD) continue;
        if (member.status === "done" || member.status === "failed") continue;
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

      const task = await repo.createTask(teamId, input);

      // Resolve initial status based on dependencies
      await refreshTaskStatuses(teamId);
      const updated = await repo.getTask(task.id);

      emitChange(teamId, "task_created");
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
      emitChange(teamId, "task_claimed");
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

      emitChange(task.teamId, "task_completed", {
        taskId,
        memberId: task.assignedTo,
      });
      log.info("team.task.completed", { teamId: task.teamId, taskId, summary: input.summary });
      return updated;
    },

    async getClaimableTasks(teamId: string): Promise<TeamTask[]> {
      const tasks = await repo.listTasks(teamId);
      return tasks.filter((t) => t.status === "claimable");
    },

    // ════════════════════════════════════════════════════════════
    // Mail routing (inter-member async communication)
    // ════════════════════════════════════════════════════════════

    async sendMail(teamId: string, from: string, input: SendTeamMailInput): Promise<TeamMail> {
      const team = await repo.getTeam(teamId);
      if (!team) throw AppError.notFound("Team not found");
      assertTeamActive(team);

      const members = await repo.listMembers(teamId);

      if (input.to === TEAM_MAIL_BROADCAST) {
        // Broadcast: create a mail for each member except the sender, in parallel.
        const recipients = members.filter((m) => m.id !== from);
        const delivered = await Promise.all(
          recipients.map((r) => repo.sendMail(teamId, from, { to: r.id, content: input.content })),
        );
        emitChange(teamId, "mail_sent", { mailFrom: from, mailTo: TEAM_MAIL_BROADCAST });
        log.info("team.mail.broadcast", { teamId, from, recipientCount: recipients.length });
        // Return the last delivered mail for caller compatibility; broadcasts
        // don't have a single "the mail" object, this is just a token.
        return delivered[delivered.length - 1]!;
      }

      // Resolve `to` — accept memberId OR member name (case-insensitive).
      // Lead's initialPrompts often write `to: "Lead"` or `to: "SecurityReviewer"`
      // (the human-readable name), not the UUID. Before this resolution, those
      // mails used to land in the DB with an unmatched `to` string and never
      // get delivered — silent failure. Now we throw so the caller knows.
      const toRaw = input.to.trim();
      let recipient = members.find((m) => m.id === toRaw);
      if (!recipient) {
        const lower = toRaw.toLowerCase();
        recipient = members.find((m) => m.name.toLowerCase() === lower);
      }
      if (!recipient) {
        const known = members.map((m) => `${m.name} (${m.id})`).join(", ");
        throw AppError.validation(
          `Unknown recipient "${toRaw}". Use a memberId, a member name, or "broadcast". ` + `Known members: ${known}`,
        );
      }

      const mail = await repo.sendMail(teamId, from, { to: recipient.id, content: input.content });
      emitChange(teamId, "mail_sent", { mailFrom: from, mailTo: recipient.id });
      log.info("team.mail.sent", { teamId, from, to: recipient.id, toName: recipient.name });
      return mail;
    },

    async consumeMail(teamId: string, memberId: string): Promise<TeamMail[]> {
      return repo.consumeMail(teamId, memberId);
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

    async updateMemberStatus(teamId: string, memberId: string, status: TeamMember["status"]): Promise<void> {
      await repo.updateMemberStatus(memberId, status);
      emitChange(teamId, "member_status_changed");
    },

    /**
     * Reconcile a member's stream exit. Single enforcement point of the invariant
     * that no member ends in "done" with open tasks. See reconcileMemberExitInternal.
     */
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

    /** Open a team_member_message row at stream start. */
    async startMemberMessage(input: Parameters<TeamRepository["startMemberMessage"]>[0]) {
      return repo.startMemberMessage(input);
    },

    /** Finalize a team_member_message row at stream end (usage + parts + finish reason). */
    async finalizeMemberMessage(input: Parameters<TeamRepository["finalizeMemberMessage"]>[0]) {
      return repo.finalizeMemberMessage(input);
    },

    /** Mark a team_member_message row as billed (idempotent guard for credit). */
    async markMemberMessageCreditConsumed(messageId: string): Promise<void> {
      return repo.markMemberMessageCreditConsumed(messageId);
    },

    /** List a member's execution history, newest first. */
    async listMemberMessages(memberId: string, limit?: number) {
      return repo.listMemberMessages(memberId, limit);
    },

    /**
     * Full historical snapshot — used by GET /api/teams/:teamId/snapshot to
     * hydrate the frontend store when opening a past conversation or after a
     * page refresh. Composes the live status view with each member's
     * persisted execution parts (team_member_message.parts) so TeamPanel's
     * MemberStreamsFeed has data to replay.
     *
     * In-flight parts are NOT in this response — only finalized streams have
     * written their parts to PG. For truly live state, the WS team:member-part
     * channel still drives real-time updates.
     */
    async getTeamSnapshot(teamId: string) {
      const view = await loadStatus(teamId);
      // Cap per-member message history so a long-running team can't blow the
      // payload size. parts jsonb can be tens of KB; 10 messages × 5 members
      // keeps the response under ~1 MB even for verbose runs. Older history
      // is reachable later via a paginated endpoint (TODO).
      const SNAPSHOT_MESSAGES_PER_MEMBER = 10;
      const messagesByMember = await Promise.all(
        view.members.map(async (m) => {
          const msgs = await repo.listMemberMessages(m.id, SNAPSHOT_MESSAGES_PER_MEMBER);
          return msgs.reverse().map((msg) => ({
            memberId: m.id,
            parts: msg.parts ?? [],
            startedAt: msg.startedAt,
            endedAt: msg.endedAt,
            finishReason: msg.finishReason,
          }));
        }),
      );
      return {
        team: view.team,
        members: view.members,
        tasks: view.tasks,
        pendingMails: view.pendingMails,
        memberMessages: messagesByMember.flat(),
      };
    },
  };
}

export type TeamCoordinator = ReturnType<typeof createTeamCoordinator>;
