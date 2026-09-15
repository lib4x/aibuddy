import type { FeaturedScenario } from "@aibuddy/common";

export interface FeaturedScenarioClient {
  listFeaturedScenarios(): Promise<FeaturedScenario[]>;
}
