-- v3 compaction — content-addressed snapshot store (durable backing for createSnapshotStore).
--
-- Additive only. One row per stored reduction, keyed by (task_id, key). `key` is a part
-- addressKey (t:/c:/p:) or a summary key (summary:<coverage>); `entry` jsonb holds the full
-- SnapshotEntry (PartSnapshot | SummarySnapshot), written verbatim + read back on load().
-- This is what makes v3's restore work ACROSS turns — store.load() re-reads all rows each turn.
--
-- Kept lean: no denormalized kind/token columns; those live inside `entry` (store-raw,
-- derive-on-read). Upsert on (task_id, key): monotonic escalation (shrink → drop) overwrites.

CREATE TABLE "task_compaction_snapshot" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "task_id" uuid NOT NULL REFERENCES "task"("id") ON DELETE CASCADE,
  "key" text NOT NULL,
  "entry" jsonb NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL
);--> statement-breakpoint

-- Store key — upsert lands here (ON CONFLICT DO UPDATE); also the list() scan key.
CREATE UNIQUE INDEX "task_compaction_snapshot_key_idx" ON "task_compaction_snapshot"
  USING btree ("task_id","key");
