import { readFileSync, writeFile } from "node:fs";
import { totalmem } from "node:os";
import { monitorEventLoopDelay, type IntervalHistogram } from "node:perf_hooks";
import { getHeapStatistics } from "node:v8";

import type { ProcessMetrics, ProcessRole } from "@zapvol/common";

import { createLogger } from "@/lib/logger";
import { publishRuntimeMetrics } from "@/lib/runtime-registry";

const log = createLogger("runtime");

const NS_PER_MS = 1_000_000;

/**
 * A point-in-time read of this process's runtime health.
 *
 * Lag fields describe the window since the last heartbeat emit (which resets the
 * histogram), so they are a rolling ~intervalMs view rather than process
 * lifetime — one stall at boot must not pin `max` high forever.
 */
/**
 * The heartbeat's own log shape. Extends the subset that crosses the wire
 * (ProcessMetrics, in @zapvol/common) with fields useful only in logs, so the
 * API contract and the log line can't drift apart.
 */
export interface RuntimeMetrics extends ProcessMetrics {
  heapTotalMb: number;
  externalMb: number;
  eventLoopLagMeanMs: number;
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
  /**
   * Which process this is. When set, each tick also publishes the snapshot to
   * Redis so the API process can aggregate every process on every instance for
   * the monitoring page — a process can only read its own memory and loop.
   * Omit to keep the heartbeat log-only.
   */
  publishAs?: ProcessRole;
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
  const { livenessFile, publishAs } = options;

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
      containerLimitMb: CONTAINER_LIMIT_MB,
    };
  }

  collector = collect;

  function emit({ resetLagWindow = true } = {}): void {
    const metrics = collect();
    // Reset AFTER collecting so each heartbeat reports the lag distribution for
    // its own interval. On-demand reads via readRuntimeMetrics never reset.
    if (resetLagWindow) loopDelay.reset();

    log.info("runtime.heartbeat", { ...metrics });

    // Fire-and-forget: publishRuntimeMetrics swallows its own errors, and the
    // heartbeat must not become a reason the loop stalls or the process throws.
    if (publishAs) void publishRuntimeMetrics(publishAs, metrics);

    stampLiveness();
  }

  // Report once at start rather than waiting out the first interval. Without
  // this a restarted process is invisible to the monitoring page for a full
  // 30s — during a deploy, exactly when someone is watching to see it come
  // back. It also covers the worker's healthcheck file, which would otherwise
  // be missing for that same window.
  //
  // The lag window is NOT reset here: at t=0 the histogram has barely sampled,
  // so this report's lag figures are near-zero placeholders, and resetting
  // would truncate the first real interval too.
  emit({ resetLagWindow: false });

  const timer = setInterval(() => emit(), intervalMs);
  // Don't hold the process open during shutdown.
  if (typeof timer.unref === "function") timer.unref();

  return () => {
    clearInterval(timer);
    loopDelay.disable();
    collector = null;
  };
}

/**
 * The memory ceiling both processes actually share, read once.
 *
 * cgroup FIRST, and os.totalmem() only as a fallback — never the reverse. Inside
 * a container os.totalmem() reports the HOST's memory (measured: 16GB reported
 * inside a 512MB container), so preferring it would draw a budget bar an order
 * of magnitude too generous exactly where the limit is real and enforced.
 *
 * Falling back matters because the cgroup file is absent when nothing limits the
 * process — WSL and bare metal both — and there the machine's RAM genuinely is
 * the ceiling. Returning null there would leave the budget bar with no
 * denominator at all.
 */
function readMemoryCeilingMb(): number | null {
  try {
    const raw = readFileSync("/sys/fs/cgroup/memory.max", "utf8").trim();
    // "max" means the cgroup exists but imposes no limit — fall through.
    if (raw !== "max") {
      const bytes = Number(raw);
      if (Number.isFinite(bytes) && bytes > 0) return bytesToMb(bytes);
    }
  } catch {
    // No cgroup v2 (WSL, macOS, cgroup v1) — fall through.
  }
  return bytesToMb(totalmem());
}

// Read once: neither a cgroup limit nor installed RAM changes under a process.
const CONTAINER_LIMIT_MB = readMemoryCeilingMb();

function bytesToMb(bytes: number): number {
  return Math.round((bytes / 1024 / 1024) * 10) / 10;
}

function nsToMs(ns: number): number {
  // Empty histogram yields NaN — report 0 rather than a NaN log field.
  return Number.isFinite(ns) ? Math.round((ns / NS_PER_MS) * 10) / 10 : 0;
}
