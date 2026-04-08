import { eq, or } from "drizzle-orm";

import { AppError } from "@zapvol/backend";

import { createLogger } from "@/lib/logger";
import type { Database } from "@/db";
import { model, tierConfig } from "@/db/schemas";
import { toAdminModel, toAdminModelSummary } from "@/mappers/admin-mapper";

// ============================================================================
// OpenRouter lookup (in-memory cache)
// ============================================================================

interface OpenRouterModel {
  id: string;
  name: string;
  description: string | null;
  pricing: { prompt: string; completion: string } | null;
  context_length: number | null;
  top_provider: { max_completion_tokens: number | null } | null;
  architecture: { modality: string; input_modalities: string[]; output_modalities: string[] } | null;
}

let cachedOpenRouterModels: OpenRouterModel[] | null = null;
let openRouterCacheExpiresAt = 0;

async function getOpenRouterModels(): Promise<OpenRouterModel[]> {
  if (cachedOpenRouterModels && Date.now() < openRouterCacheExpiresAt) {
    return cachedOpenRouterModels;
  }
  const res = await fetch("https://openrouter.ai/api/v1/models", {
    headers: { "Content-Type": "application/json" },
  });
  if (!res.ok) throw new Error(`OpenRouter API error: ${res.status}`);
  const { data } = (await res.json()) as { data: OpenRouterModel[] };
  cachedOpenRouterModels = data;
  openRouterCacheExpiresAt = Date.now() + 60 * 60 * 1000; // 1 hour
  return data;
}

const log = createLogger("admin-model");

export function createAdminModelService(db: Database) {
  return {
    async listModels() {
      const rows = await db.query.model.findMany({
        orderBy: (m, { asc }) => asc(m.sortOrder),
      });
      return rows.map(toAdminModel);
    },

    async createModel(data: Record<string, unknown>) {
      const [row] = await db
        .insert(model)
        .values(data as typeof model.$inferInsert)
        .returning();
      log.info("admin.model.created", { modelId: row.id });
      return toAdminModelSummary(row);
    },

    async updateModel(id: string, data: Record<string, unknown>) {
      const existing = await db.query.model.findFirst({ where: eq(model.id, id) });
      if (!existing) {
        log.error("admin.model.notFound", { modelId: id });
        throw AppError.notFound("Model not found");
      }

      const [updated] = await db
        .update(model)
        .set({ ...data, updatedAt: new Date() } as Partial<typeof model.$inferInsert>)
        .where(eq(model.id, id))
        .returning();

      return toAdminModelSummary(updated);
    },

    async deleteModel(id: string) {
      // Check tier config references
      const refs = await db
        .select({ tier: tierConfig.tier })
        .from(tierConfig)
        .where(or(eq(tierConfig.defaultModelId, id), eq(tierConfig.compactionModelId, id)));

      if (refs.length > 0) {
        const tiers = refs.map((r) => r.tier).join(", ");
        log.error("admin.model.deleteConflict", { modelId: id, referencedByTiers: tiers });
        throw AppError.conflict(`Cannot delete: model is referenced by tier config(s): ${tiers}`);
      }

      const [deleted] = await db.delete(model).where(eq(model.id, id)).returning();
      if (!deleted) {
        log.error("admin.model.notFound", { modelId: id });
        throw AppError.notFound("Model not found");
      }
      log.info("admin.model.deleted", { modelId: id });

      return null;
    },

    async lookupModel(openRouterId: string) {
      let models: OpenRouterModel[];
      try {
        models = await getOpenRouterModels();
      } catch (e) {
        log.error("admin.model.openRouterFetchFailed", { error: (e as Error).message });
        throw AppError.validation(`Failed to fetch OpenRouter models: ${(e as Error).message}`);
      }

      const found = models.find((m) => m.id === openRouterId);
      if (!found) {
        log.error("admin.model.openRouterNotFound", { openRouterId, totalModels: models.length });
        throw AppError.notFound(`Model "${openRouterId}" not found on OpenRouter (searched ${models.length} models)`);
      }

      const slashIdx = found.id.indexOf("/");
      const providerSlug = slashIdx > 0 ? found.id.slice(0, slashIdx) : found.id;
      const slug = slashIdx > 0 ? found.id.slice(slashIdx + 1) : found.id;

      const inputPrice = found.pricing?.prompt ? parseFloat(found.pricing.prompt) * 1_000_000 : 0;
      const outputPrice = found.pricing?.completion ? parseFloat(found.pricing.completion) * 1_000_000 : 0;

      const capabilities: Record<string, boolean> = { tools: true };
      if (found.architecture?.input_modalities?.includes("image")) {
        capabilities.vision = true;
      }

      return {
        slug,
        name: found.name,
        description: found.description ?? "",
        provider: providerSlug,
        gatewayModelId: found.id,
        providers: [providerSlug],
        contextWindow: found.context_length ?? 128000,
        maxOutput: found.top_provider?.max_completion_tokens ?? 4096,
        inputPrice: Math.round(inputPrice * 10000) / 10000,
        outputPrice: Math.round(outputPrice * 10000) / 10000,
        threshold: 0.8,
        capabilities,
      };
    },
  };
}
