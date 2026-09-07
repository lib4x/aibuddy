/**
 * Live Agent Team state, keyed by teamId. Updated from:
 *   - team_create / team_task / team_status / team_dissolve tool outputs
 *   - WS `team:member-part` (per-member streaming parts)
 *   - WS `team:state-update` (task/member transitions)
 *   - GET /api/teams/:teamId/snapshot (cold hydration on panel mount)
 */

import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";

import type { TeamMemberRunStatus } from "@aibuddy/common";

// ── Types (client-side view, simplified from common types) ──

export interface TeamMemberState {
  id: string;
  name: string;
  agentType: string;
  /**
   * Derived (computed at API boundary on server) — never `running`/`error`.
   * - spawning: registered, stream not started
   * - idle:     alive-idle — covers both stream-alive-between-tasks AND
   *             stream-ended-waiting-for-wake. Physical liveness is tracked
   *             by runtime `activeStreams`, not stored on status.
   * - working:  has an in_progress task (currentTaskId set)
   * - done:     terminal (dissolve / max-lifetime / explicit final note)
   * - failed:   stream exited (natural/maxSteps/abort/error) with open tasks
   */
  status: "spawning" | "idle" | "working" | "done" | "failed" | "cancelled";
  /** Latest physical execution state; independent from the durable member identity status. */
  latestRunStatus?: TeamMemberRunStatus;
  latestRunId?: string;
  /** TeamTask.id this member is actively working on (when status === "working") */
  currentTaskId?: string;
  /**
   * The member's task title, surfaced as the roster row's secondary. Seeded
   * from team_create output's `workTitle` so the row reads `name · task`
   * immediately — BEFORE the snapshot hydrates the full `tasks` array. The
   * roster prefers the live task title from `tasks` when present, falling back
   * to this. Avoids the row collapsing to name-only during the hydration gap.
   */
  taskTitle?: string;
  /**
   * Cumulative token usage across all of this member's runs. Set from the
   * snapshot's `memberUsage` rollup (cold-open / hydration) and refreshed live
   * by `team:state-update` (member_status_changed). Undefined until first
   * known; the roster shows it only when > 0 (no "0 tokens" placeholder).
   */
  totalTokens?: number;
  /**
   * Cumulative model step count across all of this member's runs. Same source
   * + lifecycle as `totalTokens`. Surfaced as the roster's "{{n}} steps" metric;
   * shown only when > 0.
   */
  stepCount?: number;
  /**
   * Member names this member's task waits on — the DAG edge surfaced as the
   * roster row's "waits on X" relation. Seeded directly from team_create
   * output's name-based `dependsOn`; on cold-open it's recomputed from the
   * snapshot's task graph (task.dependencies are task ids → mapped back to the
   * assignee member names). Empty / undefined for members with no upstream.
   */
  dependsOn?: string[];
}

export interface TeamTaskState {
  id: string;
  title: string;
  /**
   * Full task brief (what Coordinator sent to the assignee). Rendered as the task
   * bubble body in TeamPanel's chat-style member feed. Hydrated from PG
   * snapshot; tools that addTask via stream output may leave this undefined
   * because team_task tool outputs don't carry the prompt — it's still
   * recoverable on next snapshot fetch.
   */
  prompt?: string;
  status: "pending" | "blocked" | "stale" | "claimable" | "in_progress" | "completed" | "failed" | "cancelled";
  revision: number;
  revisionInstruction?: string;
  dependencyRevisions?: Record<string, number>;
  assignedTo?: string;
  resultSummary?: string;
  /** Populated when status === "failed" — Coordinator needs this to decide next move */
  failureReason?: string;
  deliveries?: Array<{
    revision: number;
    instruction?: string;
    summary: string;
    artifactPaths: string[];
    completedAt: number;
  }>;
}

export interface TeamState {
  teamId: string;
  name: string;
  status: "active" | "completed" | "aborted";
  members: TeamMemberState[];
  tasks: TeamTaskState[];
  pendingMessages: number;
  /** team_create toolCallId — routing target for stream events. */
  spawnToolCallId?: string;
  /**
   * Server-side team creation time (ms). Stable — set once on initTeam from the
   * team_create output's createdAt (or snapshot's team.createdAt) and never
   * bumped afterwards. Drives the roster's "running Xm" age, distinct from
   * lastActivityAt (which IS bumped and drives the "active Xs ago" freshness).
   */
  createdAt: number;
  /**
   * Timestamp (ms) of the last mutation touching this team — bumped by every
   * write below. Drives "active 8s ago" indicators so users distinguish
   * "system is alive, member working" from "looks frozen, maybe hung". Across
   * turns: when a wake-driven new turn calls team_status or any tool that
   * updates this store, lastActivityAt updates → the original team_create
   * card (still subscribed via useTeamState) re-renders with fresh time.
   */
  lastActivityAt: number;
  /**
   * Per-member assembled UIMessagePart[] — latest snapshot of what the
   * member's ToolLoopAgent stream has produced so far. Populated by WS
   * `team:member-part` events (each event REPLACES this list with the
   * latest assembled state from backend's readUIMessageStream). For
   * historical hydration, snapshot endpoint flattens team_member_message
   * rows into a single chronological list per member.
   *
   * Renderer (MemberStreamsFeed) iterates this directly via MessagePart —
   * parts are the same shape as chat_message.parts, well-formed by
   * construction (no chunk filtering needed).
   *
   * Empty `{}` for teams that haven't received any stream parts yet.
   */
  memberParts: Record<string, unknown[]>;
}

