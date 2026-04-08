import type { model } from "@/db/schemas";

type ModelRow = typeof model.$inferSelect;

// ---- DB → API ----

export function toModel(row: ModelRow) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    provider: row.provider,
    providers: row.providers as string[],
    contextWindow: row.contextWindow,
    maxOutput: row.maxOutput,
    inputPrice: row.inputPrice,
    outputPrice: row.outputPrice,
    threshold: row.threshold,
    minTier: row.minTier as "pro" | "lite" | "ultra",
    capabilities: row.capabilities as Record<string, boolean>,
    enabled: row.enabled,
  };
}
