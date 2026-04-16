/**
 * Team State Store — Zustand store for live Agent Team state.
 *
 * Keyed by teamId. Updated from multiple sources:
 * - spawn_team tool output (initial state)
 * - create_team_task / dissolve_team tool outputs (action side-effects)
 * - team_status tool output (full refresh)
 * - DataPartEvent.TOOL_STREAM with kind:"team" (backend push)
 *
 * Read by spawn_team's live card component to render real-time state.
 */

import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";

// ── Types (client-side view, simplified from common types) ──

export interface TeamMemberState {
  id: string;
  name: string;
  agentType: string;
  status: "idle" | "running" | "completed" | "error";
}

export interface TeamTaskState {
  id: string;
  title: string;
  status: "pending" | "blocked" | "claimable" | "in_progress" | "completed";
  assignedTo?: string;
  resultSummary?: string;
}

export interface TeamState {
  teamId: string;
  name: string;
  status: "active" | "completed" | "aborted";
  members: TeamMemberState[];
  tasks: TeamTaskState[];
  pendingMessages: number;
  /** The spawn_team toolCallId — used to route TOOL_STREAM events */
  spawnToolCallId?: string;
}

// ── Store ──

interface TeamStoreState {
  teams: Record<string, TeamState>;
}

interface TeamStoreActions {
  /** Initialize a team (from spawn_team output) */
  initTeam: (state: TeamState) => void;
  /** Full state refresh (from team_status output or backend push) */
  updateTeam: (teamId: string, partial: Partial<TeamState>) => void;
  /** Add a task to the team */
  addTask: (teamId: string, task: TeamTaskState) => void;
  /** Update a specific task */
  updateTask: (teamId: string, taskId: string, partial: Partial<TeamTaskState>) => void;
  /** Update a specific member's status */
  updateMember: (teamId: string, memberId: string, partial: Partial<TeamMemberState>) => void;
  /** Mark team as dissolved */
  dissolveTeam: (teamId: string) => void;
  /** Remove team from store (cleanup) */
  removeTeam: (teamId: string) => void;
}

type TeamStore = TeamStoreState & TeamStoreActions;

export const useTeamStore = create<TeamStore>((set) => ({
  teams: {},

  initTeam: (state) =>
    set((s) => ({
      teams: { ...s.teams, [state.teamId]: state },
    })),

  updateTeam: (teamId, partial) =>
    set((s) => {
      const existing = s.teams[teamId];
      if (!existing) return s;
      return {
        teams: { ...s.teams, [teamId]: { ...existing, ...partial } },
      };
    }),

  addTask: (teamId, task) =>
    set((s) => {
      const existing = s.teams[teamId];
      if (!existing) return s;
      // Deduplicate by taskId
      const tasks = existing.tasks.some((t) => t.id === task.id)
        ? existing.tasks.map((t) => (t.id === task.id ? { ...t, ...task } : t))
        : [...existing.tasks, task];
      return {
        teams: { ...s.teams, [teamId]: { ...existing, tasks } },
      };
    }),

  updateTask: (teamId, taskId, partial) =>
    set((s) => {
      const existing = s.teams[teamId];
      if (!existing) return s;
      const tasks = existing.tasks.map((t) => (t.id === taskId ? { ...t, ...partial } : t));
      return {
        teams: { ...s.teams, [teamId]: { ...existing, tasks } },
      };
    }),

  updateMember: (teamId, memberId, partial) =>
    set((s) => {
      const existing = s.teams[teamId];
      if (!existing) return s;
      const members = existing.members.map((m) => (m.id === memberId ? { ...m, ...partial } : m));
      return {
        teams: { ...s.teams, [teamId]: { ...existing, members } },
      };
    }),

  dissolveTeam: (teamId) => {
    set((s) => {
      const existing = s.teams[teamId];
      if (!existing) return s;
      return {
        teams: {
          ...s.teams,
          [teamId]: { ...existing, status: "completed" },
        },
      };
    });
    // Auto-cleanup: remove from store after 5 minutes (retain for UI display briefly)
    setTimeout(
      () => {
        set((s) => {
          const { [teamId]: _, ...rest } = s.teams;
          return { teams: rest };
        });
      },
      5 * 60 * 1000,
    );
  },

  removeTeam: (teamId) =>
    set((s) => {
      const { [teamId]: _, ...rest } = s.teams;
      return { teams: rest };
    }),
}));

// ── Hooks ──

/** Get team state by ID (reactive) */
export function useTeamState(teamId: string | undefined): TeamState | undefined {
  return useTeamStore((s) => (teamId ? s.teams[teamId] : undefined));
}

/** Get all active teams */
export function useActiveTeams(): TeamState[] {
  return useTeamStore(useShallow((s) => Object.values(s.teams).filter((t) => t.status === "active")));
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
      dissolveTeam: s.dissolveTeam,
      removeTeam: s.removeTeam,
    })),
  );
}
