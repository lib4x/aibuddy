/**
 * Derives rates and trends from consecutive monitoring snapshots.
 *
 * A level answers "how much"; ops decisions need "which way". Whether heap sits
 * at 60% matters far less than whether it is climbing, and a backlog of 24 means
 * nothing until you know it was 3 a minute ago.
 *
 * Only what nothing server-side remembers: queue DEPTH and heap over time.
 * Throughput moved to BullMQ's own per-minute counters once metrics were
 * enabled — those count in Redis, survive a reload, and are unaffected by
 * retention trimming the completed set, all of which differencing cannot claim.
 *
 * What remains starts at page load and dies with it. Fine for "is this getting
 * worse right now"; the day "what happened last night" matters is the day to
 * store series properly rather than grow this.
 */
import { useEffect, useRef } from "react";

import type { MonitoringSnapshot } from "@aibuddy/common";

/** ~2.5 min at a 5s poll — long enough for a slope, short enough to stay current. */
const MAX_POINTS = 30;

export interface QueueTrend {
  /**
   * Backlog change over the window: positive is growing.
   *
   * Still derived here because BullMQ records finished jobs, not queue depth —
   * throughput now comes from its counters, but nothing server-side remembers
   * what `waiting` was a minute ago.
   */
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
  waiting: Record<string, number>;
  heapUsed: Record<string, number>;
}

const EMPTY: MonitoringTrends = { queues: {}, instances: {}, samples: 0 };

function toPoint(s: MonitoringSnapshot): Point {
  const waiting: Record<string, number> = {};
  for (const q of s.queues) waiting[q.name] = q.waiting;
  const heapUsed: Record<string, number> = {};
  for (const i of s.instances) {
    // Sum the host's processes: per-host pressure is what the cgroup enforces.
    heapUsed[i.host] = i.processes.reduce((sum, p) => sum + p.metrics.heapUsedMb, 0);
  }
  return { at: new Date(s.generatedAt).getTime(), waiting, heapUsed };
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
  for (const name of Object.keys(last.waiting)) {
    queues[name] = { backlogDelta: last.waiting[name] - (first.waiting[name] ?? 0) };
  }

  const instances: Record<string, InstanceTrend> = {};
  for (const host of Object.keys(last.heapUsed)) {
    const before = first.heapUsed[host];
    if (before == null) continue; // joined mid-window; no baseline to compare
    instances[host] = { heapMbPerHour: Math.round(((last.heapUsed[host] - before) / minutes) * 60) };
  }

  return { queues, instances, samples: window.length };
}
