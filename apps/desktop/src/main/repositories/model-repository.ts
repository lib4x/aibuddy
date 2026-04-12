import { asc, eq } from "drizzle-orm";

import type { Model, ModelTier } from "@zapvol/common";
import type { ModelRepository } from "@zapvol/backend";

import type { DesktopDatabase } from "../db";
import { apiKey as apiKeyTable, model } from "../db/schemas";

function toModel(row: typeof model.$inferSelect): Model {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    provider: row.provider,
    providers: JSON.parse(row.providers) as string[],
    contextWindow: row.contextWindow,
    maxOutput: row.maxOutput,
    inputPrice: row.inputPrice,
    outputPrice: row.outputPrice,
    threshold: row.threshold,
    minTier: row.minTier as Model["minTier"],
    capabilities: JSON.parse(row.capabilities) as Record<string, boolean>,
    enabled: row.enabled === 1,
    source: "byok",
  };
}

export function createModelRepository(db: DesktopDatabase): ModelRepository {
  return {
    async list() {
      return db.select().from(model).where(eq(model.enabled, 1)).orderBy(asc(model.sortOrder)).all().map(toModel);
    },

    async getBySlug(slug) {
      const row = db.select().from(model).where(eq(model.slug, slug)).get();
      if (!row) return null;
      return toModel(row);
    },

    async getById(id) {
      const row = db.select().from(model).where(eq(model.id, id)).get();
      if (!row) return null;
      return toModel(row);
    },

    async getTierConfig() {
      // Desktop: no tier system, grant all core tools (matches server "pro" tier)
      const defaultModel = db.select().from(model).where(eq(model.enabled, 1)).orderBy(asc(model.sortOrder)).get();
      if (!defaultModel) return null;
      return {
        tier: "pro" as ModelTier,
        defaultModelSlug: defaultModel.slug,
        defaultModelGatewayId: defaultModel.slug,
        defaultModelContextWindow: defaultModel.contextWindow,
        compactionModelSlug: defaultModel.slug,
        compactionModelGatewayId: defaultModel.slug,
        maxSteps: 30,
        allowedTools: [
          "ask_user_question",
          "write_todos",
          "complete",
          "confirm",
          "tavily_search",
          "filesystem",
          "execute",
          "load_skill",
        ],
        creditRate: 1000,
        overageStrategy: "allow",
        overageLimit: 0,
        monthlyCredits: 0,
      };
    },

    async getDefaultTier() {
      return "pro" as ModelTier;
    },

    async hasUserKey(_userId, provider) {
      const row = db.select().from(apiKeyTable).where(eq(apiKeyTable.provider, provider)).get();
      return !!row && row.enabled === 1;
    },
  };
}
