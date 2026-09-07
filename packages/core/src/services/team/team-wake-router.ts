/**
 * Team Wake Router — translates team coordinator events into wake calls + live state
 * broadcasts. Transport-neutral: it owns the routing (computeWakePlan → coordinator /
 * member wakes) and the reminder/state-payload construction, but the host injects how a
 * team resolves to its conversation (`loadHostContext`), how the coordinator is woken
 * (`wakeCoordinator`), and how a state update reaches the client (`broadcastState`).
 *
 * Server injects PG lookup + `chatExecution.wake` + `wsHub.broadcast`; desktop injects
 * SQLite lookup + its runChatTurn-driver + IPC. Both drive the SAME core team engine
 * (coordinator + execution + bus) from `teamServicesRegistry`, which must already be
 * registered by the host before installing the router.
 *
 * Installed once at host startup. Handler errors are swallowed (logged) — the bus is
 * fire-and-forget.
 */

import { TEAM_MESSAGE_BROADCAST, type TeamMember, type WsTeamStateUpdate } from "@aibuddy/common";
import { getLogger } from "@aibuddy/logger";

import type { TeamChangeEvent, TeamChangeType } from "./team-event-bus";
import { computeWakePlan } from "./team-graph";
import { teamServicesRegistry } from "./team-registry";

const log = getLogger("team-wake-router");

/**
 * Event types that warrant a wake. Bookkeeping events (task_created, task_claimed,
 * member_status_changed) update DB state but don't wake — agents see them via the next
 * team_status snapshot while already running.
 */
const WAKE_EVENT_TYPES: ReadonlySet<TeamChangeType> = new Set<TeamChangeType>([
  "message_sent",
  "task_failed",
  "task_completed",
  "task_cancelled",
  "team_dissolved",
]);

/** A team's host binding — the conversation it lives in, its owner, and its coordinator. */
export interface TeamHostContext {
  convId: string;
  createdBy: string | null;
  coordinatorAgentId: string | null;
  teamName: string;
}

export interface TeamWakeRouterDeps {
  /**
   * Resolve a team's host context (server: PG; desktop: SQLite). `null` ⇒ the team is
   * not wake-able (task-origin host with no conversation, or deleted).
   */
  loadHostContext(teamId: string): Promise<TeamHostContext | null>;
  /** Wake the coordinator (server: `chatExecution.wake`; desktop: its runChatTurn driver). */
  wakeCoordinator(userId: string, convId: string, coordinatorAgentId: string, reminder: string): Promise<void>;
  /** Push a team state update to the host conversation (server: `wsHub`; desktop: IPC). Absent ⇒ no live state push. */
  broadcastState?(convId: string, payload: WsTeamStateUpdate): void;
}

