import { asc, eq, sql } from "drizzle-orm";

import type { SnapshotEntry, SnapshotRepository } from "@aibuddy/compaction";

import type { DesktopDatabase } from "../db";
import { taskCompactionSnapshot } from "../db/schemas";

/**
 * SQLite implementation of `SnapshotRepository` — mirror of the PG store. `entry` is a
 * JSON-encoded SnapshotEntry (part | summary); `list` parses it back on each turn's `load()`, `put`
 * upserts by (task_id, key) so a part's monotonic escalation (shrink → drop) overwrites its form.
 */
export function createTaskCompactionSnapshotRepository(db: DesktopDatabase): SnapshotRepository {
  return {
    async list(taskId) {
      const rows = await db
        .select({ key: taskCompactionSnapshot.key, entry: taskCompactionSnapshot.entry })
        .from(taskCompactionSnapshot)
        .where(eq(taskCompactionSnapshot.taskId, taskId))
        .orderBy(asc(taskCompactionSnapshot.id))
        .all();
      return rows.map((r) => ({ key: r.key, entry: JSON.parse(r.entry) as SnapshotEntry }));
    },

    async put(taskId, key, entry) {
      await db
        .insert(taskCompactionSnapshot)
        .values({ taskId, key, entry: JSON.stringify(entry), createdAt: Date.now() })
        // Store key (task_id, key) — monotonic escalation overwrites the prior form.
        .onConflictDoUpdate({
          target: [taskCompactionSnapshot.taskId, taskCompactionSnapshot.key],
          set: { entry: JSON.stringify(entry) },
        });
    },

    async putMany(taskId, writes) {
      if (writes.length === 0) return;
      await db
        .insert(taskCompactionSnapshot)
        .values(writes.map(({ key, entry }) => ({ taskId, key, entry: JSON.stringify(entry), createdAt: Date.now() })))
        .onConflictDoUpdate({
          target: [taskCompactionSnapshot.taskId, taskCompactionSnapshot.key],
          set: { entry: sql`excluded.entry` },
        });
    },
  };
}
