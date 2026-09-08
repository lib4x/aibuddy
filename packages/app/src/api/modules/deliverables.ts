import type { ArtifactContent, Delivery, DeliveryArtifactListItem } from "@aibuddy/common";

import type { DeliverablesClient } from "../../contracts/deliverables.contract";
import { getAuthToken } from "../auth-token";
import type { RequestFn } from "../request";

export function createDeliverablesModule(request: RequestFn, baseURL: string): DeliverablesClient {
  return {
    list: (hostId?: string) =>
      request<DeliveryArtifactListItem[]>(`/api/deliverables${hostId ? `?hostId=${encodeURIComponent(hostId)}` : ""}`),

    listDeliveries: (hostId: string) =>
      request<Delivery[]>(`/api/deliverables/deliveries?hostId=${encodeURIComponent(hostId)}`),

    readContent: (id: string) => request<ArtifactContent>(`/api/deliverables/${id}/content`),

    // Raw byte stream (not a Result envelope) — bypass `request` and fetch directly with auth.
    rawObjectUrl: async (id: string) => {
      const token = getAuthToken();
      // Raw byte stream bypasses `request`, so prefix the same base the api client uses
      // (prod web → API domain; desktop → loopback; dev → "" + Vite proxy).
      const res = await fetch(`${baseURL}/api/deliverables/${id}/raw`, {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error(`deliverable fetch failed: ${res.status}`);
      return URL.createObjectURL(await res.blob());
    },
  };
}
