import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

// ============================================================================
// Deliverables — SQLite mirror of the PG delivery / delivery_artifact tables.
//
// `host_id` is polymorphic (task.id | chat_conversation.id); no FK. Ownership on user_id.
// `delivery_artifact` is upserted per (host_id, path) — "keep only latest".
// ============================================================================

export const delivery = sqliteTable(
  "delivery",
  {
    id: text("id").primaryKey(),
    hostId: text("host_id").notNull(),
    userId: text("user_id").notNull(),
    summary: text("summary").notNull(),
    /** JSON-encoded string[] of workspace-absolute paths shipped in this event. */
    paths: text("paths").notNull(),
    /** Epoch ms. */
    deliveredAt: integer("delivered_at").notNull(),
  },
  (t) => [index("delivery_user_id_idx").on(t.userId)],
);

export const deliveryArtifact = sqliteTable(
  "delivery_artifact",
  {
    id: text("id").primaryKey(),
    hostId: text("host_id").notNull(),
    userId: text("user_id").notNull(),
    path: text("path").notNull(),
    storageKey: text("storage_key").notNull().default(""),
    storageType: text("storage_type").notNull().default(""),
    mediaType: text("media_type"),
    size: integer("size").notNull().default(0),
    lastDeliveryId: text("last_delivery_id").notNull(),
    /** Epoch ms. */
    lastDeliveredAt: integer("last_delivered_at").notNull(),
  },
  (t) => [
    uniqueIndex("delivery_artifact_host_path_idx").on(t.hostId, t.path),
    index("delivery_artifact_user_delivered_idx").on(t.userId, t.lastDeliveredAt),
  ],
);
