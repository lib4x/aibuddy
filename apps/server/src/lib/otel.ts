/**
 * OpenTelemetry tracing bootstrap — server-only, operational lane.
 *
 * Stands up a NodeTracerProvider exporting spans over OTLP/HTTP (Grafana Cloud
 * Tempo in prod) and registers `@ai-sdk/otel`'s GenAI-semconv integration so
 * every AI SDK call (`generateText` / `streamText` / `ToolLoopAgent`) emits
 * `invoke_agent` / `chat` / `execute_tool` spans.
 *
 * Traces are the OPERATIONAL telemetry lane — distinct from the pino → Loki
 * log lane (unchanged) and the admin DB product lane. Prompt/completion content
 * is NOT captured here; that gate lives per-call in @aibuddy/backend's
 * `aiTelemetry()` (default off). See docs/adr/0001-observability-otel-traces-to-grafana.md.
 *
 * Gating mirrors logger.ts's Loki gate: `OTEL_TRACES_ENABLED` must be "true" AND
 * the endpoint must be present, else warn + no-op. Never throws — an env
 * misconfiguration must not block startup.
 *
 * Call once per process, as early as possible (before the first model call).
 * Both entry processes (API + worker) call it: `registerTelemetry` stores the
 * integration on `globalThis`, but the tracer provider is per-process.
 */
import { OpenTelemetry } from "@ai-sdk/otel";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BatchSpanProcessor, NodeTracerProvider } from "@opentelemetry/sdk-trace-node";
import { ATTR_SERVICE_NAME } from "@opentelemetry/semantic-conventions";
import { registerTelemetry } from "ai";

const isDev = process.env.NODE_ENV !== "production";

const enabled = process.env.OTEL_TRACES_ENABLED === "true";
// Grafana Cloud OTLP gateway base, e.g. https://otlp-gateway-<zone>.grafana.net/otlp
const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
// Standard OTel header string, e.g. "Authorization=Basic <base64(instanceID:token)>".
// NOTE: the Tempo/OTLP credential is a DIFFERENT instance-id/token from LOG_LOKI_*.
const headersRaw = process.env.OTEL_EXPORTER_OTLP_HEADERS;

function parseHeaders(raw: string | undefined): Record<string, string> {
  if (!raw) return {};
  const out: Record<string, string> = {};
  for (const pair of raw.split(",")) {
    const i = pair.indexOf("=");
    if (i === -1) continue;
    const key = pair.slice(0, i).trim();
    const value = pair.slice(i + 1).trim();
    if (key && value) out[key] = value;
  }
  return out;
}

let provider: NodeTracerProvider | undefined;

/** Initialize tracing for this process. Safe to call when disabled (no-ops). */
export function initOtel(serviceName: string): void {
  if (!enabled) return;
  if (!endpoint) {
    // eslint-disable-next-line no-console
    console.warn("[otel] OTEL_TRACES_ENABLED=true but OTEL_EXPORTER_OTLP_ENDPOINT missing; tracing disabled");
    return;
  }

  const exporter = new OTLPTraceExporter({
    url: `${endpoint.replace(/\/$/, "")}/v1/traces`,
    headers: parseHeaders(headersRaw),
  });

  provider = new NodeTracerProvider({
    resource: resourceFromAttributes({
      [ATTR_SERVICE_NAME]: serviceName,
      "deployment.environment": isDev ? "dev" : "prod",
    }),
    spanProcessors: [new BatchSpanProcessor(exporter)],
  });
  // Registers as the global tracer provider + installs the async context manager
  // so spans nest across await boundaries.
  provider.register();

  // Push the GenAI-semconv integration onto globalThis.AI_SDK_TELEMETRY_INTEGRATIONS.
  registerTelemetry(new OpenTelemetry());

  // eslint-disable-next-line no-console
  console.log(`[otel] tracing enabled → ${endpoint} (service=${serviceName})`);
}

/** Flush + shut down the exporter. Call before an abrupt process.exit(). */
export async function shutdownOtel(): Promise<void> {
  try {
    await provider?.shutdown();
  } catch {
    // best-effort — never block exit on a flush error
  }
}
