/**
 * Per-call AI SDK telemetry tagging (operational tracing lane).
 *
 * Attach to every `generateText` / `streamText` / `ToolLoopAgent` call so the
 * spans emitted by `@ai-sdk/otel` carry a grouping `functionId`. Inert unless a
 * process registered an OTel integration via `registerTelemetry` (server only —
 * see `apps/server/src/lib/otel.ts`); desktop never registers, so these tags are
 * no-ops and cost nothing.
 *
 * `recordInputs` / `recordOutputs` default to ON in the AI SDK, which would ship
 * full prompts & completions to the trace backend. Capturing content is the
 * product lane's job (admin DB), not the ops lane — so we force them OFF on
 * every call. Set `OTEL_CAPTURE_CONTENT=true` on a single process to temporarily
 * capture content for debugging.
 *
 * See docs/adr/0001-observability-otel-traces-to-grafana.md.
 */
const RECORD_CONTENT = process.env.OTEL_CAPTURE_CONTENT === "true";

/** Build the AI SDK `telemetry` option for a model call, tagged by `functionId`. */
export function aiTelemetry(functionId: string) {
  return {
    functionId,
    recordInputs: RECORD_CONTENT,
    recordOutputs: RECORD_CONTENT,
  };
}
