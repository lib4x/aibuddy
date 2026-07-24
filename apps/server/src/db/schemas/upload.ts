import { relations } from "drizzle-orm";
import { index, integer, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";

import { task, taskMessage } from "./task";
import { user } from "./user";

// ============================================================================
// Upload
// ============================================================================

export const upload = pgTable(
  "upload",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    path: varchar("path", { length: 512 }).notNull(),
    filename: varchar("filename", { length: 255 }).notNull(),
    mediaType: varchar("media_type", { length: 128 }),
    sizeBytes: integer("size_bytes"),
    url: varchar("url", { length: 1024 }),
    storageType: varchar("storage_type", { length: 32 }).default("sandbox").notNull(),
    bucket: varchar("bucket", { length: 128 }),
    taskId: uuid("task_id").references(() => task.id, { onDelete: "set null" }),
    messageId: uuid("message_id").references(() => taskMessage.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("upload_user_id_idx").on(t.userId),
    index("upload_path_idx").on(t.path),
    index("upload_task_id_idx").on(t.taskId),
    index("upload_created_at_idx").on(t.createdAt),
    uniqueIndex("upload_user_path_idx").on(t.userId, t.path),
  ],
);

// ============================================================================
// Relations
// ============================================================================

export const uploadRelations = relations(upload, ({ one }) => ({
  user: one(user, { fields: [upload.userId], references: [user.id] }),
  task: one(task, { fields: [upload.taskId], references: [task.id] }),
  message: one(taskMessage, { fields: [upload.messageId], references: [taskMessage.id] }),
}));
