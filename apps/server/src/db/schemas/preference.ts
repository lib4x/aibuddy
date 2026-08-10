import { index, jsonb, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";

import type { Preferences } from "@aibuddy/common";

// ============================================================================
// Preference — append-only log of the operator's answer preferences.
//
// Polymorphic source so the same table serves every scope (user global / chat
// conversation / future task), keyed by (source_type, source_id):
//   - "user"         → global default; source_id = user id
//   - "conversation" → conversation override; source_id = conversation id
//   - "task"         → task override (future); source_id = task id
//
// Every save is an INSERT (never UPDATE/DELETE) → full adjustment history is
// preserved for observability. The "current" value for a source is the latest
// row by created_at. `user_id` is the revision's author (audit), distinct from
// the source. No FK — referential integrity is the service's job (project
// convention) and a log row outliving its source is acceptable.
// ============================================================================

export const preference = pgTable(
  "preference",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    sourceType: varchar("source_type", { length: 20 }).notNull(),
    sourceId: text("source_id").notNull(),
    preferences: jsonb("preferences").$type<Preferences>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("preference_source_idx").on(t.sourceType, t.sourceId, t.createdAt),
    index("preference_user_idx").on(t.userId, t.createdAt),
  ],
);
