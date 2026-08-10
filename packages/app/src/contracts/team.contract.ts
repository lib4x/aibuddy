/**
 * Team Client contract — frontend interface for historical team queries.
 *
 * Live team interactions go through the LLM-facing team tools (team_create,
 * team_status, ...), so this contract is read-only — used by chat UI to
 * hydrate teamStore when opening past conversations or after a page refresh.
 *
 * Method names match `apps/api/modules/team.ts` exactly (per project rule
 * in `.claude/rules/client.md`).
 */
import type { TeamSnapshot } from "@aibuddy/common";

export interface TeamClient {
  /**
   * GET /api/teams/:teamId/snapshot — full historical snapshot for hydration.
   */
  getSnapshot(teamId: string): Promise<TeamSnapshot>;
}
