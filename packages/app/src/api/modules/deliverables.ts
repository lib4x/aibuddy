import type { ArtifactContent, Delivery, DeliveryArtifactListItem } from "@aibuddy/common";

import type { DeliverablesClient } from "../../contracts/deliverables.contract";
import { getAuthToken } from "../auth-token";
import type { RequestFn } from "../request";

export function createDeliverablesModule(request: RequestFn): DeliverablesClient {
  return {
    list: (hostId?: string) =>
      request<DeliveryArtifactListItem[]>(`/api/deliverables${hostId ? `?hostId=${encodeURIComponent(hostId)}` : ""}`),

    listDeliveries: (hostId: string) =>
      request<Delivery[]>(`/api/deliverables/deliveries?hostId=${encodeURIComponent(hostId)}`),

    readContent: (id: string) => request<ArtifactContent>(`/api/deliverables/${id}/content`),

    // Raw byte stream (not a Result envelope) — bypass `request` and fetch directly with auth.
    rawObjectUrl: async (id: string) => {
      const token = getAuthToken();
      const res = await fetch(`/api/deliverables/${id}/raw`, {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error(`deliverable fetch failed: ${res.status}`);
      return URL.createObjectURL(await res.blob());
    },
  };
}
