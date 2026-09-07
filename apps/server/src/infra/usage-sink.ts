import type { ModelInteraction, UsageSink } from "@aibuddy/ai";

import { createLogger } from "@/lib/logger";
import { db } from "@/db";
import { createModelUsageRepository } from "@/repositories/model-usage-repository";

const log = createLogger("usage-sink");

/**
 * Server metering sink (product lane) — persists every ModelInteraction to
 * `model_usage`. Installed once per process via `setUsageSink` at the composition
 * root. Fire-and-forget: metering must never block or fail the model call, so the
 * async write is detached and its failure is logged, not thrown.
 */
export function createServerUsageSink(): UsageSink {
  const repo = createModelUsageRepository(db);
  return {
    record(event: ModelInteraction): void {
      void repo.record(event).catch((error) => {
        log.error("usage.persist_failed", { source: event.context.source, modelId: event.modelId, error });
      });
    },
  };
}
