import type { FeaturedScenario } from "@aibuddy/common";

import type { FeaturedScenarioRepository } from "../../repositories/featured-scenario-repository";

export interface FeaturedScenarioService {
  /** Active scenarios in display order. Items are references (kind + slug); the
   *  client resolves them against the agent / team catalogues it already holds. */
  list(): Promise<FeaturedScenario[]>;
}

export function createFeaturedScenarioService(repo: FeaturedScenarioRepository): FeaturedScenarioService {
  return {
    async list(): Promise<FeaturedScenario[]> {
      return repo.list();
    },
  };
}
