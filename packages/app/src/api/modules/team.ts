import type { TeamSnapshot } from "@aibuddy/common";

import type { RequestFn } from "../request";

/**
 * Team API module — historical / cold-open queries for team state.
 *
 * Live team interactions go through the LLM via the team tools (team_create,
 * team_status, etc.) so the frontend never POST/PATCH/DELETE a team directly.
 * This module is read-only: it exists so the chat UI can hydrate teamStore
 * when opening a past conversation or refreshing the page.
 */
export function createTeamModule(request: RequestFn) {
  return {
    /**
     * Fetch a full historical snapshot of a team: state + members + tasks +
     * each member's persisted UIMessagePart[] from team_member_message rows.
     * Backed by GET /api/teams/:teamId/snapshot.
     */
    getSnapshot: (teamId: string) => request<TeamSnapshot>(`/api/teams/${teamId}/snapshot`),
  };
}
