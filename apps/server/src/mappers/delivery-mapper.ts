import type { Delivery, DeliveryArtifact, DeliveryArtifactListItem } from "@zapvol/common";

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

export function toDeliveryArtifactListItem(
  row: DeliveryArtifactRow,
  hostTitle: string | null,
  lastDeliverySummary: string | null,
): DeliveryArtifactListItem {
  return { ...toDeliveryArtifact(row), hostTitle, lastDeliverySummary };
}
