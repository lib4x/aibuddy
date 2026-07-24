import { writeFile } from "node:fs";
import { monitorEventLoopDelay, type IntervalHistogram } from "node:perf_hooks";

import { createLogger } from "@/lib/logger";

const log = createLogger("runtime");

const NS_PER_MS = 1_000_000;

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

  function emit(): void {
    const mem = process.memoryUsage();
    // Histogram values are in nanoseconds; convert to ms, then reset so each
    // heartbeat reports the lag distribution for its own interval.
    const lagMeanMs = nsToMs(loopDelay.mean);
    const lagP99Ms = nsToMs(loopDelay.percentile(99));
    const lagMaxMs = nsToMs(loopDelay.max);
    loopDelay.reset();

    log.info("runtime.heartbeat", {
      rssMb: bytesToMb(mem.rss),
      heapUsedMb: bytesToMb(mem.heapUsed),
      heapTotalMb: bytesToMb(mem.heapTotal),
      externalMb: bytesToMb(mem.external),
      eventLoopLagMeanMs: lagMeanMs,
      eventLoopLagP99Ms: lagP99Ms,
      eventLoopLagMaxMs: lagMaxMs,
      activeResources: process.getActiveResourcesInfo().length,
      uptimeS: Math.round(process.uptime()),
    });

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
  };
}

function bytesToMb(bytes: number): number {
  return Math.round((bytes / 1024 / 1024) * 10) / 10;
}

function nsToMs(ns: number): number {
  // Empty histogram yields NaN — report 0 rather than a NaN log field.
  return Number.isFinite(ns) ? Math.round((ns / NS_PER_MS) * 10) / 10 : 0;
}
