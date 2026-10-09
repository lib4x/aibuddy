import type { ModelInteraction, UsageSink } from "@aibuddy/ai";

import { createLogger } from "@/lib/logger";
import { db } from "@/db";
import { createModelUsageRepository } from "@/repositories/model-usage-repository";
import { createModelPriceTable } from "@/services/model-price-table";

const log = createLogger("usage-sink");

/**
 * Server metering sink (product lane) — persists every ModelInteraction to
 * `model_usage`. Installed once per process via `setUsageSink` at the composition
 * root. Fire-and-forget: metering must never block or fail the model call, so the
 * async write is detached and its failure is logged, not thrown. Each row is priced at
 * write time so later price-table edits never rewrite historical cost.
 */
export function createServerUsageSink(): UsageSink {
  const repo = createModelUsageRepository(db);
  const prices = createModelPriceTable(db);
  return {
    record(event: ModelInteraction): void {
      void (async () => {
        const cost = await prices.costFor(event.modelId, event.usage).catch(() => null);
        await repo.record(event, cost);
      })().catch((error) => {
        log.error("usage.persist_failed", { source: event.context.source, modelId: event.modelId, error });
      });
    },
  };
}
