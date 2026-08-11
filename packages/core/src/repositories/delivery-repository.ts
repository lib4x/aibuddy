/**
 * Delivery repository — durable persistence contract for the deliverables aggregation.
 *
 * Two grains persisted (see `@aibuddy/common` `Delivery` / `DeliveryArtifact`):
 *   - delivery       — append-only event, one row per `complete` call.
 *   - deliveryArtifact — one row per (hostId, path), upserted in place ("keep only latest").
 *
 * DB access only — byte materialization (FileStorage) is orchestrated in the service.
 * `hostId` is polymorphic (task.id | chat_conversation.id); no FK, integrity enforced above.
 */

import type { Delivery, DeliveryArtifact, DeliveryArtifactListItem } from "@aibuddy/common";

export interface DeliveryRepository {
  /** Append a delivery event. */
  insertDelivery(delivery: Delivery): Promise<void>;

  /** Find the current artifact row for a (hostId, path) — used to reuse its id on re-delivery. */
  findArtifactByPath(hostId: string, path: string): Promise<DeliveryArtifact | null>;

  /** Insert or overwrite the artifact row keyed by (hostId, path). */
  upsertArtifact(artifact: DeliveryArtifact): Promise<void>;

  /**
   * List a user's delivered artifacts, most-recent first. Omit `hostId` for the
   * cross-task view; pass it for the per-task work panel. `hostTitle` / `hostKind`
   * are resolved best-effort via LEFT JOINs on both the task and chat_conversation
   * tables (host_id is polymorphic) — COALESCE(task.title, chat.name), badged by
   * whichever matched.
   */
  listArtifacts(userId: string, hostId?: string): Promise<DeliveryArtifactListItem[]>;

  /** List a host's delivery events (for per-delivery grouping + summaries), most-recent first. */
  listDeliveries(userId: string, hostId: string): Promise<Delivery[]>;

  /** Fetch one artifact by id (ownership checked in the service before serving bytes). */
  getArtifact(id: string): Promise<DeliveryArtifact | null>;
}
