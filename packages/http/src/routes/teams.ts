import { Hono } from "hono";

import type { H } from "../h";
import type { AppEnv } from "../types";

/**
 * Teams route — historical / cold-open snapshot of an Agent Team.
 *
 * FRONTEND-facing (opening a past conversation / refresh). `getTeamSnapshot` is
 * injected so the team-services registry + DB access stay in the app; the
 * package holds only the route shape.
 */
export interface TeamsRouteDeps {
  h: H;
  getTeamSnapshot: (teamId: string) => Promise<unknown>;
}

export function createTeamsRoute({ h, getTeamSnapshot }: TeamsRouteDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // GET /api/teams/:teamId/snapshot — team row, members, tasks, per-member parts.
  app.get(
    "/:teamId/snapshot",
    h({ auth: true }, async ({ params }) => {
      return getTeamSnapshot(params.teamId);
    }),
  );

  return app;
}
