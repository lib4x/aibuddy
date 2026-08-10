import type { ArtifactContent, Delivery, DeliveryArtifactListItem } from "@aibuddy/common";

/**
 * Deliverables — the aggregation over the agent's `complete` tool. Bytes are served
 * from durable storage (materialized at delivery), so this works after the sandbox is gone.
 */
export interface DeliverablesClient {
  /** A user's delivered files. Omit `hostId` for the cross-task /deliverables view. */
  list(hostId?: string): Promise<DeliveryArtifactListItem[]>;
  /** A host's delivery events (per-delivery grouping + summaries in the task panel). */
  listDeliveries(hostId: string): Promise<Delivery[]>;
  /** Text content for preview (md / txt / code). Binary types use `rawObjectUrl`. */
  readContent(id: string): Promise<ArtifactContent>;
  /** Blob object URL for raw bytes (image preview / download href). Caller revokes when done. */
  rawObjectUrl(id: string): Promise<string>;
}
