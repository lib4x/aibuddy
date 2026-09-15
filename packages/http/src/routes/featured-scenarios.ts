import { Hono } from "hono";

import type { FeaturedScenarioService } from "@aibuddy/core";

import type { H } from "../h";
import type { AppEnv } from "../types";

export interface FeaturedScenariosRouteDeps {
  h: H;
  service: FeaturedScenarioService;
}

/** Read-only "精选场景" row for the experts discovery page. */
export function createFeaturedScenariosRoute({ h, service }: FeaturedScenariosRouteDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // GET /api/featured-scenarios — active scenarios in display order
  app.get(
    "/",
    h({ auth: true }, async () => {
      return service.list();
    }),
  );

  return app;
}
