/**
 * Model-interaction metering seam (product lane — see
 * docs/model-interaction-observability-design.md).
 *
 * Every model call passes through `@aibuddy/ai` or the agent-loop step hook. Both
 * emit ONE `ModelInteraction` event here; a host-installed `UsageSink` fans it out
 * (usage table, billing policy, …). Accounting lives at this boundary, never in the
 * callers — so a new model caller cannot silently omit usage.
 *
 * Ambient installer mirrors `@aibuddy/logger`'s `setLogger/getLogger`: the host
 * installs a sink once at the composition root; unset = no-op, zero cost.
 */

import { AsyncLocalStorage } from "node:async_hooks";

import { formatErrorLine } from "@aibuddy/errors";
import { getLogger } from "@aibuddy/logger";

const log = getLogger("ai.usage");

// ---------------------------------------------------------------------------
// Event + context types
// ---------------------------------------------------------------------------

/** Which subsystem issued the call. New callers MUST declare one; `unknown` rings the bell. */
export type UsageSource =
  | "task"
  | "chat"
  | "team"
  | "subagent"
  | "title"
  | "memory"
  | "compaction"
  | "knowledge"
  | "workbench_portrait"
  | "workbench_draft"
  | "nudge"
  | "eval"
  | "ai_text"
  | "unknown";

/** Ambient attribution for a model call — injected at entry points via ALS. */
export interface UsageContext {
  source: UsageSource;
  userId?: string;
  taskId?: string;
  conversationId?: string;
  /** Idempotency key for downstream billing dedup. */
  requestId?: string;
}

/** Token breakdown (input/output/total + optional cache & reasoning detail). */
export interface ModelUsageTokens {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  reasoningTokens?: number;
}

/** The single event every model call produces. Fields = union of known needs. */
export interface ModelInteraction {
  context: UsageContext;
  provider: string;
  modelId: string;
  byok: boolean;
  usage: ModelUsageTokens;
  outcome: "ok" | "error" | "aborted";
  errorKind?: string;
  retries?: number;
  startedAt: number;
  durationMs: number;
  ttftMs?: number;
  /** Filled by the billing policy sink, not the producer. */
  billable?: boolean;
  creditsCharged?: number;
}

/** Host-installed consumer. Implementations write the usage table, bill credits, etc. */
export interface UsageSink {
  record(event: ModelInteraction): void;
}

/** What a producer measures at the boundary; ambient context is merged in by `emitModelUsage`. */
export interface ModelUsageMeasurement {
  provider: string;
  modelId: string;
  byok: boolean;
  usage: ModelUsageTokens;
  outcome: "ok" | "error" | "aborted";
  errorKind?: string;
  retries?: number;
  startedAt: number;
  durationMs: number;
  ttftMs?: number;
  /** Per-call context (captured for async callbacks) merged over/with the ambient one. */
  contextOverride?: Partial<UsageContext>;
}

// ---------------------------------------------------------------------------
// Ambient context (AsyncLocalStorage)
// ---------------------------------------------------------------------------

const contextStore = new AsyncLocalStorage<UsageContext>();

/** Run `fn` with an attribution context every model call inside it inherits. */
export function runWithUsageContext<T>(context: UsageContext, fn: () => T): T {
  return contextStore.run(context, fn);
}

/** Current ambient context, if any entry point established one. */
export function getUsageContext(): UsageContext | undefined {
  return contextStore.getStore();
}

/**
 * Run `fn` under the ambient context with `source` (and optional fields) overridden —
 * e.g. compaction sets `source: "compaction"` while inheriting `userId`/`taskId`.
 */
export function withUsageSource<T>(source: UsageSource, fn: () => T, extra?: Partial<UsageContext>): T {
  const parent = contextStore.getStore();
  return contextStore.run({ ...parent, ...extra, source }, fn);
}

// ---------------------------------------------------------------------------
// Ambient sink
// ---------------------------------------------------------------------------

let sink: UsageSink | null = null;

/** Install the process-wide usage sink (composition root). Pass `null` to detach. */
export function setUsageSink(next: UsageSink | null): void {
  sink = next;
}

/**
 * Emit one metered interaction. Merges the ambient context, rings the bell on
 * unattributed usage, and never throws into the model path (sink faults are logged).
 */
export function emitModelUsage(measurement: ModelUsageMeasurement): void {
  if (!sink) return;
  try {
    const ambient = contextStore.getStore();
    const merged: UsageContext = {
      ...ambient,
      ...measurement.contextOverride,
      source: measurement.contextOverride?.source ?? ambient?.source ?? "unknown",
    };
    if (merged.source === "unknown") {
      log.warn("usage.unattributed", { modelId: measurement.modelId, totalTokens: measurement.usage.totalTokens });
    }
    sink.record({
      context: merged,
      provider: measurement.provider,
      modelId: measurement.modelId,
      byok: measurement.byok,
      usage: measurement.usage,
      outcome: measurement.outcome,
      errorKind: measurement.errorKind,
      retries: measurement.retries,
      startedAt: measurement.startedAt,
      durationMs: measurement.durationMs,
      ttftMs: measurement.ttftMs,
    });
  } catch (err) {
    log.error("usage.sink_failed", { error: formatErrorLine(err) });
  }
}
