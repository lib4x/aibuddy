/**
 * Loki smoke test — emits a handful of tagged log events, waits for the pino-loki
 * batch interval, then exits. Run this instead of `pnpm dev:server` when you just
 * want to confirm Grafana Cloud ingestion works end-to-end.
 *
 *   pnpm --filter @aibuddy/server exec tsx scripts/smoke-loki.ts
 *
 * After it exits, query in Grafana Explore:
 *   { app="aibuddy-server", event="smoke.loki" }
 *
 * Logs should appear within ~15 seconds. The unique `runId` label value printed
 * by this script lets you find this specific run even if others overlap.
 */

import "dotenv/config";

import { logger } from "../src/lib/logger";

const runId = `smoke-${Date.now()}`;
const bootLogger = logger.child({ runId });

async function main() {
  // eslint-disable-next-line no-console
  console.log(`\n[smoke-loki] runId=${runId}`);
  // eslint-disable-next-line no-console
  console.log(
    `[smoke-loki] LOG_LOKI_ENABLED=${process.env.LOG_LOKI_ENABLED ?? "(unset)"} URL=${process.env.LOG_LOKI_URL ? "(set)" : "(missing)"} USER=${process.env.LOG_LOKI_USER ? "(set)" : "(missing)"} TOKEN=${process.env.LOG_LOKI_TOKEN ? "(set)" : "(missing)"}\n`,
  );

  // Emit a variety of levels + structured fields so you can exercise filters.
  bootLogger.info("smoke.loki", { phase: "start", message: "first event" });
  bootLogger.info("smoke.loki", {
    phase: "structured",
    cacheHitRatio: 0.72,
    cacheReadTokens: 1234,
    cacheWriteTokens: 456,
    noCacheTokens: 89,
  });
  bootLogger.warn("smoke.loki", { phase: "warn-sample", reason: "example warning" });
  bootLogger.info("smoke.loki", { phase: "end", message: "last event" });

  // pino-loki batch interval is 5s; add margin for network + ingestion ack.
  // eslint-disable-next-line no-console
  console.log("[smoke-loki] emitted 4 events; waiting 12s for batch flush…");
  await new Promise((resolve) => setTimeout(resolve, 12_000));

  // eslint-disable-next-line no-console
  console.log("[smoke-loki] done. Check Grafana Explore with:");
  // eslint-disable-next-line no-console
  console.log(`    { app="aibuddy-server", event="smoke.loki" } | json | runId="${runId}"\n`);
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error("[smoke-loki] failed:", err);
  process.exit(1);
});
