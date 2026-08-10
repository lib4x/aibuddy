/**
 * Cross-process runtime metrics exchange over Redis.
 *
 * Each process only knows its own memory and event-loop numbers, and there are
 * two per container (API + worker) times N instances. This is how the API
 * process that serves the monitoring page learns about all of them.
 *
 * The instance LIST is derived from these keys rather than tracked separately:
 * a key's TTL expiring is what makes an instance disappear, so a terminated
 * container drops off on its own and a rolling deploy shows up as new hosts
 * arriving. No service discovery, no cleanup job, nothing to get out of sync.
 *
 * TTL is deliberately several heartbeat intervals: one missed write must not
 * make an instance vanish, but a dead process must not linger either. Between
 * the last report and TTL expiry the reader marks the instance `stale` — see
 * MonitoringInstance.stale for why that is its own state and not "unhealthy".
 */
import { hostname } from "node:os";

import type { MonitoringInstance, ProcessMetrics, ProcessRole } from "@aibuddy/common";

import { createLogger } from "@/lib/logger";
import { getRedisClient } from "@/lib/redis";

const log = createLogger("runtime-registry");

const KEY_PREFIX = "aibuddy:runtime:";
/** Survives ~3 missed 30s heartbeats before an instance drops out of the list. */
const KEY_TTL_S = 100;
/** Older than this and the reader flags it stale — under TTL, so staleness is visible before disappearance. */
const STALE_AFTER_MS = 70_000;

interface StoredReport {
  host: string;
  role: ProcessRole;
  reportedAt: number;
  metrics: ProcessMetrics;
}

const HOST = hostname();

/**
 * Publishes this process's metrics. Failures are logged and swallowed — a
 * monitoring write must never take down the process it is observing.
 */
export async function publishRuntimeMetrics(role: ProcessRole, metrics: ProcessMetrics): Promise<void> {
  const redis = getRedisClient();
  if (!redis) return;

  const report: StoredReport = { host: HOST, role, reportedAt: Date.now(), metrics };
  try {
    await redis.set(`${KEY_PREFIX}${HOST}:${role}`, JSON.stringify(report), "EX", KEY_TTL_S);
  } catch (err) {
    log.warn("runtime.publish_failed", { role, error: err instanceof Error ? err.message : String(err) });
  }
}

/**
 * Every instance currently reporting, grouped by host.
 *
 * Uses SCAN rather than KEYS: KEYS blocks Redis for the whole keyspace walk, and
 * this runs on a page-refresh interval. Returns [] when Redis is absent.
 */
export async function listRuntimeInstances(): Promise<MonitoringInstance[]> {
  const redis = getRedisClient();
  if (!redis) return [];
  try {
    return await scanInstances(redis);
  } catch (err) {
    // A blip must not 500 the whole page: the snapshot separately reports
    // whether queues are available, so degrading to "no instances" keeps the
    // rest readable.
    log.warn("runtime.scan_failed", { error: err instanceof Error ? err.message : String(err) });
    return [];
  }
}

async function scanInstances(redis: NonNullable<ReturnType<typeof getRedisClient>>): Promise<MonitoringInstance[]> {
  const keys: string[] = [];
  let cursor = "0";
  do {
    const [next, batch] = await redis.scan(cursor, "MATCH", `${KEY_PREFIX}*`, "COUNT", 100);
    cursor = next;
    keys.push(...batch);
  } while (cursor !== "0");

  if (keys.length === 0) return [];

  const raw = await redis.mget(keys);
  const byHost = new Map<string, MonitoringInstance>();
  const now = Date.now();

  for (const entry of raw) {
    if (!entry) continue; // expired between SCAN and MGET
    let report: StoredReport;
    try {
      report = JSON.parse(entry) as StoredReport;
    } catch {
      continue; // a malformed key must not break the whole page
    }

    let instance = byHost.get(report.host);
    if (!instance) {
      instance = { host: report.host, processes: [], stale: true };
      byHost.set(report.host, instance);
    }
    instance.processes.push({
      role: report.role,
      metrics: report.metrics,
      reportedAt: new Date(report.reportedAt).toISOString(),
    });
    // Fresh if ANY process on the host reported recently — one wedged process
    // shouldn't hide the other's data behind a blanket "no data".
    if (now - report.reportedAt <= STALE_AFTER_MS) instance.stale = false;
  }

  return [...byHost.values()].sort((a, b) => a.host.localeCompare(b.host));
}

/**
 * Processes of a given role currently reporting — the multiplier for a queue's
 * per-process concurrency.
 *
 * Takes the role because not every queue is consumed by the worker: the
 * scheduling and nudge Workers run inside the API process.
 */
export function countProcesses(instances: MonitoringInstance[], role: ProcessRole): number {
  const cutoff = Date.now() - STALE_AFTER_MS;
  // Each process's OWN freshness, not the host's. `stale` is false when ANY
  // process on the host reported recently (deliberately, so one wedged process
  // doesn't hide the other's data) — but reusing it here counted a worker that
  // died 80s ago as live capacity, which inflates utilisation and suppresses the
  // backlog-exceeds-capacity concern exactly during a worker crash.
  return instances.filter((i) =>
    i.processes.some((p) => p.role === role && new Date(p.reportedAt).getTime() >= cutoff),
  ).length;
}
