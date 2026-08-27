import { and, asc, eq, sql } from "drizzle-orm";

import type { SnapshotEntry, SnapshotRepository } from "@aibuddy/compaction";

import type { Database } from "@/db";
import { taskCompactionSnapshot } from "@/db/schemas";

/**
 * PG `SnapshotRepository` — durable backing for `createSnapshotStore`, scoped to
 * one `sourceType` ("task" | "chat"). Content-addressed key-value per source:
 * `list` warms the store on each turn's `load()`; `put` upserts by
 * (source_type, source_id, key) so a part's monotonic escalation (shrink → drop)
 * overwrites its prior form. The repo interface passes the host id (sourceId) per
 * call; the factory binds the discriminator, so the engine stays source-agnostic.
 * `entry` is JSONB, stored + read back verbatim (no mapper needed).
 */
export function createCompactionSnapshotRepository(db: Database, sourceType: string): SnapshotRepository {
  return {
    async list(sourceId) {
      const rows = await db
        .select({ key: taskCompactionSnapshot.key, entry: taskCompactionSnapshot.entry })
        .from(taskCompactionSnapshot)
        .where(and(eq(taskCompactionSnapshot.sourceType, sourceType), eq(taskCompactionSnapshot.sourceId, sourceId)))
        .orderBy(asc(taskCompactionSnapshot.id));
      return rows.map((r) => ({ key: r.key, entry: r.entry as SnapshotEntry }));
    },

    async put(sourceId, key, entry) {
      await db
        .insert(taskCompactionSnapshot)
        .values({ sourceType, sourceId, key, entry })
        // Store key (source_type, source_id, key) — monotonic escalation overwrites the prior
        // form. Clear any admin eval verdict: content changed, so a prior judgment is now stale.
        .onConflictDoUpdate({
          target: [taskCompactionSnapshot.sourceType, taskCompactionSnapshot.sourceId, taskCompactionSnapshot.key],
          set: { entry, evalVerdict: null },
        });
    },

    async putMany(sourceId, writes) {
      if (writes.length === 0) return;
      await db
        .insert(taskCompactionSnapshot)
        .values(writes.map(({ key, entry }) => ({ sourceType, sourceId, key, entry })))
        .onConflictDoUpdate({
          target: [taskCompactionSnapshot.sourceType, taskCompactionSnapshot.sourceId, taskCompactionSnapshot.key],
          set: { entry: sql`excluded.entry`, evalVerdict: null },
        });
    },
  };
}
