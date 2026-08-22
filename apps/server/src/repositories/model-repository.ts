import { and, eq } from "drizzle-orm";

import type { ModelTier, ReasoningEffort } from "@aibuddy/common";
import type { ModelRepository } from "@aibuddy/core";

import type { Database } from "@/db";
import { model, tierConfig, userModel } from "@/db/schemas";
import { toModel, toUserModelAsModel } from "@/mappers/model-mapper";

export function createModelRepository(db: Database): ModelRepository {
  return {
    async list() {
      const rows = await db.query.model.findMany({
        where: eq(model.enabled, true),
        orderBy: (m, { asc }) => asc(m.sortOrder),
      });
      return rows.map(toModel);
    },

    async getSysModelBySlug(slug) {
      const row = await db.query.model.findFirst({ where: eq(model.slug, slug) });
      if (!row) return null;
      return toModel(row);
    },

    async getById(id) {
      const row = await db.query.model.findFirst({ where: eq(model.id, id) });
      if (!row) return null;
      return toModel(row);
    },

    async getTierConfig(tier: ModelTier) {
      const row = await db.query.tierConfig.findFirst({
        where: eq(tierConfig.tier, tier),
        with: { defaultModel: true, compactionModel: true },
      });
      if (!row) return null;
      return {
        tier: row.tier as ModelTier,
        defaultModelSlug: row.defaultModel?.slug ?? null,
        defaultModelGatewayId: row.defaultModel?.gatewayModelId ?? null,
        defaultModelContextWindow: row.defaultModel?.contextWindow ?? null,
        compactionModelSlug: row.compactionModel?.slug ?? null,
        compactionModelGatewayId: row.compactionModel?.gatewayModelId ?? null,
        compactionModelContextWindow: row.compactionModel?.contextWindow ?? null,
        maxSteps: row.maxSteps,
        allowedTools: row.allowedTools as string[],
        creditRate: row.creditRate,
        overageStrategy: row.overageStrategy,
        overageLimit: row.overageLimit,
        monthlyCredits: row.monthlyCredits,
      };
    },

    async getDefaultTier() {
      const row = await db.query.tierConfig.findFirst({ where: eq(tierConfig.isDefault, true) });
      return (row?.tier ?? "pro") as ModelTier;
    },

    async getUserModelBySlug(userId, slug, provider) {
      const conditions = [eq(userModel.userId, userId), eq(userModel.slug, slug)];
      if (provider) conditions.push(eq(userModel.provider, provider));
      const row = await db.query.userModel.findFirst({
        where: and(...conditions),
      });
      if (!row) return null;
      return {
        slug: row.slug,
        provider: row.provider,
        contextWindow: row.contextWindow,
        reasoningEffort: row.reasoningEffort as ReasoningEffort,
      };
    },

    async listUserModels(userId) {
      const rows = await db.select().from(userModel).where(eq(userModel.userId, userId));
      return rows.map(toUserModelAsModel);
    },

    async addUserModel(userId, input) {
      const [row] = await db
        .insert(userModel)
        .values({
          userId,
          provider: input.provider,
          slug: input.modelId,
          name: input.displayName,
          contextWindow: input.contextWindow,
          maxOutput: input.maxOutput,
          inputPrice: input.inputPrice,
          outputPrice: input.outputPrice,
          ...(input.cacheWritePrice !== undefined && { cacheWritePrice: input.cacheWritePrice }),
          ...(input.cacheReadPrice !== undefined && { cacheReadPrice: input.cacheReadPrice }),
          ...(input.reasoningEffort !== undefined && { reasoningEffort: input.reasoningEffort }),
        })
        .onConflictDoUpdate({
          target: [userModel.userId, userModel.provider, userModel.slug],
          set: {
            name: input.displayName,
            contextWindow: input.contextWindow,
            maxOutput: input.maxOutput,
            inputPrice: input.inputPrice,
            outputPrice: input.outputPrice,
            ...(input.cacheWritePrice !== undefined && { cacheWritePrice: input.cacheWritePrice }),
            ...(input.cacheReadPrice !== undefined && { cacheReadPrice: input.cacheReadPrice }),
            ...(input.reasoningEffort !== undefined && { reasoningEffort: input.reasoningEffort }),
            updatedAt: new Date(),
          },
        })
        .returning();
      return toUserModelAsModel(row);
    },

    async updateUserModel(userId, id, input) {
      const [row] = await db
        .update(userModel)
        .set({
          ...(input.modelId !== undefined && { slug: input.modelId }),
          ...(input.displayName !== undefined && { name: input.displayName }),
          ...(input.contextWindow !== undefined && { contextWindow: input.contextWindow }),
          ...(input.maxOutput !== undefined && { maxOutput: input.maxOutput }),
          ...(input.inputPrice !== undefined && { inputPrice: input.inputPrice }),
          ...(input.outputPrice !== undefined && { outputPrice: input.outputPrice }),
          ...(input.cacheWritePrice !== undefined && { cacheWritePrice: input.cacheWritePrice }),
          ...(input.cacheReadPrice !== undefined && { cacheReadPrice: input.cacheReadPrice }),
          ...(input.reasoningEffort !== undefined && { reasoningEffort: input.reasoningEffort }),
          updatedAt: new Date(),
        })
        .where(and(eq(userModel.id, id), eq(userModel.userId, userId)))
        .returning();
      return row ? toUserModelAsModel(row) : null;
    },

    async removeUserModel(userId, id) {
      await db.delete(userModel).where(and(eq(userModel.id, id), eq(userModel.userId, userId)));
    },
  };
}
