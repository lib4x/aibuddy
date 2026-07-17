import { useQuery } from "@tanstack/react-query";

import { useDeliverablesClient } from "@/context/service-context";

/** A user's delivered files. Pass `hostId` for a single task's deliverables (work panel). */
export function useDeliverables(hostId?: string) {
  const deliverables = useDeliverablesClient();
  return useQuery({
    queryKey: ["deliverables", "list", hostId ?? "all"],
    queryFn: () => deliverables.list(hostId),
  });
}

/** A host's delivery events (per-delivery grouping + summaries). Task-scoped. */
export function useDeliveries(hostId: string | undefined) {
  const deliverables = useDeliverablesClient();
  return useQuery({
    queryKey: ["deliverables", "events", hostId ?? ""],
    queryFn: () => deliverables.listDeliveries(hostId as string),
    enabled: Boolean(hostId),
  });
}

/** Text content of one deliverable (md / txt / code preview). */
export function useDeliverableContent(id: string | null) {
  const deliverables = useDeliverablesClient();
  return useQuery({
    queryKey: ["deliverables", "content", id],
    queryFn: () => deliverables.readContent(id as string),
    enabled: Boolean(id),
  });
}
