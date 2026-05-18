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

import { TEAM_MAIL_BROADCAST, TEAM_ROLE_LEAD, type TeamMember } from "@zapvol/common";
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
  "mail_sent",
  "task_failed",
  "task_completed",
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
 * cuts the per-event DB cost in half. Negative cache (null) is intentional:
 * task-origin teams legitimately have no matching conversation row.
 */
const teamChatContextCache = new Map<string, TeamChatContext | null>();

async function loadTeamChatContext(deps: TeamWakeBridgeDeps, teamId: string): Promise<TeamChatContext | null> {
  if (teamChatContextCache.has(teamId)) return teamChatContextCache.get(teamId) ?? null;
  const [row] = await deps.db
    .select({
      convId: chatConversation.id,
      createdBy: chatConversation.createdBy,
      leadAgentId: team.leadAgentId,
      teamName: team.name,
    })
    .from(team)
    .innerJoin(chatConversation, eq(chatConversation.id, team.taskId))
    .where(eq(team.id, teamId))
    .limit(1);
  const ctx = row ? { ...row } : null;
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
        payload = {
          type: "team:state-update",
          teamId: event.teamId,
          kind: "member_status_changed",
          memberId: member.id,
          status: member.status,
        };
        break;
      }
      case "team_dissolved":
        payload = { type: "team:state-update", teamId: event.teamId, kind: "team_dissolved", status: "completed" };
        break;
      case "mail_sent":
        payload = { type: "team:state-update", teamId: event.teamId, kind: "mail_sent" };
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

    const reminder = describeWakeReminder(event, ctx.teamName, members);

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
    case "mail_sent": {
      const to = event.mailTo;
      if (to === TEAM_MAIL_BROADCAST) {
        const recipients = members.filter((m) => m.role !== TEAM_ROLE_LEAD && m.id !== event.mailFrom).map((m) => m.id);
        return { lead: leadMember?.id !== event.mailFrom, members: recipients };
      }
      if (to && leadMember && to === leadMember.id) {
        return { lead: true, members: [] };
      }
      if (to) {
        return { lead: false, members: [to] };
      }
      // missing mailTo — wake nobody, log will help diagnose
      return { lead: false, members: [] };
    }
    case "task_failed":
      // Failed tasks need Lead's judgment (respawn / accept gap / re-scope)
      return { lead: true, members: [] };
    case "task_completed":
      // Lead synthesizes when work piles up; members may want to pick up a
      // newly-unblocked task. Wake everyone except the one who just completed.
      return {
        lead: true,
        members: members.filter((m) => m.role !== TEAM_ROLE_LEAD && m.id !== event.memberId).map((m) => m.id),
      };
    case "team_dissolved":
      // Lead summarizes for user. Members are already aborted by stopAllMembers.
      return { lead: true, members: [] };
    default:
      return { lead: false, members: [] };
  }
}

function describeWakeReminder(event: TeamChangeEvent, teamName: string, members: TeamMember[]): string {
  const fromName = (() => {
    if (!event.mailFrom) return "a member";
    const m = members.find((mm) => mm.id === event.mailFrom);
    return m?.name ?? event.mailFrom;
  })();

  const eventDesc: Partial<Record<TeamChangeType, string>> = {
    mail_sent: `${fromName} sent you a message`,
    task_failed: "a team task failed",
    task_completed: "a team task was completed",
    team_dissolved: "the team was dissolved",
  };
  const desc = eventDesc[event.type] ?? `event "${event.type}" occurred`;

  return [
    `[Team Event] Team "${teamName}": ${desc}.`,
    "Call team_status (snapshot only) to see the current state, then decide:",
    "  - send guidance via team_mail,",
    "  - write a final report if all work is done,",
    "  - or end your turn if no action is needed (the system will wake you again on the next event).",
  ].join("\n");
}
