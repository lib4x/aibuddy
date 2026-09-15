import { useQuery } from "@tanstack/react-query";

import { useFeaturedScenarioClientOptional } from "../../context/service-context";

/** 精选场景 row. Web-only (desktop omits the route) → query stays disabled there
 *  and the section is simply not rendered. */
export function useFeaturedScenarioList() {
  const client = useFeaturedScenarioClientOptional();
  return useQuery({
    queryKey: ["featuredScenario", "list"],
    queryFn: () => client!.listFeaturedScenarios(),
    enabled: Boolean(client),
  });
}
