/**
 * Derives rates and trends from consecutive monitoring snapshots.
 *
 * A level answers "how much"; ops decisions need "which way". Whether heap sits
 * at 60% matters far less than whether it is climbing, and a backlog of 24 means
 * nothing until you know it was 3 a minute ago.
 *
 * Doing this in the browser is deliberate: the page already polls every few
 * seconds, so successive responses ARE a time series. Differencing them here
 * gives direction without a metrics store, a retention policy, or any new
 * server-side write path. The trade-off is that history starts at page load and
 * dies with it — fine for "is this getting worse right now", useless for "what
 * happened last night". When the latter is needed, that is the point to store
 * series properly rather than to grow this.
 */
import { useEffect, useRef } from "react";

import type { MonitoringSnapshot } from "@zapvol/common";

/** ~2.5 min at a 5s poll — long enough for a slope, short enough to stay current. */
const MAX_POINTS = 30;

export interface QueueTrend {
  /** Completed jobs per minute, from the change in the retained count. */
  throughputPerMin: number | null;
  /** Backlog change over the window: positive is growing. */
  backlogDelta: number | null;
}

export interface InstanceTrend {
  /** Heap MB per hour. A steady climb with no plateau is the shape of a leak. */
  heapMbPerHour: number | null;
}

export interface MonitoringTrends {
  queues: Record<string, QueueTrend>;
  instances: Record<string, InstanceTrend>;
  /** Points collected so far — below ~3 the derived values are noise. */
  samples: number;
}

interface Point {
  at: number;
  completed: Record<string, number>;
  waiting: Record<string, number>;
  heapUsed: Record<string, number>;
}

const EMPTY: MonitoringTrends = { queues: {}, instances: {}, samples: 0 };

function toPoint(s: MonitoringSnapshot): Point {
  const completed: Record<string, number> = {};
  const waiting: Record<string, number> = {};
  for (const q of s.queues) {
    completed[q.name] = q.completed;
    waiting[q.name] = q.waiting;
  }
  const heapUsed: Record<string, number> = {};
  for (const i of s.instances) {
    // Sum the host's processes: per-host pressure is what the cgroup enforces.
    heapUsed[i.host] = i.processes.reduce((sum, p) => sum + p.metrics.heapUsedMb, 0);
  }
  return { at: new Date(s.generatedAt).getTime(), completed, waiting, heapUsed };
}

export function useMonitoringTrend(snapshot: MonitoringSnapshot | undefined): MonitoringTrends {
  const points = useRef<Point[]>([]);

  useEffect(() => {
    if (!snapshot) return;
    const point = toPoint(snapshot);
    const last = points.current[points.current.length - 1];
    // The server caches ~2s, so polling can return the same snapshot twice.
    // Re-adding it would put a zero-length interval in the window.
    if (last && last.at === point.at) return;
    points.current = [...points.current, point].slice(-MAX_POINTS);
  }, [snapshot]);

  const window = points.current;
  if (window.length < 2) return EMPTY;

  const first = window[0];
  const last = window[window.length - 1];
  const minutes = (last.at - first.at) / 60_000;
  if (minutes <= 0) return EMPTY;

  const queues: Record<string, QueueTrend> = {};
  for (const name of Object.keys(last.completed)) {
    const completedDelta = last.completed[name] - (first.completed[name] ?? 0);
    queues[name] = {
      // Retention trims the completed set, so the count can fall. A negative
      // delta means jobs were evicted, not that work un-happened — report null
      // rather than a throughput that reads as negative.
      throughputPerMin: completedDelta >= 0 ? Math.round(completedDelta / minutes) : null,
      backlogDelta: last.waiting[name] - (first.waiting[name] ?? 0),
    };
  }

  const instances: Record<string, InstanceTrend> = {};
  for (const host of Object.keys(last.heapUsed)) {
    const before = first.heapUsed[host];
    if (before == null) continue; // joined mid-window; no baseline to compare
    instances[host] = { heapMbPerHour: Math.round(((last.heapUsed[host] - before) / minutes) * 60) };
  }

  return { queues, instances, samples: window.length };
}
