/**
 * Trace-correlated ALS context for background agent runs (server-only).
 *
 * Wraps a unit of work in BOTH an OpenTelemetry span AND the RequestContext
 * ALS, deriving the ALS `traceId` from the span's `spanContext().traceId`. The
 * result: the job's logs (pino → Loki) and its AI SDK spans (invoke_agent /
 * chat / execute_tool → Tempo) all share ONE 32-hex trace id, so Grafana can
 * jump between them. This is the "OTel owns the id, ALS mirrors it" decision
 * (docs/adr/0001-observability-otel-traces-to-grafana.md).
 *
 * The started span is also the parent the AI SDK integration nests its spans
 * under — `startActiveSpan` keeps it active across awaits via the async context
 * manager installed by `initOtel`.
 *
 * When tracing is disabled (no provider registered), `startActiveSpan` yields a
 * no-op span whose trace id is all-zero; we fall back to a freshly generated
 * 32-hex id so logs stay attributable (just uncorrelated, which is correct —
 * there is no trace to correlate with).
 *
 * Use at background entry points (worker jobs, schedule/nudge fires, browser
 * entrypoint). HTTP requests establish their own ALS context in the shared
 * `@aibuddy/http` app and are intentionally NOT span-wrapped here.
 */
import { SpanStatusCode, trace } from "@opentelemetry/api";

import { RequestContext, type RequestContextData } from "@/lib/request-context";

const tracer = trace.getTracer("aibuddy");
const INVALID_TRACE_ID = "0".repeat(32);

export function runWithTrace<T>(
  spanName: string,
  data: Omit<RequestContextData, "traceId">,
  fn: () => Promise<T>,
): Promise<T> {
  return tracer.startActiveSpan(spanName, async (span) => {
    const spanTraceId = span.spanContext().traceId;
    const traceId = spanTraceId && spanTraceId !== INVALID_TRACE_ID ? spanTraceId : RequestContext.newTraceId();
    try {
      return await RequestContext.run({ ...data, traceId }, fn);
    } catch (err) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: err instanceof Error ? err.message : String(err) });
      throw err;
    } finally {
      span.end();
    }
  });
}
