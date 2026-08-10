import { Hono } from "hono";

import { createAgentPromptSchema, publishAgentPromptSchema, updateAgentPromptSchema } from "@aibuddy/common";
import type { AgentPromptService } from "@aibuddy/backend";

import type { H } from "../h";
import type { AppEnv } from "../types";

export interface AgentPromptsRouteDeps {
  h: H;
  service: AgentPromptService;
}

/** Mounted at /api/agents/:agentId/prompts by the agents route. */
export function createAgentPromptsRoute({ h, service }: AgentPromptsRouteDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // GET /api/agents/:agentId/prompts — list all prompt versions
  app.get(
    "/",
    h({ auth: true }, async ({ params }) => {
      return service.list(params.agentId);
    }),
  );

  // GET /api/agents/:agentId/prompts/:id — get a single prompt version
  app.get(
    "/:id",
    h({ auth: true }, async ({ params }) => {
      return service.get(params.agentId, params.id);
    }),
  );

  // POST /api/agents/:agentId/prompts — create a new prompt version
  app.post(
    "/",
    h({ auth: true, body: createAgentPromptSchema, status: 201 }, async ({ user, params, body }) => {
      return service.create(params.agentId, user.id, body);
    }),
  );

  // PATCH /api/agents/:agentId/prompts/:id — update score, note, or draft content
  app.patch(
    "/:id",
    h({ auth: true, body: updateAgentPromptSchema }, async ({ params, body }) => {
      return service.update(params.agentId, params.id, body);
    }),
  );

  // POST /api/agents/:agentId/prompts/:id/publish — publish a draft
  app.post(
    "/:id/publish",
    h({ auth: true, body: publishAgentPromptSchema }, async ({ params, body }) => {
      return service.publish(params.agentId, params.id, body.activate);
    }),
  );

  // POST /api/agents/:agentId/prompts/:id/activate — activate a published prompt
  app.post(
    "/:id/activate",
    h({ auth: true }, async ({ params }) => {
      return service.activate(params.agentId, params.id);
    }),
  );

  // DELETE /api/agents/:agentId/prompts/:id — delete a prompt version
  app.delete(
    "/:id",
    h({ auth: true }, async ({ params }) => {
      return service.remove(params.agentId, params.id);
    }),
  );

  return app;
}
