import type {
  CreateUserModelInput,
  Model,
  ModelTier,
  ReasoningEffort,
  UpdateUserModelInput,
} from "@aibuddy/common";
import { isTierAccessible } from "@aibuddy/common";

import type { ProviderKey } from "@aibuddy/ai";
import { AppError } from "@aibuddy/errors";
import { getLogger } from "@aibuddy/logger";
import type { ModelRepository, TierConfigData } from "../repositories/model-repository";
import type { ApiKeyService } from "./api-key-service";

export interface ResolvedModel {
  slug: string;
  gatewayModelId: string;
  isUserKey: boolean;
  contextWindow: number;
  /** 思考档位 —— 模型行上配置的属性,agent 层据此派生 RuntimeConfig.reasoning。 */
  reasoningEffort: ReasoningEffort;
  /** BYOK provider key — present when isUserKey is true */
  providerKey?: ProviderKey;
}

const log = getLogger("model-service");

export interface ModelService {
  list(): Promise<Model[]>;
  /** Load a system model by slug. Throws NOT_FOUND. */
  getSysModelBySlug(slug: string): Promise<Model>;
  getById(id: string): Promise<Model | null>;
  /** Load a tier's config. Throws NOT_FOUND. */
  getTierConfig(tier: ModelTier): Promise<TierConfigData>;
  getDefaultTier(): Promise<ModelTier>;
  /** Resolve model slug + provider to a concrete gateway model ID (platform catalog or BYOK). */
  resolveModel(userId: string, tier: ModelTier, modelSlug: string, modelProvider: string): Promise<ResolvedModel>;
  /** List the caller's BYOK models. */
  listUserModels(userId: string): Promise<Model[]>;
  /** Create (or upsert) a BYOK model for the caller. */
  addUserModel(userId: string, input: CreateUserModelInput): Promise<Model>;
  /** Update a BYOK model the caller owns. Throws NOT_FOUND when it doesn't exist. */
  updateUserModel(userId: string, id: string, input: UpdateUserModelInput): Promise<Model>;
  /** Remove a BYOK model the caller owns. */
  removeUserModel(userId: string, id: string): Promise<void>;
}

export function createModelService(repo: ModelRepository, apiKeyService: ApiKeyService): ModelService {
  return {
    async list(): Promise<Model[]> {
      return repo.list();
    },

    async getSysModelBySlug(slug: string): Promise<Model> {
      const row = await repo.getSysModelBySlug(slug);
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
     * Resolve model slug + provider to a concrete gateway model ID.
     *
     * `modelProvider` determines the resolution path:
     * - `"platform"` → system catalog, use gateway (tier-gated)
     * - `"openai"` / `"anthropic"` / ... → BYOK provider name, use user's key
     *
     * When modelProvider is a provider string (not "platform"), it doubles as:
     * 1. The provider to look up the user's API key
     * 2. The prefix for gatewayModelId (`${modelProvider}/${slug}`)
     */
    async resolveModel(
      userId: string,
      tier: ModelTier,
      modelSlug: string,
      modelProvider: string,
    ): Promise<ResolvedModel> {
      // Platform model → system catalog, gateway key, tier-gated
      if (modelProvider === "platform") {
        const model = await repo.getSysModelBySlug(modelSlug);
        if (!model) throw AppError.notFound(`Unknown model: ${modelSlug}`);
        if (!model.enabled) throw AppError.forbidden(`Model ${modelSlug} is disabled`);
        if (!isTierAccessible(tier, model.minTier)) {
          throw AppError.forbidden(`模型 ${model.name} 需要 ${model.minTier} 及以上套餐，或提供自己的 API Key`);
        }
        // Gateway routing requires the full `${provider}/${slug}` id stored in
        // model.gatewayModelId. Slug alone (e.g. "minimax-m2.7") would force
        // parseModelId to fall back to the "anthropic/" default and 404.
        const gatewayModelId = model.gatewayModelId ?? modelSlug;
        log.info("model.resolved", { slug: modelSlug, userId, isUserKey: false, source: "platform", gatewayModelId });
        return {
          slug: modelSlug,
          gatewayModelId,
          isUserKey: false,
          contextWindow: model.contextWindow,
          reasoningEffort: model.reasoningEffort,
        };
      }

      // BYOK — modelProvider is the provider name (e.g. "openai", "anthropic")
      const providerKey = await apiKeyService.loadProviderKey(userId, modelProvider);
      if (!providerKey) {
        throw AppError.validation(`API key not found for provider "${modelProvider}". Please add your API key first.`);
      }

      // Try user_model table first (custom models like deepseek-chat)
      const userModel = await repo.getUserModelBySlug(userId, modelSlug, modelProvider);
      if (userModel) {
        log.info("model.resolved", { slug: modelSlug, userId, isUserKey: true, provider: userModel.provider });
        return {
          slug: modelSlug,
          gatewayModelId: `${userModel.provider}/${modelSlug}`,
          isUserKey: true,
          contextWindow: userModel.contextWindow,
          reasoningEffort: userModel.reasoningEffort,
          providerKey,
        };
      }

      // System model used with user's own key (e.g. claude-sonnet-4.5 via user's anthropic key)
      const sysModel = await repo.getSysModelBySlug(modelSlug);
      if (sysModel?.enabled) {
        log.info("model.resolved", { slug: modelSlug, userId, isUserKey: true, provider: modelProvider });
        return {
          slug: modelSlug,
          gatewayModelId: `${modelProvider}/${modelSlug}`,
          isUserKey: true,
          contextWindow: sysModel.contextWindow,
          reasoningEffort: sysModel.reasoningEffort,
          providerKey,
        };
      }

      throw AppError.notFound(`Unknown model: ${modelSlug} (provider: ${modelProvider})`);
    },

    async listUserModels(userId: string): Promise<Model[]> {
      return repo.listUserModels(userId);
    },

    async addUserModel(userId: string, input: CreateUserModelInput): Promise<Model> {
      return repo.addUserModel(userId, input);
    },

    async updateUserModel(userId: string, id: string, input: UpdateUserModelInput): Promise<Model> {
      const updated = await repo.updateUserModel(userId, id, input);
      if (!updated) throw AppError.notFound("User model not found");
      return updated;
    },

    async removeUserModel(userId: string, id: string): Promise<void> {
      await repo.removeUserModel(userId, id);
    },
  };
}
