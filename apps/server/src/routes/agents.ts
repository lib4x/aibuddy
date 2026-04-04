import { Hono } from "hono";

import { createAgentSchema, updateAgentSchema } from "@zapvol/common";

import { h } from "@/lib/h";
import type { AppEnv } from "@/lib/types";
import { db } from "@/db";
import { createAgentService } from "@/services/agent-service";

import agentPromptRoute from "./agent-prompts";

const app = new Hono<AppEnv>();
const agentService = createAgentService(db);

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
