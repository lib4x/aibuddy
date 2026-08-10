import { and, desc, eq, sql } from "drizzle-orm";

import type { Delivery, DeliveryArtifact } from "@aibuddy/common";
import type { DeliveryRepository } from "@aibuddy/backend";

import type { Database } from "@/db";
import { chatConversation, delivery, deliveryArtifact, task } from "@/db/schemas";
import { toDelivery, toDeliveryArtifact, toDeliveryArtifactListItem } from "@/mappers/delivery-mapper";

export function createDeliveryRepository(db: Database): DeliveryRepository {
  return {
    async insertDelivery(d: Delivery) {
      await db.insert(delivery).values({
        id: d.id,
        hostId: d.hostId,
        userId: d.userId,
        summary: d.summary,
        paths: d.paths,
        deliveredAt: new Date(d.deliveredAt),
      });
    },

    async findArtifactByPath(hostId, path) {
      const row = await db.query.deliveryArtifact.findFirst({
        where: and(eq(deliveryArtifact.hostId, hostId), eq(deliveryArtifact.path, path)),
      });
      return row ? toDeliveryArtifact(row) : null;
    },

    async upsertArtifact(a: DeliveryArtifact) {
      await db
        .insert(deliveryArtifact)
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
          lastDeliveredAt: new Date(a.lastDeliveredAt),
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
            lastDeliveredAt: new Date(a.lastDeliveredAt),
          },
        });
    },

    async listArtifacts(userId, hostId) {
      const rows = await db
        .select({
          artifact: deliveryArtifact,
          // host_id is polymorphic (task.id | chat_conversation.id); resolve title from whichever
          // matched. Selecting both ids (not just titles) lets us badge task vs. channel even when
          // the matched host has no title/name set.
          taskId: task.id,
          taskTitle: task.title,
          chatId: chatConversation.id,
          chatName: chatConversation.name,
          lastDeliverySummary: delivery.summary,
        })
        .from(deliveryArtifact)
        // host_id is text; cast the uuid ids to text so a non-uuid host never errors.
        .leftJoin(task, sql`${task.id}::text = ${deliveryArtifact.hostId}`)
        .leftJoin(chatConversation, sql`${chatConversation.id}::text = ${deliveryArtifact.hostId}`)
        // Summary of the delivery event that last shipped this file — powers the by-host cards.
        .leftJoin(delivery, eq(delivery.id, deliveryArtifact.lastDeliveryId))
        .where(
          hostId
            ? and(eq(deliveryArtifact.userId, userId), eq(deliveryArtifact.hostId, hostId))
            : eq(deliveryArtifact.userId, userId),
        )
        .orderBy(desc(deliveryArtifact.lastDeliveredAt));
      return rows.map((r) =>
        toDeliveryArtifactListItem(
          r.artifact,
          { taskId: r.taskId, taskTitle: r.taskTitle, chatId: r.chatId, chatName: r.chatName },
          r.lastDeliverySummary,
        ),
      );
    },

    async getArtifact(id) {
      const row = await db.query.deliveryArtifact.findFirst({
        where: eq(deliveryArtifact.id, id),
      });
      return row ? toDeliveryArtifact(row) : null;
    },

    async listDeliveries(userId, hostId) {
      const rows = await db.query.delivery.findMany({
        where: and(eq(delivery.userId, userId), eq(delivery.hostId, hostId)),
        orderBy: (t, { desc }) => desc(t.deliveredAt),
      });
      return rows.map(toDelivery);
    },
  };
}
