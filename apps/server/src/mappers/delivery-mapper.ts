import type { Delivery, DeliveryArtifact, DeliveryArtifactListItem } from "@aibuddy/common";

import type { delivery, deliveryArtifact } from "@/db/schemas";

type DeliveryArtifactRow = typeof deliveryArtifact.$inferSelect;
type DeliveryRow = typeof delivery.$inferSelect;

export function toDelivery(row: DeliveryRow): Delivery {
  return {
    id: row.id,
    hostId: row.hostId,
    userId: row.userId,
    summary: row.summary,
    paths: (row.paths as string[]) ?? [],
    deliveredAt: row.deliveredAt.getTime(),
  };
}

export function toDeliveryArtifact(row: DeliveryArtifactRow): DeliveryArtifact {
  return {
    id: row.id,
    hostId: row.hostId,
    userId: row.userId,
    path: row.path,
    storageKey: row.storageKey,
    storageType: row.storageType,
    mediaType: row.mediaType,
    size: row.size,
    lastDeliveryId: row.lastDeliveryId,
    lastDeliveredAt: row.lastDeliveredAt.getTime(),
  };
}

/**
 * The polymorphic host resolved from the two LEFT JOINs. `taskId` / `chatId` are non-null
 * when that table matched `hostId` (independent of whether a title is set) — they decide
 * `hostKind`. Title is COALESCE(task.title, chat.name).
 */
export interface DeliveryHostJoin {
  taskId: string | null;
  taskTitle: string | null;
  chatId: string | null;
  chatName: string | null;
}

export function toDeliveryArtifactListItem(
  row: DeliveryArtifactRow,
  host: DeliveryHostJoin,
  lastDeliverySummary: string | null,
): DeliveryArtifactListItem {
  const hostKind = host.taskId != null ? "task" : host.chatId != null ? "chat" : null;
  const hostTitle = host.taskTitle ?? host.chatName ?? null;
  return { ...toDeliveryArtifact(row), hostTitle, hostKind, lastDeliverySummary };
}
