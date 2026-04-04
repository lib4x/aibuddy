import { Hono } from "hono";

import {
  createAgentPromptSchema,
  promptAISchema,
  publishAgentPromptSchema,
  updateAgentPromptSchema,
} from "@zapvol/common";

import { h } from "@/lib/h";
import type { AppEnv } from "@/lib/types";
import { auth } from "@/auth";
import { db } from "@/db";
import { createAgentPromptService } from "@/services/agent-prompt-service";
import { createAgentService } from "@/services/agent-service";
import { createPromptAIService } from "@/services/prompt-ai-service";

const app = new Hono<AppEnv>();
const promptService = createAgentPromptService(db);
const agentService = createAgentService(db);
const promptAI = createPromptAIService();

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

// POST /api/agents/:agentId/prompts/ai — AI-assisted prompt operations
app.post(
  "/ai",
  h({ auth: true, body: promptAISchema }, async ({ params, body }) => {
    const agent = await agentService.get(params.agentId);
    const ctx = {
      agentName: agent.name,
      agentDescription: agent.description,
      tools: (agent.tools as string[]) ?? [],
    };

    switch (body.action) {
      case "generate":
        return promptAI.generate(ctx, body.userGuidance);
      case "optimize":
        return promptAI.optimize(body.content ?? "", ctx, {
          evaluationContext: body.evaluationContext,
          userGuidance: body.userGuidance,
        });
      case "evaluate":
        return promptAI.evaluate(body.content ?? "", ctx);
    }
  }),
);

// POST /api/agents/:agentId/prompts/ai/evaluate-stream — streaming evaluation
app.post("/ai/evaluate-stream", async (c) => {
  const session = await auth.api.getSession({ headers: c.req.raw.headers });
  if (!session) {
    return c.json({ error: "Unauthorized" }, 401);
  }

  const body = await c.req.json();
  const content = body.content as string | undefined;
  if (!content?.trim()) {
    return c.json({ error: "content is required" }, 422);
  }

  const agentId = c.req.param("agentId")!;
  const agent = await agentService.get(agentId);
  const ctx = {
    agentName: agent.name,
    agentDescription: agent.description,
    tools: (agent.tools as string[]) ?? [],
  };

  const result = promptAI.evaluateStream(content, ctx);
  return result.toTextStreamResponse();
});

export default app;
