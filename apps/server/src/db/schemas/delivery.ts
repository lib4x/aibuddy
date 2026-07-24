import { bigint, index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";

import { user } from "./user";

// ============================================================================
// Deliverables — aggregation over the agent's `complete` tool.
//
// `host_id` is the sandbox id, polymorphic (task.id | chat_conversation.id) — no FK
// (mirrors team.task_id). Ownership rides on `user_id` for cascade + access checks.
// ============================================================================

/** One `complete` call — append-only delivery event. */
export const delivery = pgTable(
  "delivery",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    hostId: text("host_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    summary: text("summary").notNull(),
    /** Workspace-absolute paths shipped in this event (string[]). */
    paths: jsonb("paths").notNull(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("delivery_user_id_idx").on(t.userId)],
);

/** One delivered file — one row per (host_id, path), upserted in place ("keep only latest"). */
export const deliveryArtifact = pgTable(
  "delivery_artifact",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    hostId: text("host_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    /** FileStorage `path` for the materialized bytes; '' when the file was too large to copy. */
    storageKey: text("storage_key").notNull().default(""),
    storageType: varchar("storage_type", { length: 16 }).notNull().default(""),
    mediaType: varchar("media_type", { length: 255 }),
    size: bigint("size", { mode: "number" }).notNull().default(0),
    lastDeliveryId: uuid("last_delivery_id").notNull(),
    lastDeliveredAt: timestamp("last_delivered_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    // Upsert target — one artifact per (host, path).
    uniqueIndex("delivery_artifact_host_path_idx").on(t.hostId, t.path),
    // List scan — a user's deliverables, most-recent first.
    index("delivery_artifact_user_delivered_idx").on(t.userId, t.lastDeliveredAt),
  ],
);
