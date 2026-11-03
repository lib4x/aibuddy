import { readFileSync, writeFile } from "node:fs";
import { totalmem } from "node:os";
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
interface RuntimeMetrics {
  rssMb: number;
  heapUsedMb: number;
  /** V8's ceiling — what --max-old-space-size resolved to. The denominator that makes heapUsedMb meaningful. */
  heapLimitMb: number;
  eventLoopLagP99Ms: number;
  /**
   * Worst lag in the reporting window. Percentiles cannot see occasional stalls
   * (one 800ms block is ~0.03% of a 60s window), so this is the field to alert on.
   */
  eventLoopLagMaxMs: number;
  activeResources: number;
  /**
   * Active handles by type. A count alone cannot distinguish healthy load from a
   * leak; the breakdown can — hundreds of TCPSocketWrap with flat traffic is a
   * socket leak, and nothing else in this payload would show it.
   */
  handleTypes: Record<string, number>;
  /**
   * V8's committed heap. heapUsed against heapTotal shows GC pressure that
   * heapUsed against the limit hides: a process can sit at 30% of its limit and
   * still be collecting constantly.
   */
  heapTotalMb: number;
  /**
   * Off-heap memory: Buffers, ArrayBuffers, native allocations.
   *
   * --max-old-space-size does NOT bound this, so it is invisible to every other
   * memory number here while still counting against the container limit — the
   * gap the deploy's memory budget explicitly worries about, given this server
   * streams AI responses and handles uploads.
   */
  externalMb: number;
  arrayBuffersMb: number;
  /** Share of one core used over the last reporting interval. */
  cpuPercent: number | null;
  /**
   * Contexts detached but not yet collected. Steadily rising is one of the few
   * unambiguous leak signals V8 exposes.
   */
  detachedContexts: number;
  uptimeS: number;
  /**
   * The container's cgroup memory ceiling — the budget BOTH processes share, and
   * the number the OOM killer actually enforces. Null outside a container (or on
   * a host without cgroup v2), where the physical memory is used as a fallback.
   */
  containerLimitMb: number | null;
  eventLoopLagMeanMs: number;
}

let lastCpu: NodeJS.CpuUsage | null = null;
let lastCpuAt: bigint | null = null;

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
    const heap = getHeapStatistics();

    // CPU over the interval since the last read, as a share of ONE core.
    // process.cpuUsage(prev) returns the delta directly; wall time is what turns
    // it into a rate. Null on the first call — there is no interval yet.
    const now = process.hrtime.bigint();
    const cpu = process.cpuUsage();
    let cpuPercent: number | null = null;
    if (lastCpu && lastCpuAt) {
      const elapsedUs = Number(now - lastCpuAt) / 1000;
      const usedUs = cpu.user - lastCpu.user + (cpu.system - lastCpu.system);
      if (elapsedUs > 0) cpuPercent = Math.round((usedUs / elapsedUs) * 1000) / 10;
    }
    lastCpu = cpu;
    lastCpuAt = now;

    const handleTypes: Record<string, number> = {};
    for (const kind of process.getActiveResourcesInfo()) {
      handleTypes[kind] = (handleTypes[kind] ?? 0) + 1;
    }

    return {
      rssMb: bytesToMb(mem.rss),
      heapUsedMb: bytesToMb(mem.heapUsed),
      heapTotalMb: bytesToMb(mem.heapTotal),
      heapLimitMb: bytesToMb(heap.heap_size_limit),
      externalMb: bytesToMb(mem.external),
      // Histogram values are in nanoseconds.
      eventLoopLagMeanMs: nsToMs(loopDelay.mean),
      eventLoopLagP99Ms: nsToMs(loopDelay.percentile(99)),
      eventLoopLagMaxMs: nsToMs(loopDelay.max),
      activeResources: Object.values(handleTypes).reduce((n, c) => n + c, 0),
      handleTypes,
      arrayBuffersMb: bytesToMb(mem.arrayBuffers),
      cpuPercent,
      detachedContexts: heap.number_of_detached_contexts,
      uptimeS: Math.round(process.uptime()),
      containerLimitMb: CONTAINER_LIMIT_MB,
    };
  }

  function emit({ resetLagWindow = true } = {}): void {
    const metrics = collect();
    // Reset AFTER collecting so each heartbeat reports the lag distribution for
    // its own interval.
    if (resetLagWindow) loopDelay.reset();

    log.info("runtime.heartbeat", { ...metrics });

    stampLiveness();
  }

  // Emit startup diagnostics and create the worker liveness file immediately.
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
