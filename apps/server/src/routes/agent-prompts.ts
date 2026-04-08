import { Hono } from "hono";

import { createAgentPromptSchema, publishAgentPromptSchema, updateAgentPromptSchema } from "@zapvol/common";
import { createAgentPromptService } from "@zapvol/backend";

import { h } from "@/lib/h";
import { createLogger } from "@/lib/logger";
import type { AppEnv } from "@/lib/types";
import { db } from "@/db";
import { createAgentPromptRepository } from "@/repositories/agent-prompt-repository";

const app = new Hono<AppEnv>();
const promptService = createAgentPromptService(createAgentPromptRepository(db), createLogger("agent-prompt"));

// GET /api/agents/:agentId/prompts — list all prompt versions
app.get(
  "/",
  h({ auth: true }, async ({ params }) => {
    return promptService.list(params.agentId);
  }),
);

// GET /api/agents/:agentId/prompts/:id — get a single prompt version
app.get(
  "/:id",
  h({ auth: true }, async ({ params }) => {
    return promptService.get(params.agentId, params.id);
  }),
);

// POST /api/agents/:agentId/prompts — create a new prompt version
app.post(
  "/",
  h({ auth: true, body: createAgentPromptSchema, status: 201 }, async ({ user, params, body }) => {
    return promptService.create(params.agentId, user.id, body);
  }),
);

// PATCH /api/agents/:agentId/prompts/:id — update score, note, or draft content
app.patch(
  "/:id",
  h({ auth: true, body: updateAgentPromptSchema }, async ({ params, body }) => {
    return promptService.update(params.agentId, params.id, body);
  }),
);

// POST /api/agents/:agentId/prompts/:id/publish — publish a draft
app.post(
  "/:id/publish",
  h({ auth: true, body: publishAgentPromptSchema }, async ({ params, body }) => {
    return promptService.publish(params.agentId, params.id, body.activate);
  }),
);

// POST /api/agents/:agentId/prompts/:id/activate — activate a published prompt
app.post(
  "/:id/activate",
  h({ auth: true }, async ({ params }) => {
    return promptService.activate(params.agentId, params.id);
  }),
);

// DELETE /api/agents/:agentId/prompts/:id — delete a prompt version
app.delete(
  "/:id",
  h({ auth: true }, async ({ params }) => {
    return promptService.remove(params.agentId, params.id);
  }),
);

export default app;
