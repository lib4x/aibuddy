/**
 * Team graph — the single home for DAG-aware routing decisions (wake targets,
 * name→member resolution). Pure functions over a snapshot the caller fetches
 * fresh from the DB at each decision point.
 *
 * Why stateless-over-a-fresh-snapshot, not a long-lived in-memory team object:
 * team state is authoritatively DB-backed (survives restart, shared across
 * nodes via the Redis bus + wakeLocker). "Dynamic awareness" = read the live
 * DAG at the moment of the decision, then decide here — no second source of
 * truth to drift, and every decision is a pure function that's trivial to test.
 *
 * The caller is responsible for passing a CONSISTENT snapshot (members + tasks
 * read together) so a decision never mixes half-old / half-new state; the
 * atomic transition guards (claimTask conditional update, wakeLocker) cover the
 * concurrent-event races on top of that.
 */

import { TEAM_MESSAGE_BROADCAST, TEAM_ROLE_COORDINATOR } from "@zapvol/common";
import type { TeamMember, TeamTask } from "@zapvol/common";

import type { TeamChangeEvent } from "./team-event-bus";

/**
 * Read-only view the graph decisions operate on. `tasks` is only consulted for
 * `task_completed` wake planning — pass `[]` for events that don't need it.
 */
export interface TeamGraphSnapshot {
  members: TeamMember[];
  tasks: TeamTask[];
}

export interface WakePlan {
  /** Wake the conversation Coordinator (chat agent). */
  coordinator: boolean;
  /** Member ids (team-execution streams) to wake. */
  members: string[];
}

/**
 * Member ids that own a task genuinely READY to start. A task qualifies only
 * when it is `claimable` AND every one of its dependency tasks is actually
 * `completed`.
 *
 * The `claimable` status is set upstream by refreshTaskStatuses and SHOULD
 * already imply "all deps completed" — but we re-verify the dependency graph
 * from this live snapshot rather than trust the pre-computed flag. That keeps
 * the wake self-verifying: a member is never spawned on the strength of a stale
 * or drifted `claimable` while a dependency is still open. `completed` is a
 * terminal, monotonic status, so this check can't regress a legitimately-ready
 * task. Requiring `claimable` too guarantees the woken member can actually claim
 * it (claimTask is a conditional claimable→in_progress update).
 */
function readyAssignees(tasks: TeamTask[]): Set<string> {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const isCompleted = (id: string): boolean => byId.get(id)?.status === "completed";
  return new Set(
    tasks
      .filter((t) => t.status === "claimable" && t.dependencies.every(isCompleted))
      .map((t) => t.assignedTo)
      .filter((id): id is string => Boolean(id)),
  );
}

/** Is any member still actively working a task? Governs Coordinator quiesce. */
function anyInProgress(tasks: TeamTask[]): boolean {
  return tasks.some((t) => t.status === "in_progress");
}

/** Resolve a member by its unique name (as stored; the id is never LLM-visible). */
export function findMemberByName(members: TeamMember[], name: string): TeamMember | undefined {
  return members.find((m) => m.name === name);
}

/**
 * Decide who a team event wakes. Mirrors the DAG-driven policy:
 *  - `message_sent`: wake the addressed member, or all peers (broadcast), or the
 *    Coordinator when it's the recipient.
 *  - `task_failed` | `task_cancelled` | `team_dissolved`: wake the Coordinator —
 *    these need its judgment (replan / accept the gap / teardown).
 *  - `task_completed`: hand the baton to whichever downstream is genuinely ready
 *    — claimable AND all its dependency tasks verified completed from this
 *    snapshot (see readyAssignees; we re-check deps, not just trust `claimable`).
 *    Wake the Coordinator ONLY when this completion advances no one —
 *    nobody unblocked AND nobody still working — i.e. the team has quiesced (all
 *    done → synthesize + deliver) or stalled (only blocked tasks left →
 *    investigate). While members progress, the DAG carries the handoff and the
 *    Coordinator stays asleep; this is what prevents a redundant Coordinator turn
 *    on every single completion.
 *
 * Events that don't warrant a wake (`task_created`, `task_claimed`,
 * `member_status_changed`) never reach here — the bridge filters them — so the
 * `default` arm is a defensive no-op.
 */
export function computeWakePlan(snapshot: TeamGraphSnapshot, event: TeamChangeEvent): WakePlan {
  const { members, tasks } = snapshot;
  const coordinator = members.find((m) => m.role === TEAM_ROLE_COORDINATOR);

  switch (event.type) {
    case "message_sent": {
      const to = event.messageTo;
      if (to === TEAM_MESSAGE_BROADCAST) {
        return {
          coordinator: coordinator?.id !== event.messageFrom,
          members: members
            .filter((m) => m.role !== TEAM_ROLE_COORDINATOR && m.id !== event.messageFrom)
            .map((m) => m.id),
        };
      }
      if (to && coordinator && to === coordinator.id) return { coordinator: true, members: [] };
      if (to) return { coordinator: false, members: [to] };
      return { coordinator: false, members: [] };
    }
    case "task_failed":
    case "task_cancelled":
      return { coordinator: true, members: [] };
    case "task_completed": {
      // Wake every member with a genuinely-ready task — INCLUDING the closer
      // itself: a member can own a downstream task that its own just-completed
      // task unblocked (self-chain via replan). Excluding `event.memberId` here
      // would strand that task if the closer's stream had already idle-exited.
      // wakeMember is idempotent (no-op if the closer is still running), so
      // re-waking the closer is safe.
      const ready = readyAssignees(tasks);
      const wokenMembers = members
        .filter((m) => m.role !== TEAM_ROLE_COORDINATOR && ready.has(m.id))
        .map((m) => m.id);
      return { coordinator: wokenMembers.length === 0 && !anyInProgress(tasks), members: wokenMembers };
    }
    case "team_dissolved":
      return { coordinator: true, members: [] };
    default:
      return { coordinator: false, members: [] };
  }
}
