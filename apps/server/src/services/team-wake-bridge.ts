/**
 * Team Wake Bridge — translates team coordinator events into wake calls.
 *
 * Two sinks routed by event content (see pickWakeTargets):
 *   Lead-bound   → chatExecution.wake(userId, convId, leadAgentId, reminder)
 *   Member-bound → teamExecution.wakeMember(teamId, memberId, reason)
 *
 * Installed once at server startup. Errors inside handlers are swallowed
 * (logged only) — the bus is fire-and-forget.
 */

import { eq } from "drizzle-orm";

import { TEAM_MESSAGE_BROADCAST, TEAM_ROLE_LEAD, type TeamMember } from "@zapvol/common";
import type { WsTeamStateUpdate } from "@zapvol/common";
import {
  teamServicesRegistry,
  type TeamChangeEvent,
  type TeamChangeType,
  type TeamExecutionCallback,
} from "@zapvol/backend";

import { createLogger } from "@/lib/logger";
import { wsHub } from "@/lib/ws-hub";
import type { Database } from "@/db";
import { chatConversation, team } from "@/db/schemas";
import type { ChatExecutionService } from "@/services/chat-execution-service";
import { ensureTeamServicesRegistered } from "@/services/team-wiring";

const log = createLogger("team-wake-bridge");

/**
 * Event types that warrant any wake at all. Bookkeeping events (task_created,
 * task_claimed, member_status_changed) silently update DB state but don't
 * fire wakes — agents see them via the next team_status snapshot if/when
 * they're already running.
 */
const WAKE_EVENT_TYPES: ReadonlySet<TeamChangeType> = new Set<TeamChangeType>([
  "message_sent",
  "task_failed",
  "task_completed",
  "task_cancelled",
  "team_dissolved",
]);

interface WakeTargets {
  /** Wake the conversation Lead (chat agent)? */
  lead: boolean;
  /** Member IDs to wake (team-execution agents). */
  members: string[];
}

export interface TeamWakeBridgeDeps {
  db: Database;
  chatExecution: ChatExecutionService;
}

export function installTeamWakeBridge(deps: TeamWakeBridgeDeps): () => void {
  ensureTeamServicesRegistered(deps.db);
  const { bus, execution } = teamServicesRegistry.get();

  log.info("wake_bridge.installed");

  // Two subscribers on the SAME bus, doing distinct work:
  //   (a) wake-trigger:    forwards select events to chatExecution.wake /
  //                        execution.wakeMember so Lead / members resume.
  //   (b) state-broadcast: forwards ALL events to the chat conversation's
  //                        WS room as team:state-update so the frontend
  //                        teamStore mirrors PG transitions in real time.
  // Unsubscribing both on tear-down keeps semantics clean.
  const unsubscribeWake = bus.subscribeGlobal((event) => {
    if (!WAKE_EVENT_TYPES.has(event.type)) return;
    void handleEvent(deps, execution, event);
  });

  const unsubscribeBroadcast = bus.subscribeGlobal((event) => {
    void broadcastStateUpdate(deps, event);
  });

  return () => {
    unsubscribeWake();
    unsubscribeBroadcast();
  };
}

interface TeamChatContext {
  convId: string;
  createdBy: string | null;
  leadAgentId: string | null;
  teamName: string;
}

/**
 * team.task_id → chat_conversation.id is immutable for a team's lifetime; the
 * row never moves, only its status flips. Two subscribers on this bus (wake
 * trigger + state broadcast) both need this lookup on every event — caching
 * cuts the per-event DB cost in half. Negative cache (null) covers two
 * distinct cases (lookup is split below so the log line can tell them apart):
 *   - team row missing entirely (deleted)
 *   - team exists but its task_id points at no chat_conversation
 *     (polymorphic host — task-origin team, see schemas/team.ts comment).
 *     Wake bridge has no path to drive task-origin teams today: they emit
 *     events, the bus broadcasts them, but there's no Lead chat to wake.
 *     Surfacing this as a warn (vs. the old inner-join silently dropping it)
 *     makes the gap visible if/when such a team is created.
 */
const teamChatContextCache = new Map<string, TeamChatContext | null>();

async function loadTeamChatContext(deps: TeamWakeBridgeDeps, teamId: string): Promise<TeamChatContext | null> {
  if (teamChatContextCache.has(teamId)) return teamChatContextCache.get(teamId) ?? null;

  const [teamRow] = await deps.db
    .select({ taskId: team.taskId, leadAgentId: team.leadAgentId, teamName: team.name })
    .from(team)
    .where(eq(team.id, teamId))
    .limit(1);
  if (!teamRow) {
    teamChatContextCache.set(teamId, null);
    return null;
  }

  const [convRow] = await deps.db
    .select({ id: chatConversation.id, createdBy: chatConversation.createdBy })
    .from(chatConversation)
    .where(eq(chatConversation.id, teamRow.taskId))
    .limit(1);
  if (!convRow) {
    // Task-origin team (team.task_id points at task.id, not a chat row) —
    // wake bridge currently cannot drive these. Cache null so we don't
    // re-query, but log once per (process, teamId) so the omission is
    // observable instead of silent.
    log.warn("wake_bridge.no_chat_for_team", { teamId, hostId: teamRow.taskId });
    teamChatContextCache.set(teamId, null);
    return null;
  }

  const ctx: TeamChatContext = {
    convId: convRow.id,
    createdBy: convRow.createdBy,
    leadAgentId: teamRow.leadAgentId,
    teamName: teamRow.teamName,
  };
  teamChatContextCache.set(teamId, ctx);
  return ctx;
}

