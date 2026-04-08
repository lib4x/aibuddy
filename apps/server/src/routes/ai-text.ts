import { Hono } from "hono";

import { aiTextEvaluateSchema, aiTextSchema } from "@zapvol/common";
import { createAIService } from "@zapvol/backend";

import { h } from "@/lib/h";
import { createLogger } from "@/lib/logger";
import type { AppEnv } from "@/lib/types";
import { auth } from "@/auth";

const app = new Hono<AppEnv>();
const aiService = createAIService(createLogger("ai"));

// POST /api/ai/text — non-streaming
app.post(
  "/text",
  h({ auth: true, body: aiTextSchema }, async ({ body }) => {
    return aiService.execute(body);
  }),
);

// POST /api/ai/text/stream — streaming (SSE)
app.post("/text/stream", async (c) => {
  const session = await auth.api.getSession({ headers: c.req.raw.headers });
  if (!session) {
    return c.json({ error: "Unauthorized" }, 401);
  }

  const body = await c.req.json();
  const result = aiService.stream(body);
  return result.toTextStreamResponse();
});

// POST /api/ai/text/evaluate — streaming structured evaluation
app.post("/text/evaluate", async (c) => {
  const session = await auth.api.getSession({ headers: c.req.raw.headers });
  if (!session) {
    return c.json({ error: "Unauthorized" }, 401);
  }

  const body = aiTextEvaluateSchema.parse(await c.req.json());
  const result = aiService.evaluate(body);
  return result.toTextStreamResponse();
});

export default app;
