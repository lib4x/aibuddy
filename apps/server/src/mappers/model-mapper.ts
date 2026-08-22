import type { ReasoningEffort } from "@aibuddy/common";

import type { model, userModel } from "@/db/schemas";

type ModelRow = typeof model.$inferSelect;
type UserModelRow = typeof userModel.$inferSelect;

// ---- DB → API ----

export function toModel(row: ModelRow) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    provider: row.provider,
    providers: row.providers as string[],
    gatewayModelId: row.gatewayModelId,
    contextWindow: row.contextWindow,
    maxOutput: row.maxOutput,
    inputPrice: row.inputPrice,
    outputPrice: row.outputPrice,
    cacheWritePrice: row.cacheWritePrice,
    cacheReadPrice: row.cacheReadPrice,
    threshold: row.threshold,
    minTier: row.minTier as "pro" | "lite" | "ultra",
    capabilities: row.capabilities as Record<string, boolean>,
    reasoningEffort: row.reasoningEffort as ReasoningEffort,
    enabled: row.enabled,
    source: "platform" as const,
  };
}

export function toUserModelAsModel(row: UserModelRow) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: null,
    provider: row.provider,
    providers: [row.provider],
    gatewayModelId: null,
    contextWindow: row.contextWindow,
    maxOutput: row.maxOutput,
    inputPrice: row.inputPrice,
    outputPrice: row.outputPrice,
    cacheWritePrice: row.cacheWritePrice,
    cacheReadPrice: row.cacheReadPrice,
    threshold: 0.8,
    minTier: "lite" as const,
    capabilities: { tools: true },
    reasoningEffort: row.reasoningEffort as ReasoningEffort,
    enabled: true,
    source: "byok" as const,
  };
}
