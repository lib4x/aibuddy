import { Hono } from "hono";

import {
  ADMIN_RESOURCE_BINDINGS,
  createAgentTeamSchema,
  permissionMatches,
  updateAgentTeamSchema,
} from "@aibuddy/common";
import type { AgentTeamService } from "@aibuddy/core";

import type { H } from "../h";
import type { AppEnv, GetUserRoles } from "../types";

export interface AgentTeamsRouteDeps {
  h: H;
  service: AgentTeamService;
  /** Role lookup — an admin creates SYSTEM teams (owner null, shared) and may
   *  edit/delete any; everyone else owns what they make. Omitted → non-admin. */
  getUserRoles?: GetUserRoles;
  getUserPermissions?: GetUserRoles;
}

/**
 * Agent-team ("专家团") catalogue + authoring. Summoning a team is a client-side
 * compose action (create channel + add members), so there is no summon endpoint —
 * just the catalogue reads and the owner/admin-gated write surface.
 */
export function createAgentTeamsRoute({
  h,
  service,
  getUserRoles,
  getUserPermissions,
}: AgentTeamsRouteDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  const isAdmin = async (userId: string, targetId?: string): Promise<boolean> => {
    if ((await getUserRoles?.(userId))?.includes("admin")) return true;
    if (!permissionMatches((await getUserPermissions?.(userId)) ?? [], ADMIN_RESOURCE_BINDINGS.agentTeams.permission))
      return false;
    return targetId ? (await service.get(targetId)).ownerId === null : true;
  };

  // GET /api/agent-teams — catalogue: system teams + the caller's own
  app.get(
    "/",
    h({ auth: true }, async ({ user }) => {
      return service.list(user.id);
    }),
  );

  // GET /api/agent-teams/:id — team detail (members resolved to agents) by id or slug
  app.get(
    "/:id",
    h({ auth: true }, async ({ params }) => {
      return service.get(params.id);
    }),
  );

  // POST /api/agent-teams — create (admins create system teams, everyone else personal)
  app.post(
    "/",
    h({ auth: true, body: createAgentTeamSchema, status: 201 }, async ({ user, body }) => {
      return service.create(user.id, await isAdmin(user.id), body);
    }),
  );

  // PATCH /api/agent-teams/:id — update (owner or admin only; enforced in the service)
  app.patch(
    "/:id",
    h({ auth: true, body: updateAgentTeamSchema }, async ({ user, params, body }) => {
      return service.update(user.id, await isAdmin(user.id, params.id), params.id, body);
    }),
  );

  // DELETE /api/agent-teams/:id — delete (owner or admin only; enforced in the service)
  app.delete(
    "/:id",
    h({ auth: true }, async ({ user, params }) => {
      return service.remove(user.id, await isAdmin(user.id, params.id), params.id);
    }),
  );

  return app;
}
