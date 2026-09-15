import { eq } from "drizzle-orm";

import type { FeaturedScenarioRepository } from "@aibuddy/core";

import type { Database } from "@/db";
import { featuredScenario } from "@/db/schemas";
import { toFeaturedScenario } from "@/mappers/featured-scenario-mapper";

export function createFeaturedScenarioRepository(db: Database): FeaturedScenarioRepository {
  return {
    async list() {
      const rows = await db.query.featuredScenario.findMany({
        where: eq(featuredScenario.isActive, true),
        orderBy: (s, { asc }) => asc(s.sortOrder),
      });
      return rows.map(toFeaturedScenario);
    },
  };
}
