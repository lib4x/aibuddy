import { and, eq } from "drizzle-orm";

import type { ModelTier } from "@zapvol/common";
import { isTierAccessible } from "@zapvol/common";

import { AppError } from "@/lib/app-error";
import type { Database } from "@/db";
import { model, tierConfig, userApiKey } from "@/db/schema";
import { toModel } from "@/mappers/model-mapper";

export function createModelService(db: Database) {
  return {
    async list() {
      const rows = await db.query.model.findMany({
        where: eq(model.enabled, true),
        orderBy: (m, { asc }) => asc(m.sortOrder),
      });

      return rows.map(toModel);
    },

    async getBySlug(slug: string) {
      const row = await db.query.model.findFirst({
        where: eq(model.slug, slug),
      });

      if (!row) throw AppError.notFound("Model not found");
      return toModel(row);
    },

    async getById(id: string) {
      const row = await db.query.model.findFirst({
        where: eq(model.id, id),
      });
      return row ?? null;
    },

    // ------------------------------------------------------------------
    // Tier config
    // ------------------------------------------------------------------

    async getTierConfig(tier: ModelTier) {
      const row = await db.query.tierConfig.findFirst({
        where: eq(tierConfig.tier, tier),
        with: { defaultModel: true, compactionModel: true },
      });
      if (!row) throw AppError.notFound(`Tier config not found: ${tier}`);
      return row;
    },

    async getDefaultTier(): Promise<ModelTier> {
      const row = await db.query.tierConfig.findFirst({
        where: eq(tierConfig.isDefault, true),
      });
      return (row?.tier ?? "pro") as ModelTier;
    },

    // ------------------------------------------------------------------
    // Model resolution (mirrors myna's resolveModelSlug)
    // ------------------------------------------------------------------

    /**
     * Resolve model slug with tier + BYOK validation.
     *
     * Priority:
     * 1. No explicit slug → use tier default model
     * 2. User has own API key for provider → allow any enabled model
     * 3. System key → check tier permission via minTier
     */
    async resolveModelSlug(
      userId: string,
      tier: ModelTier,
      explicitSlug?: string,
    ): Promise<{ slug: string; gatewayModelId: string; isUserKey: boolean; contextWindow: number }> {
      if (!explicitSlug) {
        const tierCfg = await this.getTierConfig(tier);
        const defaultModel = tierCfg.defaultModel;
        if (!defaultModel) throw new AppError("INTERNAL", `Default model not found for tier: ${tier}`, 500);
        return {
          slug: defaultModel.slug,
          gatewayModelId: defaultModel.gatewayModelId ?? defaultModel.slug,
          isUserKey: false,
          contextWindow: defaultModel.contextWindow,
        };
      }

      const row = await db.query.model.findFirst({
        where: eq(model.slug, explicitSlug),
      });
      if (!row) throw AppError.notFound(`Unknown model: ${explicitSlug}`);
      if (!row.enabled) throw AppError.forbidden(`Model ${explicitSlug} is disabled`);

      // Check for user's own API key (BYOK)
      const key = await db.query.userApiKey.findFirst({
        where: and(eq(userApiKey.userId, userId), eq(userApiKey.provider, row.provider)),
      });
      if (key?.enabled) {
        return {
          slug: explicitSlug,
          gatewayModelId: row.gatewayModelId ?? explicitSlug,
          isUserKey: true,
          contextWindow: row.contextWindow,
        };
      }

      // System key: check tier permission
      if (!isTierAccessible(tier, row.minTier)) {
        throw AppError.forbidden(`模型 ${row.name} 需要 ${row.minTier} 及以上套餐，或提供自己的 API Key`);
      }

      return {
        slug: explicitSlug,
        gatewayModelId: row.gatewayModelId ?? explicitSlug,
        isUserKey: false,
        contextWindow: row.contextWindow,
      };
    },

    /**
     * Get compaction model gateway ID for a tier.
     */
    async getCompactionModelId(tier: ModelTier): Promise<string> {
      const tierCfg = await this.getTierConfig(tier);
      const compModel = tierCfg.compactionModel;
      if (!compModel) throw new AppError("INTERNAL", `Compaction model not found for tier: ${tier}`, 500);
      return compModel.gatewayModelId ?? compModel.slug;
    },
  };
}

export type ModelService = ReturnType<typeof createModelService>;
