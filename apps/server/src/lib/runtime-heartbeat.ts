import { writeFile } from "node:fs";
import { monitorEventLoopDelay, type IntervalHistogram } from "node:perf_hooks";
import { getHeapStatistics } from "node:v8";

import { createLogger } from "@/lib/logger";

const log = createLogger("runtime");

const NS_PER_MS = 1_000_000;

/**
 * A point-in-time read of this process's runtime health.
 *
 * Lag fields describe the window since the last heartbeat emit (which resets the
 * histogram), so they are a rolling ~intervalMs view rather than process
 * lifetime — one stall at boot must not pin `max` high forever.
 */
export interface RuntimeMetrics {
  rssMb: number;
  heapUsedMb: number;
  heapTotalMb: number;
  /** V8's hard ceiling, i.e. what --max-old-space-size actually resolved to. */
  heapLimitMb: number;
  externalMb: number;
  eventLoopLagMeanMs: number;
  eventLoopLagP99Ms: number;
  eventLoopLagMaxMs: number;
  activeResources: number;
  uptimeS: number;
}

let collector: (() => RuntimeMetrics) | null = null;

/**
 * Live metrics for the current process, or null before the heartbeat starts.
 *
 * Reading does NOT reset the lag histogram — only the heartbeat emit does, so
 * polling this cannot blind the periodic log. The heartbeat only runs in
 * production (or with RUNTIME_HEARTBEAT=true), which is why this can be null.
 */
export function readRuntimeMetrics(): RuntimeMetrics | null {
  return collector?.() ?? null;
}

export interface RuntimeHeartbeatOptions {
  /** Emit interval in ms. Default 30s. */
  intervalMs?: number;
  /**
   * When set, each tick writes the current epoch-ms to this file. A container
   * healthcheck reads its mtime to judge liveness — this is how the worker
   * (which has no HTTP endpoint) gets a healthcheck. The server omits it: its
   * `/health` probe already covers liveness.
   */
  livenessFile?: string;
}

/**
 * Periodic runtime-health signal: memory, event-loop lag, active resources.
 *
 * Liveness ("is it up") is answered by `/health`; this answers "is Node
 * degrading" — a monotonically rising heap is a leak, climbing event-loop lag
 * is a blocked loop, rising active resources is a handle leak. It rides the
 * existing pino → Loki pipeline as `runtime.heartbeat` (info level), so a single
 * LogQL `unwrap` charts the trend with no new infrastructure, and `prom-client`
 * can later expose the same signals as real time-series.
 *
 * Overhead is negligible: one `memoryUsage()` read per interval plus a libuv
 * C++ event-loop-delay histogram. Returns a stop function — call it in shutdown.
 */
export function startRuntimeHeartbeat(options: RuntimeHeartbeatOptions = {}): () => void {
  const intervalMs = options.intervalMs ?? 30_000;
  const { livenessFile } = options;

  // libuv-level event-loop delay histogram — a C++ timer, negligible overhead.
  const loopDelay: IntervalHistogram = monitorEventLoopDelay({ resolution: 20 });
  loopDelay.enable();

  function stampLiveness(): void {
    if (!livenessFile) return;
    // Best-effort: a full disk must never crash the loop or the process.
    writeFile(livenessFile, String(Date.now()), (err) => {
      if (err) log.warn("runtime.liveness_write_failed", { file: livenessFile, error: err.message });
    });
  }

  function collect(): RuntimeMetrics {
    const mem = process.memoryUsage();
    return {
      rssMb: bytesToMb(mem.rss),
      heapUsedMb: bytesToMb(mem.heapUsed),
      heapTotalMb: bytesToMb(mem.heapTotal),
      heapLimitMb: bytesToMb(getHeapStatistics().heap_size_limit),
      externalMb: bytesToMb(mem.external),
      // Histogram values are in nanoseconds.
      eventLoopLagMeanMs: nsToMs(loopDelay.mean),
      eventLoopLagP99Ms: nsToMs(loopDelay.percentile(99)),
      eventLoopLagMaxMs: nsToMs(loopDelay.max),
      activeResources: process.getActiveResourcesInfo().length,
      uptimeS: Math.round(process.uptime()),
    };
  }

  collector = collect;

  function emit(): void {
    const metrics = collect();
    // Reset AFTER collecting so each heartbeat reports the lag distribution for
    // its own interval. On-demand reads via readRuntimeMetrics never reset.
    loopDelay.reset();

    log.info("runtime.heartbeat", { ...metrics });

    stampLiveness();
  }

  // Stamp liveness immediately so the worker healthcheck has a fresh file before
  // the first interval tick (30s), rather than failing for the whole start window.
  stampLiveness();

  const timer = setInterval(emit, intervalMs);
  // Don't hold the process open during shutdown.
  if (typeof timer.unref === "function") timer.unref();

  return () => {
    clearInterval(timer);
    loopDelay.disable();
    collector = null;
  };
}

function bytesToMb(bytes: number): number {
  return Math.round((bytes / 1024 / 1024) * 10) / 10;
}

function nsToMs(ns: number): number {
  // Empty histogram yields NaN — report 0 rather than a NaN log field.
  return Number.isFinite(ns) ? Math.round((ns / NS_PER_MS) * 10) / 10 : 0;
}
