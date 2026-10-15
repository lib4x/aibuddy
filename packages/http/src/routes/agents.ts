import { Hono } from "hono";

import { ADMIN_RESOURCE_BINDINGS, createAgentSchema, permissionMatches, updateAgentSchema } from "@aibuddy/common";
import type { AgentPromptService, AgentService } from "@aibuddy/core";

import type { H } from "../h";
import type { AppEnv, GetUserRoles } from "../types";
import { createAgentPromptsRoute } from "./agent-prompts";

export interface AgentsRouteDeps {
  h: H;
  service: AgentService;
  /** Optional — platforms without prompt versioning (e.g. current desktop) omit
   * it; the nested /:agentId/prompts routes are then not mounted. */
  promptService?: AgentPromptService;
  /** Role lookup — an admin creates SYSTEM experts (owner null, shared) and may
   *  edit/delete any; everyone else owns what they make. Omitted → treated as
   *  non-admin (personal experts only). */
  getUserRoles?: GetUserRoles;
  getUserPermissions?: GetUserRoles;
}

export function createAgentsRoute({
  h,
  service,
  promptService,
  getUserRoles,
  getUserPermissions,
}: AgentsRouteDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  const isAdmin = async (userId: string, targetId?: string): Promise<boolean> => {
    if ((await getUserRoles?.(userId))?.includes("admin")) return true;
    if (!permissionMatches((await getUserPermissions?.(userId)) ?? [], ADMIN_RESOURCE_BINDINGS.agents.permission))
      return false;
    return targetId ? (await service.get(targetId)).ownerId === null : true;
  };

  // GET /api/agents — catalogue: system experts + the caller's own personal ones
  app.get(
    "/",
    h({ auth: true }, async ({ user }) => {
      return service.list(user.id);
    }),
  );

  // GET /api/agents/:id — get agent detail by ID or slug
  app.get(
    "/:id",
    h({ auth: true }, async ({ params }) => {
      return service.get(params.id);
    }),
  );

  // POST /api/agents — create an expert (any authenticated user; admins create
  // system experts, everyone else creates a personal one they own)
  app.post(
    "/",
    h({ auth: true, body: createAgentSchema, status: 201 }, async ({ user, body }) => {
      return service.create(user.id, await isAdmin(user.id), body);
    }),
  );

  // PATCH /api/agents/:id — update (owner or admin only; enforced in the service)
  app.patch(
    "/:id",
    h({ auth: true, body: updateAgentSchema }, async ({ user, params, body }) => {
      return service.update(user.id, await isAdmin(user.id, params.id), params.id, body);
    }),
  );

  // DELETE /api/agents/:id — delete (owner or admin only; enforced in the service)
  app.delete(
    "/:id",
    h({ auth: true }, async ({ user, params }) => {
      return service.remove(user.id, await isAdmin(user.id, params.id), params.id);
    }),
  );

  // Nested: /api/agents/:agentId/prompts (only when prompt versioning is available)
  if (promptService) {
    app.route("/:agentId/prompts", createAgentPromptsRoute({ h, service: promptService, isAdmin }));
  }

  return app;
}
