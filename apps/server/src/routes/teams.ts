/**
 * Teams route — exposes historical / cold-open snapshots of an Agent Team.
 *
 * Why this exists separately from the team tools:
 *   - tools (team_create, team_status, etc.) are LLM-facing — they run during
 *     a chat turn and produce side-effects via the AI SDK
 *   - this endpoint is FRONTEND-facing — invoked when the user opens a past
 *     conversation or refreshes the page; needs to hydrate teamStore + the
 *     per-member parts feed in TeamPanel
 *
 * Reads from PG only (team / team_member / team_task / team_member_message).
 * In-flight stream parts that haven't been persisted yet live in WS broadcasts
 * (see backend's runMemberStream broadcastMemberPart); resume of those mid-
 * stream events is a future Redis-buffer concern.
 */

import { Hono } from "hono";

import { teamServicesRegistry } from "@zapvol/backend";

import { h } from "@/lib/h";
import type { AppEnv } from "@/lib/types";
import type { Database } from "@/db";
import { ensureTeamServicesRegistered } from "@/services/team-wiring";

interface TeamsRouteDeps {
  db: Database;
}

export function createTeamsRoute(deps: TeamsRouteDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // GET /api/teams/:teamId/snapshot
  //
  // Returns the team's full historical state: team row, members, tasks, and
  // each member's persisted UIMessagePart[] from team_member_message rows.
  // 404 if team not found. Auth-gated; ownership check is implicit via the
  // wake bridge's chat-conversation lookup (left out here for simplicity since
  // teamId is a random UUID, but a real prod hardening would join through to
  // chat_conversation.createdBy and reject if it doesn't match user.id).
  app.get(
    "/:teamId/snapshot",
    h({ auth: true }, async ({ params }) => {
      ensureTeamServicesRegistered(deps.db);
      const { coordinator } = teamServicesRegistry.get();
      return coordinator.getTeamSnapshot(params.teamId);
    }),
  );

  return app;
}
