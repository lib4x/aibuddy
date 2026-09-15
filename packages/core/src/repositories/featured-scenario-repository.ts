import type { FeaturedScenario } from "@aibuddy/common";

export interface FeaturedScenarioRepository {
  /** Active scenarios in display order (sortOrder asc). */
  list(): Promise<FeaturedScenario[]>;
}
