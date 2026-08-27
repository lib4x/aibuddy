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
import type { MonitoringInstance, MonitoringSnapshot, QueueSnapshot } from "@aibuddy/common";

import { createLogger } from "@/lib/logger";
import { getQueues, QUEUE_CONCURRENCY, QUEUE_CONSUMER, QUEUE_DISPLAY_ORDER } from "@/lib/queues";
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

/**
 * Jobs finished in the minute currently in progress.
 *
 * `count - prevCount` alone is wrong once a queue goes quiet: BullMQ advances
 * prevCount only when a job finishes in a LATER minute, so after the last
 * completion the delta freezes at that minute's total and reports it forever
 * (measured: 12 jobs, then still 12 more than a minute later). Guarding on
 * prevTS makes an idle queue read 0 — which is the whole point of showing a
 * running minute at all.
 */
function partialMinute(metrics: { meta: { count: number; prevCount: number; prevTS: number } }): number {
  const sameMinute = Math.floor(metrics.meta.prevTS / 60_000) === Math.floor(Date.now() / 60_000);
  return sameMinute ? Math.max(0, metrics.meta.count - metrics.meta.prevCount) : 0;
}

async function collectQueues(
  instances: MonitoringInstance[],
): Promise<{ queues: QueueSnapshot[]; available: boolean }> {
  const queues = getQueues();
  if (!queues) return { queues: [], available: false };

  const snapshots = await Promise.all(
    QUEUE_DISPLAY_ORDER.map(async (name): Promise<QueueSnapshot> => {
      const queue = queues[name];
      // getJobCounts is O(1) per state; the two range reads fetch a single job
      // each. Both are cheap enough to sit behind the snapshot's 2s cache.
      // METRICS_WINDOW points is one read of a capped list, not a scan.
      const [counts, oldestWaiting, oldestActive, completedMetrics, failedMetrics, schedulerCount] = await Promise.all([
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
        // timestamp is when the job was ENQUEUED, which for a delayed job
        // includes the delay it was supposed to wait — nudge arms a debounce of
        // minutes, so counting that as queueing would raise a "waiting too long"
        // concern the moment it legitimately becomes runnable. Subtract it, and
        // report null rather than 0 for a job caught mid-transition so the UI can
        // tell "no data" from "just started".
        oldestWaitingMs: oldestWaiting[0]?.timestamp
          ? Math.max(0, now - oldestWaiting[0].timestamp - (oldestWaiting[0].delay ?? 0))
          : null,
        oldestActiveMs: oldestActive[0]?.processedOn ? now - oldestActive[0].processedOn : null,
        throughputPerMin: completedMetrics.data,
        failuresPerMin: failedMetrics.data,
        // BullMQ keeps the running minute in meta rather than the list; without
        // this the freshest data point is always missing.
        completedThisMinute: partialMinute(completedMetrics),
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

/**
 * Serves the admin monitoring snapshot — a cached, deduped read over the
 * heartbeat's process metrics and BullMQ's queue counters. No time-series store
 * and no new collection path: everything is derived from data that already exists.
 */
export interface MonitoringService {
  /**
   * Returns the current monitoring snapshot.
   *
   * CACHED for {@link CACHE_TTL_MS} and de-duped across concurrent callers, so N
   * open monitoring tabs collapse into one upstream read rather than N.
   */
  getSnapshot(): Promise<MonitoringSnapshot>;
}

export function createMonitoringService(): MonitoringService {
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