// ── Store ──

interface TeamStoreState {
  teams: Record<string, TeamState>;
  /**
   * Per-team selected member for the workspace panel's drill-down view.
   * Lives in the store (not local panel state) so the chat-stream inline
   * card can preselect a member when the user clicks it there — the
   * workspace then mounts directly into that member's stream instead of
   * the list view. `undefined` value (or missing key) means "no selection,
   * show list view".
   */
  selectedMember: Record<string, string | undefined>;
}

/**
 * Options shared by hydration-aware mutations.
 *
 * `silent: true` skips the `lastActivityAt = Date.now()` bump. Hydration paths
 * (seed from persisted tool output, cold-open snapshot fetch) pass `silent`
 * so re-opening a 2-hour-old conversation doesn't reset the "X ago" indicator
 * to "just now". WS handlers and live tool callbacks pass nothing — every
 * real event bumps lastActivityAt.
 *
 * `activityAt` (initTeam only) sets the initial lastActivityAt explicitly —
 * used when seeding from team_create output to anchor it at the team's
 * server-side creation time, not the client's mount time.
 */
interface MutationOptions {
  silent?: boolean;
}

interface TeamStoreActions {
  /** Initialize a team (from team_create output). `activityAt` overrides the initial lastActivityAt + createdAt (defaults to Date.now()). */
  initTeam: (state: Omit<TeamState, "lastActivityAt" | "memberParts" | "createdAt">, activityAt?: number) => void;
  /** Full state refresh (from team_status output or backend push) */
  updateTeam: (teamId: string, partial: Partial<TeamState>, opts?: MutationOptions) => void;
  /** Add a task to the team */
  addTask: (teamId: string, task: TeamTaskState, opts?: MutationOptions) => void;
  /** Update a specific task */
  updateTask: (teamId: string, taskId: string, partial: Partial<TeamTaskState>) => void;
  /** Update a specific member's status */
  updateMember: (teamId: string, memberId: string, partial: Partial<TeamMemberState>) => void;
  /**
   * Replace a member's assembled UIMessagePart[] with the latest snapshot.
   * Called by the WS handler on `team:member-part` events (which carry the
   * fully-assembled parts from backend's readUIMessageStream loop) and by
   * the snapshot hydration path on cold-open.
   */
  replaceMemberParts: (teamId: string, memberId: string, parts: unknown[]) => void;
  /**
   * Select / clear which member the workspace panel should drill into.
   * Passing `undefined` returns the panel to the list-view fallback.
   */
  selectMember: (teamId: string, memberId: string | undefined) => void;
  /** Mark team as dissolved */
  dissolveTeam: (teamId: string) => void;
  /** Remove team from store (cleanup) */
  removeTeam: (teamId: string) => void;
}

type TeamStore = TeamStoreState & TeamStoreActions;

