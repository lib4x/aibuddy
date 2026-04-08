import { Hono } from "hono";

import { createAgentSchema, updateAgentSchema } from "@zapvol/common";
import { createAgentService } from "@zapvol/backend";

import { h } from "@/lib/h";
import { createLogger } from "@/lib/logger";
import type { AppEnv } from "@/lib/types";
import { db } from "@/db";
import { createAgentRepository } from "@/repositories/agent-repository";

import agentPromptRoute from "./agent-prompts";

const app = new Hono<AppEnv>();
const agentService = createAgentService(createAgentRepository(db), createLogger("agent"));

// GET /api/agents — list active agents (all authenticated users)
app.get(
  "/",
  h({ auth: true }, async () => {
    return agentService.list();
  }),
);

// GET /api/agents/:id — get agent detail by ID or slug
app.get(
  "/:id",
  h({ auth: true }, async ({ params }) => {
    return agentService.get(params.id);
  }),
);

// POST /api/agents — create agent (admin only)
app.post(
  "/",
  h({ auth: ["admin"], body: createAgentSchema, status: 201 }, async ({ body }) => {
    return agentService.create(body);
  }),
);

// PATCH /api/agents/:id — update agent config
app.patch(
  "/:id",
  h({ auth: true, body: updateAgentSchema }, async ({ params, body }) => {
    return agentService.update(params.id, body);
  }),
);

// DELETE /api/agents/:id — delete agent (admin only)
app.delete(
  "/:id",
  h({ auth: ["admin"] }, async ({ params }) => {
    return agentService.remove(params.id);
  }),
);

// Nested: /api/agents/:agentId/prompts
app.route("/:agentId/prompts", agentPromptRoute);

export default app;