export function installTeamWakeRouter(deps: TeamWakeRouterDeps): () => void {
  const { bus, execution, coordinator } = teamServicesRegistry.get();
  log.info("wake_router.installed");

  // team → host context is immutable for a team's lifetime; both subscribers below need
  // it on every event, so cache it (negative cache included — a `null` host means the
  // team is task-origin / deleted and won't be re-queried).
  const contextCache = new Map<string, TeamHostContext | null>();
  async function loadContext(teamId: string): Promise<TeamHostContext | null> {
    if (contextCache.has(teamId)) return contextCache.get(teamId) ?? null;
    const ctx = await deps.loadHostContext(teamId);
    contextCache.set(teamId, ctx);
    return ctx;
  }

  async function handleWake(event: TeamChangeEvent): Promise<void> {
    try {
      const ctx = await loadContext(event.teamId);
      if (!ctx) {
        log.debug("wake.skipped_no_host", { teamId: event.teamId, type: event.type });
        return;
      }
      if (!ctx.coordinatorAgentId) {
        log.debug("wake.skipped_no_lead", { teamId: event.teamId, type: event.type });
        return;
      }
      if (!ctx.createdBy) {
        log.debug("wake.skipped_no_owner", { teamId: event.teamId, type: event.type });
        return;
      }
      const members = await coordinator.listMembers(event.teamId);
      // Fresh snapshot for the wake decision. Tasks are only needed for task_completed
      // planning; read them fresh so the plan reflects the LIVE DAG at this event. All
      // routing logic lives in computeWakePlan (team-graph), tested in isolation.
      const tasks = event.type === "task_completed" ? await coordinator.listTasks(event.teamId) : [];

      const targets = computeWakePlan({ members, tasks }, event);
      if (!targets.coordinator && targets.members.length === 0) {
        log.debug("wake.no_targets", { teamId: event.teamId, type: event.type });
        return;
      }

      const reminder = await describeWakeReminder(event, ctx.teamName, members, coordinator);
      const work: Promise<unknown>[] = [];

      if (targets.coordinator) {
        log.info("wake.coordinator", {
          teamId: event.teamId,
          convId: ctx.convId,
          coordinatorAgentId: ctx.coordinatorAgentId,
          type: event.type,
        });
        work.push(deps.wakeCoordinator(ctx.createdBy, ctx.convId, ctx.coordinatorAgentId, reminder));
      }
      for (const memberId of targets.members) {
        log.info("wake.member", { teamId: event.teamId, memberId, type: event.type });
        work.push(execution.wakeMember(event.teamId, memberId, reminder));
      }
      await Promise.all(work);
    } catch (err) {
      log.error("wake.handler_failed", { teamId: event.teamId, type: event.type, error: err });
    }
  }

  async function handleBroadcast(event: TeamChangeEvent): Promise<void> {
    const broadcastState = deps.broadcastState;
    if (!broadcastState) return;
    try {
      const ctx = await loadContext(event.teamId);
      if (!ctx) return;

      let payload: WsTeamStateUpdate | null = null;
      switch (event.type) {
        case "task_completed":
        case "task_revised":
        case "task_failed":
        case "task_cancelled":
        case "task_claimed":
        case "task_created": {
          if (!event.taskId) return;
          const task = await coordinator.getTask(event.taskId);
          if (!task) return;
          payload = {
            type: "team:state-update",
            teamId: event.teamId,
            kind: event.type,
            taskId: task.id,
            memberId: task.assignedTo,
            status: task.status,
            resultSummary: task.result?.summary,
            artifactPaths: task.result?.artifactPaths,
            completedAt: task.completedAt,
            failureReason: task.failureReason,
            revision: task.revision,
            revisionInstruction: task.revisionInstruction,
          };
          break;
        }
        case "member_status_changed": {
          if (!event.memberId) return;
          const member = await coordinator.getMember(event.memberId);
          if (!member) return;
          // A status change coincides with a run finalizing, so tokens are now known —
          // push the member's cumulative usage so the roster updates live.
          const usage = await coordinator.getMemberUsage(member.id);
          const latestRun = (await coordinator.listMemberMessages(member.id, 1))[0];
          payload = {
            type: "team:state-update",
            teamId: event.teamId,
            kind: "member_status_changed",
            memberId: member.id,
            status: member.status,
            totalTokens: usage.totalTokens,
            stepCount: usage.stepCount,
            runStatus: latestRun?.runStatus,
            runId: latestRun?.runId,
          };
          break;
        }
        case "team_dissolved":
          payload = { type: "team:state-update", teamId: event.teamId, kind: "team_dissolved", status: "completed" };
          break;
        case "message_sent":
          payload = { type: "team:state-update", teamId: event.teamId, kind: "message_sent" };
          break;
      }

      if (payload) broadcastState(ctx.convId, payload);
    } catch (err) {
      log.error("state_broadcast.failed", {
        teamId: event.teamId,
        type: event.type,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const unsubscribeWake = bus.subscribeGlobal((event) => {
    if (!WAKE_EVENT_TYPES.has(event.type)) return;
    void handleWake(event);
  });
  const unsubscribeBroadcast = deps.broadcastState
    ? bus.subscribeGlobal((event) => void handleBroadcast(event))
    : () => {};

  return () => {
    unsubscribeWake();
    unsubscribeBroadcast();
  };
}

/**
 * Build the wake reminder shown to the woken agent — enough context that the Coordinator
 * can decide without immediately calling `team_status` (name + summary + which tasks
 * unblocked). Short on purpose; full state is one tool call away.
 */
async function describeWakeReminder(
  event: TeamChangeEvent,
  teamName: string,
  members: TeamMember[],
  coordinator: {
    getTask: (id: string) => Promise<{ title: string; result?: { summary: string }; failureReason?: string } | null>;
  },
): Promise<string> {
  const memberNameOf = (id: string | undefined): string => {
    if (!id) return "a member";
    return members.find((mm) => mm.id === id)?.name ?? "a member";
  };

  switch (event.type) {
    case "message_sent": {
      const from = memberNameOf(event.messageFrom);
      const target = event.messageTo === TEAM_MESSAGE_BROADCAST ? "broadcast to the team" : "to you";
      return [
        `[Team Event] ${from} sent a message ${target} (team "${teamName}").`,
        "The message is in your reminder under '## Incoming Team Messages'. Read it, then decide " +
          "whether to reply via team_send_message, take action, or end your turn.",
      ].join("\n");
    }
    case "task_completed": {
      const closer = memberNameOf(event.memberId);
      const task = event.taskId ? await coordinator.getTask(event.taskId).catch(() => null) : null;
      const summary = task?.result?.summary ? ` — summary: ${task.result.summary}` : "";
      const title = task?.title ?? "a task";
      return [
        `[Team Event] ${closer} completed "${title}" (team "${teamName}")${summary}.`,
        "Downstream members may have unblocked tasks. Decide: send guidance via team_send_message, " +
          "wait for more completions, write a final report, or end your turn — the system wakes you on the next event.",
      ].join("\n");
    }
    case "task_failed": {
      const owner = memberNameOf(event.memberId);
      const task = event.taskId ? await coordinator.getTask(event.taskId).catch(() => null) : null;
      const reason = task?.failureReason ? ` Reason: ${task.failureReason}` : "";
      const title = task?.title ?? "a task";
      return [
        `[Team Event] ${owner}'s task "${title}" failed (team "${teamName}").${reason}`,
        "Downstream work is now blocked. Use team_replan to replace this member, or team_dissolve if the team can't continue.",
      ].join("\n");
    }
    case "task_cancelled": {
      const task = event.taskId ? await coordinator.getTask(event.taskId).catch(() => null) : null;
      const title = task?.title ?? "a task";
      return `[Team Event] Task "${title}" was cancelled (team "${teamName}"). Downstream tasks were also cancelled.`;
    }
    case "team_dissolved":
      return `[Team Event] Team "${teamName}" was dissolved.`;
    default:
      return `[Team Event] Team "${teamName}": ${event.type}.`;
  }
}