export const useTeamStore = create<TeamStore>((set) => ({
  teams: {},
  selectedMember: {},

  initTeam: (state, activityAt) =>
    set((s) => {
      // Preserve existing memberParts buffer if team is being re-initialized
      // (e.g. team_create card re-mounts) — losing in-flight parts on
      // re-init would erase the visible feed mid-stream.
      const existing = s.teams[state.teamId];
      return {
        teams: {
          ...s.teams,
          [state.teamId]: {
            ...state,
            memberParts: existing?.memberParts ?? {},
            // createdAt is anchored once and preserved across re-init (card
            // re-mounts) — losing it would reset the team's "running Xm" age.
            createdAt: existing?.createdAt ?? activityAt ?? Date.now(),
            // Prefer server-side timestamp (team_create output's createdAt)
            // over client mount time. Falls back to Date.now() for legacy
            // persisted outputs that pre-date the createdAt field.
            lastActivityAt: activityAt ?? Date.now(),
          },
        },
      };
    }),

  updateTeam: (teamId, partial, opts) =>
    set((s) => {
      const existing = s.teams[teamId];
      if (!existing) return s;
      // Priority for the bumped timestamp:
      //   1. partial.lastActivityAt — caller wants explicit value (e.g. cold-
      //      open hydration anchoring at server's team.completedAt)
      //   2. opts.silent — caller wants to preserve existing (hydration that
      //      isn't real activity)
      //   3. default — Date.now() (live mutation from WS / tool callback)
      const lastActivityAt = partial.lastActivityAt ?? (opts?.silent ? existing.lastActivityAt : Date.now());
      return {
        teams: { ...s.teams, [teamId]: { ...existing, ...partial, lastActivityAt } },
      };
    }),

  addTask: (teamId, task, opts) =>
    set((s) => {
      const existing = s.teams[teamId];
      if (!existing) return s;
      // Deduplicate by taskId
      const tasks = existing.tasks.some((t) => t.id === task.id)
        ? existing.tasks.map((t) => (t.id === task.id ? { ...t, ...task } : t))
        : [...existing.tasks, task];
      return {
        teams: {
          ...s.teams,
          [teamId]: {
            ...existing,
            tasks,
            lastActivityAt: opts?.silent ? existing.lastActivityAt : Date.now(),
          },
        },
      };
    }),

  updateTask: (teamId, taskId, partial) =>
    set((s) => {
      const existing = s.teams[teamId];
      if (!existing) return s;
      const tasks = existing.tasks.map((t) => (t.id === taskId ? { ...t, ...partial } : t));
      return {
        teams: { ...s.teams, [teamId]: { ...existing, tasks, lastActivityAt: Date.now() } },
      };
    }),

  updateMember: (teamId, memberId, partial) =>
    set((s) => {
      const existing = s.teams[teamId];
      if (!existing) return s;
      const members = existing.members.map((m) => (m.id === memberId ? { ...m, ...partial } : m));
      return {
        teams: { ...s.teams, [teamId]: { ...existing, members, lastActivityAt: Date.now() } },
      };
    }),

  replaceMemberParts: (teamId, memberId, parts) =>
    set((s) => {
      const existing = s.teams[teamId];
      if (!existing) return s;
      // Cheap dedup: backend throttle can re-send identical snapshots (e.g.
      // final flush matching the previous tick). Skip when length + tail
      // identity match — avoids spurious zustand subscriber notifications.
      const prev = existing.memberParts[memberId];
      if (prev && prev.length === parts.length && prev[prev.length - 1] === parts[parts.length - 1]) {
        return s;
      }
      return {
        teams: {
          ...s.teams,
          [teamId]: {
            ...existing,
            memberParts: { ...existing.memberParts, [memberId]: parts },
            lastActivityAt: Date.now(),
          },
        },
      };
    }),

  selectMember: (teamId, memberId) =>
    set((s) => ({
      selectedMember: { ...s.selectedMember, [teamId]: memberId },
    })),

  dissolveTeam: (teamId) => {
    set((s) => {
      const existing = s.teams[teamId];
      if (!existing) return s;
      return {
        teams: {
          ...s.teams,
          [teamId]: { ...existing, status: "completed", lastActivityAt: Date.now() },
        },
      };
    });
    // Auto-cleanup: remove from store after 5 minutes (retain for UI display briefly)
    setTimeout(
      () => {
        set((s) => {
          const { [teamId]: _, ...rest } = s.teams;
          const { [teamId]: _sel, ...restSel } = s.selectedMember;
          return { teams: rest, selectedMember: restSel };
        });
      },
      5 * 60 * 1000,
    );
  },

  removeTeam: (teamId) =>
    set((s) => {
      const { [teamId]: _, ...rest } = s.teams;
      const { [teamId]: _sel, ...restSel } = s.selectedMember;
      return { teams: rest, selectedMember: restSel };
    }),
}));

// ── Hooks ──

/** Get team state by ID (reactive) */
export function useTeamState(teamId: string | undefined): TeamState | undefined {
  return useTeamStore((s) => (teamId ? s.teams[teamId] : undefined));
}

/** Get the currently-selected member id for a team's drill-down view */
export function useSelectedMember(teamId: string | undefined): string | undefined {
  return useTeamStore((s) => (teamId ? s.selectedMember[teamId] : undefined));
}

/** Get all active teams */
export function useActiveTeams(): TeamState[] {
  return useTeamStore(useShallow((s) => Object.values(s.teams).filter((t) => t.status === "active")));
}

/**
 * All teams regardless of status. Use this to resolve a message sender's team
 * identity — a completed/aborted team's members are still the authors of their
 * past timeline messages, so identity lookup must NOT be gated on `active`
 * (that's what made finished members fall back to the generic "Agent" name).
 */
export function useAllTeams(): TeamState[] {
  return useTeamStore(useShallow((s) => Object.values(s.teams)));
}

/** Get store actions (stable references) */
export function useTeamActions() {
  return useTeamStore(
    useShallow((s) => ({
      initTeam: s.initTeam,
      updateTeam: s.updateTeam,
      addTask: s.addTask,
      updateTask: s.updateTask,
      updateMember: s.updateMember,
      replaceMemberParts: s.replaceMemberParts,
      selectMember: s.selectMember,
      dissolveTeam: s.dissolveTeam,
      removeTeam: s.removeTeam,
    })),
  );
}
