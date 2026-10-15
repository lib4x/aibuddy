import { Hono } from "hono";

import { createAgentPromptSchema, publishAgentPromptSchema, updateAgentPromptSchema } from "@aibuddy/common";
import type { AgentPromptService } from "@aibuddy/core";

import type { H } from "../h";
import type { AppEnv } from "../types";

export interface AgentPromptsRouteDeps {
  h: H;
  service: AgentPromptService;
  /** Same admin check the parent agents route uses — owner-or-admin is enforced in the service. */
  isAdmin: (userId: string, targetId?: string) => Promise<boolean>;
}

/** Mounted at /api/agents/:agentId/prompts by the agents route. Owner or admin only (enforced in the service). */
export function createAgentPromptsRoute({ h, service, isAdmin }: AgentPromptsRouteDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // GET /api/agents/:agentId/prompts — list all prompt versions
  app.get(
    "/",
    h({ auth: true }, async ({ user, params }) => {
      return service.list(user.id, await isAdmin(user.id, params.agentId), params.agentId);
    }),
  );

  // GET /api/agents/:agentId/prompts/:id — get a single prompt version
  app.get(
    "/:id",
    h({ auth: true }, async ({ user, params }) => {
      return service.get(user.id, await isAdmin(user.id, params.agentId), params.agentId, params.id);
    }),
  );

  // POST /api/agents/:agentId/prompts — create a new prompt version
  app.post(
    "/",
    h({ auth: true, body: createAgentPromptSchema, status: 201 }, async ({ user, params, body }) => {
      return service.create(user.id, await isAdmin(user.id, params.agentId), params.agentId, body);
    }),
  );

  // PATCH /api/agents/:agentId/prompts/:id — update score, note, or draft content
  app.patch(
    "/:id",
    h({ auth: true, body: updateAgentPromptSchema }, async ({ user, params, body }) => {
      return service.update(user.id, await isAdmin(user.id, params.agentId), params.agentId, params.id, body);
    }),
  );

  // POST /api/agents/:agentId/prompts/:id/publish — publish a draft
  app.post(
    "/:id/publish",
    h({ auth: true, body: publishAgentPromptSchema }, async ({ user, params, body }) => {
      return service.publish(user.id, await isAdmin(user.id, params.agentId), params.agentId, params.id, body.activate);
    }),
  );

  // POST /api/agents/:agentId/prompts/:id/activate — activate a published prompt
  app.post(
    "/:id/activate",
    h({ auth: true }, async ({ user, params }) => {
      return service.activate(user.id, await isAdmin(user.id, params.agentId), params.agentId, params.id);
    }),
  );

  // DELETE /api/agents/:agentId/prompts/:id — delete a prompt version
  app.delete(
    "/:id",
    h({ auth: true }, async ({ user, params }) => {
      return service.remove(user.id, await isAdmin(user.id, params.agentId), params.agentId, params.id);
    }),
  );

  return app;
}
