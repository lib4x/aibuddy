import { Hono } from "hono";

import { createAgentSchema, updateAgentSchema } from "@aibuddy/common";
import type { AgentPromptService, AgentService } from "@aibuddy/backend";

import type { H } from "../h";
import type { AppEnv } from "../types";
import { createAgentPromptsRoute } from "./agent-prompts";

export interface AgentsRouteDeps {
  h: H;
  service: AgentService;
  /** Optional — platforms without prompt versioning (e.g. current desktop) omit
   * it; the nested /:agentId/prompts routes are then not mounted. */
  promptService?: AgentPromptService;
}

export function createAgentsRoute({ h, service, promptService }: AgentsRouteDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // GET /api/agents — list active agents (all authenticated users)
  app.get(
    "/",
    h({ auth: true }, async () => {
      return service.list();
    }),
  );

  // GET /api/agents/:id — get agent detail by ID or slug
  app.get(
    "/:id",
    h({ auth: true }, async ({ params }) => {
      return service.get(params.id);
    }),
  );

  // POST /api/agents — create agent (admin only)
  app.post(
    "/",
    h({ auth: ["admin"], body: createAgentSchema, status: 201 }, async ({ body }) => {
      return service.create(body);
    }),
  );

  // PATCH /api/agents/:id — update agent config
  app.patch(
    "/:id",
    h({ auth: true, body: updateAgentSchema }, async ({ params, body }) => {
      return service.update(params.id, body);
    }),
  );

  // DELETE /api/agents/:id — delete agent (admin only)
  app.delete(
    "/:id",
    h({ auth: ["admin"] }, async ({ params }) => {
      return service.remove(params.id);
    }),
  );

  // Nested: /api/agents/:agentId/prompts (only when prompt versioning is available)
  if (promptService) {
    app.route("/:agentId/prompts", createAgentPromptsRoute({ h, service: promptService }));
  }

  return app;
}
