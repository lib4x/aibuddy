import type { Model, ModelTier } from "@zapvol/common";
import { isTierAccessible } from "@zapvol/common";

import { AppError } from "../app-error";
import type { Logger } from "../logger";
import { noopLogger } from "../logger";
import type { ModelRepository } from "../repositories/model-repository";

export function createModelService(repo: ModelRepository, log: Logger = noopLogger) {
  return {
    async list(): Promise<Model[]> {
      return repo.list();
    },

    async getBySlug(slug: string): Promise<Model> {
      const row = await repo.getBySlug(slug);
      if (!row) throw AppError.notFound("Model not found");
      return row;
    },

    async getById(id: string) {
      return repo.getById(id);
    },

    async getTierConfig(tier: ModelTier) {
      const config = await repo.getTierConfig(tier);
      if (!config) throw AppError.notFound(`Tier config not found: ${tier}`);
      return config;
    },

    async getDefaultTier(): Promise<ModelTier> {
      return repo.getDefaultTier();
    },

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
        const tierCfg = await repo.getTierConfig(tier);
        if (!tierCfg?.defaultModelSlug) {
          throw new AppError("INTERNAL", `Default model not found for tier: ${tier}`, 500);
        }
        return {
          slug: tierCfg.defaultModelSlug,
          gatewayModelId: tierCfg.defaultModelGatewayId ?? tierCfg.defaultModelSlug,
          isUserKey: false,
          contextWindow: tierCfg.defaultModelContextWindow ?? 128000,
        };
      }

      const model = await repo.getBySlug(explicitSlug);

      // User BYOK model — not in system catalog, stored in user_model table
      if (!model) {
        const userModel = await repo.getUserModelBySlug?.(userId, explicitSlug);
        if (userModel) {
          log.info("model.resolved", { slug: explicitSlug, userId, isUserKey: true, source: "user_model" });
          return {
            slug: explicitSlug,
            gatewayModelId: `${userModel.provider}/${explicitSlug}`,
            isUserKey: true,
            contextWindow: userModel.contextWindow,
          };
        }
        throw AppError.notFound(`Unknown model: ${explicitSlug}`);
      }

      if (!model.enabled) {
        throw AppError.forbidden(`Model ${explicitSlug} is disabled`);
      }

      // Check for user's own API key (BYOK)
      const hasKey = await repo.hasUserKey(userId, model.provider);
      if (hasKey) {
        return {
          slug: explicitSlug,
          gatewayModelId: explicitSlug,
          isUserKey: true,
          contextWindow: model.contextWindow,
        };
      }

      // System key: check tier permission
      if (!isTierAccessible(tier, model.minTier)) {
        throw AppError.forbidden(`模型 ${model.name} 需要 ${model.minTier} 及以上套餐，或提供自己的 API Key`);
      }

      log.info("model.resolved", { slug: explicitSlug, userId, isUserKey: false });
      return {
        slug: explicitSlug,
        gatewayModelId: explicitSlug,
        isUserKey: false,
        contextWindow: model.contextWindow,
      };
    },

    async getCompactionModelId(tier: ModelTier): Promise<string> {
      const tierCfg = await repo.getTierConfig(tier);
      if (!tierCfg?.compactionModelSlug) {
        throw new AppError("INTERNAL", `Compaction model not found for tier: ${tier}`, 500);
      }
      return tierCfg.compactionModelGatewayId ?? tierCfg.compactionModelSlug;
    },
  };
}

export type ModelServiceInstance = ReturnType<typeof createModelService>;
