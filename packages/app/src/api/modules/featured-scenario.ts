import type { RequestFn } from "@/api/request";
import type { FeaturedScenarioClient } from "@/contracts/featured-scenario.contract";

export function createFeaturedScenarioModule(request: RequestFn): FeaturedScenarioClient {
  return {
    listFeaturedScenarios: () => request("/api/featured-scenarios"),
  };
}
