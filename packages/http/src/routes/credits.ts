import { Hono } from "hono";

import { creditHistoryQuerySchema } from "@aibuddy/common";
import type { CreditService } from "@aibuddy/core";

import type { H } from "../h";
import type { AppEnv } from "../types";

export interface CreditsRouteDeps {
  h: H;
  service: CreditService;
}

export function createCreditsRoute({ h, service }: CreditsRouteDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // GET /api/credits/balance
  app.get(
    "/balance",
    h({ auth: true }, async ({ user }) => {
      return service.getBalance(user.id);
    }),
  );

  // GET /api/credits/history
  app.get(
    "/history",
    h({ auth: true, query: creditHistoryQuerySchema }, async ({ user, validQuery }) => {
      return service.getHistory(user.id, validQuery.page, validQuery.pageSize);
    }),
  );

  // GET /api/credits/subscription
  app.get(
    "/subscription",
    h({ auth: true }, async ({ user }) => {
      return service.getSubscription(user.id);
    }),
  );

  // GET /api/credits/summary — period consumption (consumed + remaining) from the ledger.
  app.get(
    "/summary",
    h({ auth: true }, async ({ user }) => {
      return service.getSummary(user.id);
    }),
  );

  return app;
}
