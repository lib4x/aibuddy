/**
 * OTLP → Tempo smoke test — initializes tracing, emits one span, flushes, exits.
 * Run this instead of a full agent task when you just want to confirm Grafana
 * Cloud (Tempo) trace ingestion works end-to-end.
 *
 *   pnpm --filter @aibuddy/server exec tsx scripts/smoke-otel.ts
 *
 * Requires in .env.local:
 *   OTEL_TRACES_ENABLED=true
 *   OTEL_EXPORTER_OTLP_ENDPOINT=https://otlp-gateway-<zone>.grafana.net/otlp
 *   OTEL_EXPORTER_OTLP_HEADERS=Authorization=Basic <base64(instanceID:token)>
 *
 * After it exits, query in Grafana Explore (Tempo) by service name
 * `aibuddy-smoke`, or search the `smoke.run_id` attribute printed below.
 */

import "dotenv/config";

import { trace } from "@opentelemetry/api";

import { initOtel, shutdownOtel } from "../src/lib/otel";

async function main() {
  const runId = `smoke-${Date.now()}`;
  // eslint-disable-next-line no-console
  console.log(
    `\n[smoke-otel] runId=${runId} ENABLED=${process.env.OTEL_TRACES_ENABLED ?? "(unset)"} ENDPOINT=${process.env.OTEL_EXPORTER_OTLP_ENDPOINT ? "(set)" : "(missing)"} HEADERS=${process.env.OTEL_EXPORTER_OTLP_HEADERS ? "(set)" : "(missing)"}\n`,
  );

  initOtel("aibuddy-smoke");

  const tracer = trace.getTracer("smoke-otel");
  const span = tracer.startSpan("smoke.otel", { attributes: { "smoke.run_id": runId } });
  span.addEvent("hello");
  await new Promise((resolve) => setTimeout(resolve, 100));
  span.end();

  // eslint-disable-next-line no-console
  console.log("[smoke-otel] span emitted; flushing exporter…");
  await shutdownOtel();

  // eslint-disable-next-line no-console
  console.log(
    `[smoke-otel] done. In Grafana → Explore (Tempo): service.name="aibuddy-smoke", or search attribute smoke.run_id="${runId}"\n`,
  );
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error("[smoke-otel] failed:", err);
  process.exit(1);
});