async function broadcastStateUpdate(deps: TeamWakeBridgeDeps, event: TeamChangeEvent): Promise<void> {
  try {
    const ctx = await loadTeamChatContext(deps, event.teamId);
    if (!ctx) return;

    const { coordinator } = teamServicesRegistry.get();
    let payload: WsTeamStateUpdate | null = null;

    switch (event.type) {
      case "task_completed":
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
          failureReason: task.failureReason,
        };
        break;
      }
      case "member_status_changed": {
        if (!event.memberId) return;
        const member = await coordinator.getMember(event.memberId);
        if (!member) return;
        // A status change coincides with a run finalizing, so tokens are now
        // known — push the member's cumulative usage so the roster updates
        // live without a snapshot re-fetch.
        const usage = await coordinator.getMemberUsage(member.id);
        payload = {
          type: "team:state-update",
          teamId: event.teamId,
          kind: "member_status_changed",
          memberId: member.id,
          status: member.status,
          totalTokens: usage.totalTokens,
          stepCount: usage.stepCount,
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

    if (payload) wsHub.broadcast(ctx.convId, payload);
  } catch (err) {
    log.error("state_broadcast.failed", {
      teamId: event.teamId,
      type: event.type,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

async function handleEvent(
  deps: TeamWakeBridgeDeps,
  execution: TeamExecutionCallback,
  event: TeamChangeEvent,
): Promise<void> {
  try {
    const ctx = await loadTeamChatContext(deps, event.teamId);
    if (!ctx) {
      log.debug("wake.skipped_no_chat_team", { teamId: event.teamId, type: event.type });
      return;
    }
    if (!ctx.leadAgentId) {
      log.debug("wake.skipped_no_lead", { teamId: event.teamId, type: event.type });
      return;
    }
    if (!ctx.createdBy) {
      log.debug("wake.skipped_no_owner", { teamId: event.teamId, type: event.type });
      return;
    }
    const { coordinator } = teamServicesRegistry.get();
    const members = await coordinator.listMembers(event.teamId);
    const leadMember = members.find((m) => m.role === TEAM_ROLE_LEAD);

    const targets = pickWakeTargets(event, members, leadMember);

    if (!targets.lead && targets.members.length === 0) {
      log.debug("wake.no_targets", { teamId: event.teamId, type: event.type });
      return;
    }

    const reminder = await describeWakeReminder(event, ctx.teamName, members, coordinator);

    const work: Promise<unknown>[] = [];

    if (targets.lead) {
      log.info("wake.lead", {
        teamId: event.teamId,
        convId: ctx.convId,
        leadAgentId: ctx.leadAgentId,
        type: event.type,
      });
      work.push(deps.chatExecution.wake(ctx.createdBy, ctx.convId, ctx.leadAgentId, reminder));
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

/**
 * Routing table — pure function of the event + member list. Lead-as-member-
 * row is matched via `leadMember.id` (the team_member row with role='lead',
 * which is what `mail.to` resolves to when addressing the Lead).
 *
 * Note: when mail.to === leadMember.id, we wake the *chat* Lead via
 * chatExecution.wake (not the team_member row's "Lead" — the latter is just
 * the routing label inside the team). The chat agent and the team Lead row
 * are the same logical actor, two representations.
 */
function pickWakeTargets(
  event: TeamChangeEvent,
  members: TeamMember[],
  leadMember: TeamMember | undefined,
): WakeTargets {
  switch (event.type) {
    case "message_sent": {
      const to = event.messageTo;
      if (to === TEAM_MESSAGE_BROADCAST) {
        const recipients = members
          .filter((m) => m.role !== TEAM_ROLE_LEAD && m.id !== event.messageFrom)
          .map((m) => m.id);
        return { lead: leadMember?.id !== event.messageFrom, members: recipients };
      }
      if (to && leadMember && to === leadMember.id) {
        return { lead: true, members: [] };
      }
      if (to) {
        return { lead: false, members: [to] };
      }
      return { lead: false, members: [] };
    }
    case "task_failed":
    case "task_cancelled":
      // Failed / cancelled tasks need Lead's judgment (replan / accept gap)
      return { lead: true, members: [] };
    case "task_completed":
      // Lead synthesizes when work piles up; members may want to pick up a
      // newly-unblocked task. Wake everyone except the one who just completed.
      return {
        lead: true,
        members: members.filter((m) => m.role !== TEAM_ROLE_LEAD && m.id !== event.memberId).map((m) => m.id),
      };
    case "team_dissolved":
      return { lead: true, members: [] };
    default:
      return { lead: false, members: [] };
  }
}

/**
 * Build the wake reminder shown to the woken agent.
 *
 * Carries enough context that the Lead can decide without immediately calling
 * `team_status` for every wake — name + summary (when applicable) + which tasks
 * unblocked. Reminder is short on purpose; full state is one tool call away.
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
    const m = members.find((mm) => mm.id === id);
    return m?.name ?? "a member";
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
