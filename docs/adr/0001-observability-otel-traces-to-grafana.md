# Observability: OTel traces for ops, kept separate from logs and product telemetry

We add distributed tracing via `@ai-sdk/otel` (AI SDK 7) exported to Grafana Cloud Tempo, **server-only**, purely for
operational debugging. It does not replace or duplicate two existing telemetry systems, and the three stay on distinct
lanes:

- **Operational telemetry (new)** — OTel spans (`invoke_agent` / `chat` / `execute_tool`) → Tempo. Audience: whoever
  operates the deployment. Ephemeral diagnostic signal.
- **Log telemetry (unchanged)** — the existing `pino` → `pino-loki` pipeline stays exactly as-is. OTel does **not** take
  over logs; its logs signal is a strict downgrade from the mature pino pipeline (14-day rolling retention, Loki cost
  gating to info+, Windows UTF-8, graceful-shutdown flush).
- **Product telemetry (unchanged)** — per-step usage / budget / compaction recorded to the DB and surfaced in the admin
  task-detail pages. Audience: product / billing. This is where prompt & completion **content** lives.

## Considered Options

**Trace-id ownership (the crux).** Logs already ship to Loki carrying an ALS-generated `randomUUID()` `traceId`; Tempo
only accepts 32-hex trace ids. For Grafana to jump between a trace and its logs, the two id values must be identical.

- **Chosen — OTel owns the id, ALS mirrors it.** A `runWithTrace()` helper (`apps/server/src/lib/trace-context.ts`)
  starts an OTel span at each background agent-run seam (worker job entry — the primary one — plus schedule/nudge fires
  and the browser entrypoint) and sets `RequestContext.traceId` from the active span's `spanContext().traceId`. The
  logger's context merge is untouched; it still reads `ctx.traceId`, whose value is now the real OTel id, so the job's
  Loki logs and its AI SDK Tempo spans share one 32-hex id. HTTP request seams are deliberately NOT span-wrapped (they
  mostly just enqueue); they keep generating an id via `newTraceId()`, which was changed from `randomUUID()` to a 32-hex
  string so log-only ids share the Tempo id shape and correlation never breaks on format. Linking an HTTP request's
  trace to the job it enqueues (traceparent across the BullMQ boundary) is a later enhancement, out of scope here.
- Rejected — _keep UUID as source of truth, force OTel to adopt it_ (custom global IdGenerator / synthesized
  `traceparent` per request): fights the framework, awkward with per-request ALS.
- Rejected — _dual ids_ (keep UUID, add a second `otelTraceId` field for correlation): least invasive but leaves two id
  spaces and permanent "which id" confusion; we preferred a single source of truth.

**Export path.** Chosen: direct OTLP/HTTP exporter from the Node process with a `BatchSpanProcessor`, gated by env, in
symmetry with the existing direct `pino-loki` shipping. Rejected (for now): a Grafana Alloy / OTel Collector sidecar —
it adds a container and ops surface for no benefit at this span volume (a few agent tasks per minute). Revisit only if
egress reliability/batching becomes a problem, at which point logs would migrate onto the same collector for symmetry.

**Prompt/completion capture.** `recordInputs` / `recordOutputs` stay **off** by default (an env flag may enable full
capture on a single process for temporary debugging). Rationale: privacy (BUA touches employees' logged-in sessions),
Tempo ingest cost, event-loop serialization + GC pressure from large spans, and redundancy — full content already lives
in the admin DB (product lane). Spans carry only skeleton + metrics: step, duration, token usage, finish reason, error.

## Consequences

- New deps (`@ai-sdk/otel`, `@opentelemetry/*`) live in `apps/server` only. `packages/backend` stays telemetry-agnostic
  — model calls just tag `telemetry: { functionId, recordInputs, recordOutputs }` via the shared `aiTelemetry()` helper
  (`agent/telemetry.ts`), which is inert until a process calls `registerTelemetry`. Desktop never registers it → zero
  spans, zero egress, unchanged bundle. `recordInputs`/`recordOutputs` default to ON in the AI SDK and the `OpenTelemetry`
  integration exposes no global off switch, so `aiTelemetry()` forces them OFF on every call (env `OTEL_CAPTURE_CONTENT`
  to override for debugging).
- Export is off the hot path (BatchSpanProcessor drains on a background timer); a slow/down Grafana Cloud drops spans at
  the queue cap rather than blocking agent execution.
- Grafana Cloud's OTLP-gateway credentials (Tempo) are a **different** instance-id/token pair from the Loki credentials
  the pino pipeline already uses — do not reuse.
- Background/detached work outside any span still generates a fallback 32-hex id; the known "detached promise / BullMQ
  enqueue loses the id" gap is unchanged in shape (OTel context propagation improves it but does not fully close it).
