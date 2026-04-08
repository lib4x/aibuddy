import { Hono } from "hono";

import { creditHistoryQuerySchema } from "@zapvol/common";
import { createCreditService } from "@zapvol/backend";

import { h } from "@/lib/h";
import { createLogger } from "@/lib/logger";
import type { AppEnv } from "@/lib/types";
import { db } from "@/db";
import { createCreditRepository } from "@/repositories/credit-repository";

const app = new Hono<AppEnv>();
const creditService = createCreditService(createCreditRepository(db), createLogger("credit"));

// GET /api/credits/balance
app.get(
  "/balance",
  h({ auth: true }, async ({ user }) => {
    return creditService.getBalance(user.id);
  }),
);

// GET /api/credits/history
app.get(
  "/history",
  h({ auth: true, query: creditHistoryQuerySchema }, async ({ user, validQuery }) => {
    return creditService.getHistory(user.id, validQuery.limit);
  }),
);

// GET /api/credits/subscription
app.get(
  "/subscription",
  h({ auth: true }, async ({ user }) => {
    return creditService.getSubscription(user.id);
  }),
);

export default app;
