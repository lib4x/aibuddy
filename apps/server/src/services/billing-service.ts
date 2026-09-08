import { computeCost, creditsForCost, type ModelPricing } from "@aibuddy/common";
import type { CreditService, ModelService } from "@aibuddy/core";
import { getLogger } from "@aibuddy/logger";

const log = getLogger("billing-service");

/** One (model, usage) slice of a turn — the main turn is one entry; each subagent adds one. */
export interface BillableModelUsage {
  /** Runtime model id (`provider/slug` or bare slug) — resolved to pricing by slug. */
  modelId: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

export interface BillingService {
  /**
   * Cost-based charge for a turn: resolve each model's pricing, sum `computeCost`,
   * convert to credits once (round up), and deduct idempotently per {taskId}:{messageId}.
   */
  chargeUsage(
    userId: string,
    taskId: string,
    messageId: string,
    usage: BillableModelUsage[],
    source?: string,
  ): Promise<{ creditsUsed: number; balanceAfter: number }>;
}

export function createBillingService(deps: {
  credit: CreditService;
  modelService: ModelService;
  creditValue: number;
}): BillingService {
  // Per-process cache: a slug's pricing is stable for the run. `null` = known-missing.
  const pricingCache = new Map<string, ModelPricing | null>();

  async function pricingFor(modelId: string): Promise<ModelPricing | null> {
    const slug = modelId.includes("/") ? modelId.slice(modelId.indexOf("/") + 1) : modelId;
    const cached = pricingCache.get(slug);
    if (cached !== undefined) return cached;

    let pricing: ModelPricing | null = null;
    try {
      const m = await deps.modelService.getSysModelBySlug(slug);
      pricing = {
        inputPrice: m.inputPrice,
        outputPrice: m.outputPrice,
        // The `model` table stores cache prices as `0` when unset (NOT NULL, default 0).
        // Map that to `undefined` so `computeCost` applies its 0.1×/1.25× fallback multipliers
        // instead of billing cache tokens at 0 — otherwise cache-heavy agent runs under-bill.
        cacheReadPrice: m.cacheReadPrice || undefined,
        cacheWritePrice: m.cacheWritePrice || undefined,
      };
    } catch {
      // Unknown model (e.g. BYOK not in the platform catalog) — skip its cost, loudly.
      log.warn("billing.pricing_missing", { modelId, slug });
    }
    pricingCache.set(slug, pricing);
    return pricing;
  }

  return {
    async chargeUsage(userId, taskId, messageId, usage, source) {
      let cost = 0;
      for (const u of usage) {
        const pricing = await pricingFor(u.modelId);
        if (!pricing) continue;
        cost += computeCost(u, pricing).total;
      }
      const credits = creditsForCost(cost, deps.creditValue);
      return deps.credit.consumeCredits(userId, taskId, messageId, credits, `Cost-based: ${cost.toFixed(6)}`, source);
    },
  };
}
