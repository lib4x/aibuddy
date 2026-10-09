/**
 * model-price-table — prices a model-usage slice from the platform `model` table.
 *
 * Shared by the metering sink (prices every row at write time → `model_usage.cost_usd`) and the
 * admin evaluation overview (estimates legacy rows written before that column existed). The
 * table is small and changes rarely, so it is loaded whole and cached for a few minutes.
 */

import { computeCost, type CostUsage, type ModelPricing } from "@aibuddy/common";

import type { Database } from "@/db";
import { model } from "@/db/schemas";

const CACHE_TTL_MS = 5 * 60 * 1000;

export interface ModelPriceTable {
  /** Cost of one usage slice at current prices; null when the model is not in the price table. */
  costFor(modelId: string, usage: CostUsage): Promise<number | null>;
}

/**
 * Lookup key for a model id. Strips the `provider/` prefix (same rule as billing) and folds `.`
 * to `-`, because providers report e.g. `claude-opus-4-6` while the catalog slug is
 * `claude-opus-4.6`.
 */
function priceKeyOf(modelId: string): string {
  const slug = modelId.includes("/") ? modelId.slice(modelId.indexOf("/") + 1) : modelId;
  return slug.toLowerCase().replaceAll(".", "-");
}

export function createModelPriceTable(db: Database): ModelPriceTable {
  let cache: { loadedAt: number; prices: Promise<Map<string, ModelPricing>> } | null = null;

  async function loadPrices(): Promise<Map<string, ModelPricing>> {
    const rows = await db
      .select({
        slug: model.slug,
        inputPrice: model.inputPrice,
        outputPrice: model.outputPrice,
        cacheReadPrice: model.cacheReadPrice,
        cacheWritePrice: model.cacheWritePrice,
      })
      .from(model);
    const prices = new Map<string, ModelPricing>();
    for (const r of rows) {
      prices.set(priceKeyOf(r.slug), {
        inputPrice: r.inputPrice,
        outputPrice: r.outputPrice,
        // Unset cache prices are stored as 0 — map to undefined so computeCost applies its
        // fallback multipliers (same as billing-service).
        cacheReadPrice: r.cacheReadPrice || undefined,
        cacheWritePrice: r.cacheWritePrice || undefined,
      });
    }
    return prices;
  }

  function currentPrices(): Promise<Map<string, ModelPricing>> {
    if (!cache || Date.now() - cache.loadedAt > CACHE_TTL_MS) {
      const prices = loadPrices();
      cache = { loadedAt: Date.now(), prices };
      // A failed load must not stick for the whole TTL.
      prices.catch(() => {
        cache = null;
      });
    }
    return cache.prices;
  }

  return {
    async costFor(modelId, usage) {
      const pricing = (await currentPrices()).get(priceKeyOf(modelId));
      return pricing ? computeCost(usage, pricing).total : null;
    },
  };
}
