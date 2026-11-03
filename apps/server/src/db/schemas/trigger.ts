import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import type { TriggerEvent } from "@aibuddy/common";

/** Each row is both a persisted event match and a durable delivery outbox entry. */
export const triggerOccurrence = pgTable(
  "trigger_occurrence",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    triggerId: text("trigger_id").notNull(),
    eventId: text("event_id").notNull(),
    handler: text("handler").notNull(),
    debounceKey: text("debounce_key"),
    event: jsonb("event").$type<TriggerEvent>().notNull(),
    dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
    status: text("status")
      .$type<"pending" | "running" | "completed" | "failed" | "superseded">()
      .notNull()
      .default("pending"),
    attempts: integer("attempts").notNull().default(0),
    leaseToken: uuid("lease_token"),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    checkpoint: jsonb("checkpoint").$type<unknown>(),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("trigger_occurrence_event_idx").on(t.triggerId, t.eventId),
    index("trigger_occurrence_due_idx").on(t.status, t.dueAt),
    index("trigger_occurrence_debounce_idx").on(t.debounceKey, t.status),
  ],
);
