import { and, eq } from "drizzle-orm";

import type { ModelTier } from "@zapvol/common";
import type { ModelRepository } from "@zapvol/backend";

import type { Database } from "@/db";
import { model, tierConfig, userApiKey, userModel } from "@/db/schemas";
import { toModel } from "@/mappers/model-mapper";

export function createModelRepository(db: Database): ModelRepository {
  return {
    async list() {
      const rows = await db.query.model.findMany({
        where: eq(model.enabled, true),
        orderBy: (m, { asc }) => asc(m.sortOrder),
      });
      return rows.map(toModel);
    },

    async getBySlug(slug) {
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

    async hasUserKey(userId, provider) {
      const key = await db.query.userApiKey.findFirst({
        where: and(eq(userApiKey.userId, userId), eq(userApiKey.provider, provider)),
      });
      return !!key?.enabled;
    },

    async getUserModelBySlug(userId, slug) {
      const row = await db.query.userModel.findFirst({
        where: and(eq(userModel.userId, userId), eq(userModel.slug, slug)),
      });
      if (!row) return null;
      return { slug: row.slug, provider: row.provider, contextWindow: row.contextWindow };
    },
  };
}
