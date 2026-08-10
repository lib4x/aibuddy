import type { ArtifactContent, Delivery, DeliveryArtifactListItem } from "@aibuddy/common";
import type { DeliverablesClient } from "@aibuddy/app";

export function createDeliverablesClient(): DeliverablesClient {
  return {
    list: (hostId?: string): Promise<DeliveryArtifactListItem[]> => window.electron.invoke("deliverables:list", hostId),

    listDeliveries: (hostId: string): Promise<Delivery[]> => window.electron.invoke("deliverables:deliveries", hostId),

    readContent: (id: string): Promise<ArtifactContent> => window.electron.invoke("deliverables:content", id),

    // Main process returns base64 (IPC-safe); rebuild a blob object URL here.
    rawObjectUrl: async (id: string): Promise<string> => {
      const { base64, mediaType } = await window.electron.invoke("deliverables:raw", id);
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const blob = new Blob([bytes], { type: mediaType ?? "application/octet-stream" });
      return URL.createObjectURL(blob);
    },
  };
}
