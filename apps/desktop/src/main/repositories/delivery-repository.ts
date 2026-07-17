import { and, desc, eq } from "drizzle-orm";

import type { Delivery, DeliveryArtifact, DeliveryArtifactListItem } from "@zapvol/common";
import type { DeliveryRepository } from "@zapvol/backend";

import type { DesktopDatabase } from "../db";
import { delivery, deliveryArtifact, task } from "../db/schemas";

type ArtifactRow = typeof deliveryArtifact.$inferSelect;
type DeliveryRow = typeof delivery.$inferSelect;

function toDelivery(row: DeliveryRow): Delivery {
  return {
    id: row.id,
    hostId: row.hostId,
    userId: row.userId,
    summary: row.summary,
    paths: JSON.parse(row.paths) as string[],
    deliveredAt: row.deliveredAt,
  };
}

function toDeliveryArtifact(row: ArtifactRow): DeliveryArtifact {
  return {
    id: row.id,
    hostId: row.hostId,
    userId: row.userId,
    path: row.path,
    storageKey: row.storageKey,
    storageType: row.storageType,
    mediaType: row.mediaType ?? null,
    size: row.size,
    lastDeliveryId: row.lastDeliveryId,
    lastDeliveredAt: row.lastDeliveredAt,
  };
}

export function createDeliveryRepository(db: DesktopDatabase): DeliveryRepository {
  return {
    async insertDelivery(d: Delivery) {
      db.insert(delivery)
        .values({
          id: d.id,
          hostId: d.hostId,
          userId: d.userId,
          summary: d.summary,
          paths: JSON.stringify(d.paths),
          deliveredAt: d.deliveredAt,
        })
        .run();
    },

    async findArtifactByPath(hostId, path) {
      const row = db
        .select()
        .from(deliveryArtifact)
        .where(and(eq(deliveryArtifact.hostId, hostId), eq(deliveryArtifact.path, path)))
        .get();
      return row ? toDeliveryArtifact(row) : null;
    },

    async upsertArtifact(a: DeliveryArtifact) {
      db.insert(deliveryArtifact)
        .values({
          id: a.id,
          hostId: a.hostId,
          userId: a.userId,
          path: a.path,
          storageKey: a.storageKey,
          storageType: a.storageType,
          mediaType: a.mediaType,
          size: a.size,
          lastDeliveryId: a.lastDeliveryId,
          lastDeliveredAt: a.lastDeliveredAt,
        })
        .onConflictDoUpdate({
          target: [deliveryArtifact.hostId, deliveryArtifact.path],
          set: {
            userId: a.userId,
            storageKey: a.storageKey,
            storageType: a.storageType,
            mediaType: a.mediaType,
            size: a.size,
            lastDeliveryId: a.lastDeliveryId,
            lastDeliveredAt: a.lastDeliveredAt,
          },
        })
        .run();
    },

    async listArtifacts(userId, hostId): Promise<DeliveryArtifactListItem[]> {
      const rows = db
        .select({ artifact: deliveryArtifact, hostTitle: task.title, lastDeliverySummary: delivery.summary })
        .from(deliveryArtifact)
        // ids are text on both tables — direct equality (host_id may be a task or chat id).
        .leftJoin(task, eq(task.id, deliveryArtifact.hostId))
        // Summary of the delivery event that last shipped this file — powers the by-task cards.
        .leftJoin(delivery, eq(delivery.id, deliveryArtifact.lastDeliveryId))
        .where(
          hostId
            ? and(eq(deliveryArtifact.userId, userId), eq(deliveryArtifact.hostId, hostId))
            : eq(deliveryArtifact.userId, userId),
        )
        .orderBy(desc(deliveryArtifact.lastDeliveredAt))
        .all();
      return rows.map((r) => ({
        ...toDeliveryArtifact(r.artifact),
        hostTitle: r.hostTitle ?? null,
        lastDeliverySummary: r.lastDeliverySummary ?? null,
      }));
    },

    async getArtifact(id) {
      const row = db.select().from(deliveryArtifact).where(eq(deliveryArtifact.id, id)).get();
      return row ? toDeliveryArtifact(row) : null;
    },

    async listDeliveries(userId, hostId): Promise<Delivery[]> {
      return db
        .select()
        .from(delivery)
        .where(and(eq(delivery.userId, userId), eq(delivery.hostId, hostId)))
        .orderBy(desc(delivery.deliveredAt))
        .all()
        .map(toDelivery);
    },
  };
}
