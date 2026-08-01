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
import type { MonitoringInstance, MonitoringSnapshot, QueueSnapshot } from "@zapvol/common";

import { createLogger } from "@/lib/logger";
import { QUEUE_CONCURRENCY, QUEUE_CONSUMER, QUEUE_DISPLAY_ORDER, getQueues } from "@/lib/queues";
import { countProcesses, listRuntimeInstances } from "@/lib/runtime-registry";

const log = createLogger("monitoring");

/** Shorter than the UI's refresh interval, so a manual refresh still feels live. */
const CACHE_TTL_MS = 2_000;

/** Minutes of history sent to the client — enough for a sparkline, not the full 24h BullMQ keeps. */
const METRICS_WINDOW = 60;

/** Queues that hold BullMQ JobSchedulers. See bullmq-scheduler.ts. */
const SCHEDULED_QUEUES = new Set<string>(["scheduling"]);

let cached: { at: number; snapshot: MonitoringSnapshot } | null = null;
/** De-dupes concurrent misses: N simultaneous requests do one upstream read, not N. */
let inFlight: Promise<MonitoringSnapshot> | null = null;

async function collectQueues(instances: MonitoringInstance[]): Promise<{ queues: QueueSnapshot[]; available: boolean }> {
  const queues = getQueues();
  if (!queues) return { queues: [], available: false };

  const snapshots = await Promise.all(
    QUEUE_DISPLAY_ORDER.map(async (name): Promise<QueueSnapshot> => {
      const queue = queues[name];
      // getJobCounts is O(1) per state; the two range reads fetch a single job
      // each. Both are cheap enough to sit behind the snapshot's 2s cache.
      // METRICS_WINDOW points is one read of a capped list, not a scan.
      const [counts, oldestWaiting, oldestActive, completedMetrics, failedMetrics, schedulerCount] =
        await Promise.all([
          queue.getJobCounts("active", "waiting", "delayed", "failed", "completed"),
          queue.getWaiting(0, 0),
          queue.getActive(0, 0),
          queue.getMetrics("completed", 0, METRICS_WINDOW - 1),
          queue.getMetrics("failed", 0, METRICS_WINDOW - 1),
          // Only where schedules actually live; elsewhere it is always 0 and the
          // extra call is noise.
          SCHEDULED_QUEUES.has(name) ? queue.getJobSchedulersCount() : Promise.resolve(null),
        ]);
      const perWorker = QUEUE_CONCURRENCY[name];
      const now = Date.now();
      return {
        name,
        concurrencyPerWorker: perWorker,
        // Multiplied by the count of whichever role consumes THIS queue — the
        // scheduling and nudge Workers run in the API process, not the worker.
        capacity: perWorker * countProcesses(instances, QUEUE_CONSUMER[name]),
        active: counts.active ?? 0,
        waiting: counts.waiting ?? 0,
        delayed: counts.delayed ?? 0,
        failed: counts.failed ?? 0,
        completed: counts.completed ?? 0,
        // timestamp is when the job was enqueued; processedOn when a worker
        // picked it up. Absent on a job mid-transition — report null, not 0,
        // so the UI can distinguish "no data" from "just started".
        oldestWaitingMs: oldestWaiting[0]?.timestamp ? now - oldestWaiting[0].timestamp : null,
        oldestActiveMs: oldestActive[0]?.processedOn ? now - oldestActive[0].processedOn : null,
        throughputPerMin: completedMetrics.data,
        failuresPerMin: failedMetrics.data,
        // BullMQ keeps the running minute in meta rather than the list; without
        // this the freshest data point is always missing.
        completedThisMinute: Math.max(0, completedMetrics.meta.count - completedMetrics.meta.prevCount),
        schedulerCount,
      };
    }),
  );

  return { queues: snapshots, available: true };
}

async function build(): Promise<MonitoringSnapshot> {
  const instances = await listRuntimeInstances();
  const { queues, available } = await collectQueues(instances);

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
