/**
 * Event-loop lag monitoring.
 *
 * The one metric that answers "can this process still accept requests?". Node
 * runs all JS on a single thread, so a request only waits when something else is
 * occupying that thread synchronously. Lag is that wait, measured directly.
 *
 * Why it matters here: this workload is IO-bound (agent runs await LLM tokens,
 * DB, tools), which does NOT produce lag — an awaited fetch yields the thread.
 * Lag means the opposite: something synchronous got in, and every in-flight HTTP
 * / SSE / WebSocket connection paid for it. Without this you cannot tell a
 * saturated process from a slow upstream; both look like "requests are slow".
 *
 * `monitorEventLoopDelay` is a libuv-level histogram — sampling happens in C++,
 * so observing costs nothing measurable on the JS thread.
 *
 * Reading the numbers: p50 stays near `resolution` on a healthy process. p99 in
 * the tens of ms means synchronous work is landing; hundreds means requests are
 * visibly stalling. Compare across deploys rather than chasing an absolute.
 */
import { monitorEventLoopDelay, type IntervalHistogram } from "node:perf_hooks";

import { createLogger } from "./logger";

const log = createLogger("event-loop");

const RESOLUTION_MS = 20;
const DEFAULT_REPORT_INTERVAL_MS = 60_000;

/**
 * `max` above this is reported at warn instead of debug.
 *
 * Deliberately keyed on max, not p99. Percentiles cannot see occasional stalls:
 * a 60s window holds ~3000 samples, so one 800ms block is 0.03% of them and
 * leaves p99 untouched (measured: p99 21.6ms before and after an 800ms block,
 * while max went to 804.8ms). p99 only moves once blocking is *sustained*, by
 * which point it is long past being news. max is the sensitive signal; p99 is
 * still reported because it distinguishes "one bad stall" from "always busy".
 *
 * Prod runs at LOG_LEVEL=info, so a debug-only report is invisible exactly where
 * it matters — and the worker has no HTTP endpoint, making the log its only
 * channel. Warn-on-threshold keeps the steady state quiet without hiding it.
 * A healthy max sits near RESOLUTION_MS; 200ms is a stall a user would feel.
 */
const WARN_MAX_MS = 200;

let histogram: IntervalHistogram | null = null;

export interface EventLoopLag {
  /** Median lag (ms). Sits near RESOLUTION_MS when the loop is healthy. */
  p50: number;
  p99: number;
  max: number;
}

const toMs = (nanoseconds: number): number => Math.round(nanoseconds / 1e5) / 10;

/**
 * Lag for the current window, or null before `startEventLoopMonitor` runs.
 *
 * The window is reset on every periodic report, so this describes recent
 * behaviour rather than the process's whole history — a probe should answer
 * "is it blocked now", not "was it ever blocked". Scrape faster than the report
 * interval if you want spikes to be reliably visible here as well as in logs.
 */
export function readEventLoopLag(): EventLoopLag | null {
  if (!histogram) return null;
  return {
    p50: toMs(histogram.percentile(50)),
    p99: toMs(histogram.percentile(99)),
    max: toMs(histogram.max),
  };
}

/**
 * Starts sampling and logs percentiles periodically. Idempotent — a second call
 * is ignored, so importing this from both entrypoints is safe.
 *
 * The periodic log is `unref`'d: it must never be the reason the process stays
 * alive during shutdown.
 */
export function startEventLoopMonitor(reportIntervalMs = DEFAULT_REPORT_INTERVAL_MS): void {
  if (histogram) return;

  histogram = monitorEventLoopDelay({ resolution: RESOLUTION_MS });
  histogram.enable();

  const timer = setInterval(() => {
    const lag = readEventLoopLag();
    if (!lag) return;
    const data = { ...lag, resolutionMs: RESOLUTION_MS, windowMs: reportIntervalMs };
    if (lag.max >= WARN_MAX_MS) {
      log.warn("event_loop.lag_high", data, "Event loop was blocked — requests waited on synchronous work");
    } else {
      log.debug("event_loop.lag", data);
    }
    // Each report describes the window since the last one. Without this the
    // histogram accumulates for the process's whole life, so one stall at boot
    // pins `max` high forever and every later report is a false alarm.
    histogram?.reset();
  }, reportIntervalMs);
  timer.unref();
}
