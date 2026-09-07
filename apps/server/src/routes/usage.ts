import { Hono } from "hono";

import { usageSummaryQuerySchema } from "@aibuddy/common";

import { h } from "@/lib/h";
import type { AppEnv } from "@/lib/types";
import { db } from "@/db";
import { createModelUsageRepository } from "@/repositories/model-usage-repository";
import { createUsageService } from "@/services/usage-service";

const app = new Hono<AppEnv>();
const usageService = createUsageService(createModelUsageRepository(db));

// GET /api/usage/summary — token-activity summary (heatmap + stats) for the current user.
app.get(
  "/summary",
  h({ auth: true, query: usageSummaryQuerySchema }, async ({ user, query }) => {
    return usageService.getSummary(user.id, {
      days: query.days ? Number(query.days) : undefined,
      tz: query.tz,
    });
  }),
);

export default app;
