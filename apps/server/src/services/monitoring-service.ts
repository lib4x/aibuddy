/**
 * Assembles the admin monitoring snapshot.
 *
 * Everything here is derived from data that already exists — the heartbeat's
 * process metrics (via Redis) and BullMQ's own counters — so there is no new
 * collection path and no time-series store. `getJobCounts()` is backed by
 * LLEN/ZCARD, i.e. O(1) per state rather than a scan of the jobs.
 *
 * The snapshot is CACHED. The page polls every few seconds and several admins
 * may watch at once; without this, N open tabs would multiply into N x (SCAN +
 * MGET + 6 x getJobCounts) against the same Redis, and the monitoring page
 * would become a load source of its own. One cached read serves them all.
 */
import type { MonitoringSnapshot, QueueSnapshot } from "@zapvol/common";

import { createLogger } from "@/lib/logger";
import { QUEUE_CONCURRENCY, QUEUE_DISPLAY_ORDER, getQueues } from "@/lib/queues";
import { countWorkers, listRuntimeInstances } from "@/lib/runtime-registry";

const log = createLogger("monitoring");

/** Shorter than the UI's refresh interval, so a manual refresh still feels live. */
const CACHE_TTL_MS = 2_000;

let cached: { at: number; snapshot: MonitoringSnapshot } | null = null;
/** De-dupes concurrent misses: N simultaneous requests do one upstream read, not N. */
let inFlight: Promise<MonitoringSnapshot> | null = null;

async function collectQueues(workerCount: number): Promise<{ queues: QueueSnapshot[]; available: boolean }> {
  const queues = getQueues();
  if (!queues) return { queues: [], available: false };

  const snapshots = await Promise.all(
    QUEUE_DISPLAY_ORDER.map(async (name): Promise<QueueSnapshot> => {
      const counts = await queues[name].getJobCounts("active", "waiting", "delayed", "failed", "completed");
      const perWorker = QUEUE_CONCURRENCY[name];
      return {
        name,
        concurrencyPerWorker: perWorker,
        // No reporting worker means no capacity to show. Falling back to
        // perWorker would claim capacity that nothing is there to serve.
        capacity: perWorker * workerCount,
        active: counts.active ?? 0,
        waiting: counts.waiting ?? 0,
        delayed: counts.delayed ?? 0,
        failed: counts.failed ?? 0,
        completed: counts.completed ?? 0,
      };
    }),
  );

  return { queues: snapshots, available: true };
}

async function build(): Promise<MonitoringSnapshot> {
  const instances = await listRuntimeInstances();
  const { queues, available } = await collectQueues(countWorkers(instances));

  return {
    generatedAt: new Date().toISOString(),
    instances,
    queues,
    queuesAvailable: available,
  };
}

export function createMonitoringService() {
  return {
    async getSnapshot(): Promise<MonitoringSnapshot> {
      if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.snapshot;
      if (inFlight) return inFlight;

      inFlight = build()
        .then((snapshot) => {
          cached = { at: Date.now(), snapshot };
          return snapshot;
        })
        .catch((err) => {
          log.error(
            "monitoring.snapshot_failed",
            { error: err instanceof Error ? err.message : String(err) },
            "Failed to build monitoring snapshot",
          );
          throw err;
        })
        .finally(() => {
          inFlight = null;
        });

      return inFlight;
    },
  };
}

export type MonitoringService = ReturnType<typeof createMonitoringService>;
