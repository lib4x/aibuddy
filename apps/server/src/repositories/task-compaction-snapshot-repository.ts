import { asc, eq } from "drizzle-orm";

import type { SnapshotEntry, SnapshotRepository } from "@zapvol/backend";

import type { Database } from "@/db";
import { taskCompactionSnapshot } from "@/db/schemas";

/**
 * PG implementation of the v3 `SnapshotRepository` — the durable backing for
 * `createSnapshotStore`. Content-addressed key-value per task: `list` warms the store on each
 * turn's `load()`; `put` upserts by (task_id, key) so a part's monotonic escalation (shrink → drop)
 * overwrites its prior form. `entry` is JSONB, stored + read back verbatim (no mapper needed).
 */
export function createTaskCompactionSnapshotRepository(db: Database): SnapshotRepository {
  return {
    async list(taskId) {
      const rows = await db
        .select({ key: taskCompactionSnapshot.key, entry: taskCompactionSnapshot.entry })
        .from(taskCompactionSnapshot)
        .where(eq(taskCompactionSnapshot.taskId, taskId))
        .orderBy(asc(taskCompactionSnapshot.id));
      return rows.map((r) => ({ key: r.key, entry: r.entry as SnapshotEntry }));
    },

    async put(taskId, key, entry) {
      await db
        .insert(taskCompactionSnapshot)
        .values({ taskId, key, entry })
        // Store key (task_id, key) — monotonic escalation overwrites the prior form. Clear any admin
        // eval verdict: the content just changed, so a prior judgment of the old form is now stale.
        .onConflictDoUpdate({
          target: [taskCompactionSnapshot.taskId, taskCompactionSnapshot.key],
          set: { entry, evalVerdict: null },
        });
    },
  };
}
