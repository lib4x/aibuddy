import { and, asc, eq } from "drizzle-orm";

import { TOOL_CONFIG_METAS } from "@aibuddy/common";
import type { Model, ModelTier, ReasoningEffort } from "@aibuddy/common";
import type { ModelRepository } from "@aibuddy/core";

import type { DesktopDatabase } from "../db";
import { model } from "../db/schemas";

function toModel(row: typeof model.$inferSelect): Model {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    provider: row.provider,
    providers: JSON.parse(row.providers) as string[],
    // Desktop is BYOK-only; no platform gateway, no full gateway id needed.
    gatewayModelId: null,
    contextWindow: row.contextWindow,
    maxOutput: row.maxOutput,
    inputPrice: row.inputPrice,
    outputPrice: row.outputPrice,
    cacheWritePrice: row.cacheWritePrice,
    cacheReadPrice: row.cacheReadPrice,
    threshold: row.threshold,
    minTier: row.minTier as Model["minTier"],
    capabilities: JSON.parse(row.capabilities) as Record<string, boolean>,
    reasoningEffort: row.reasoningEffort as ReasoningEffort,
    enabled: row.enabled === 1,
    source: "byok",
  };
}

export function createModelRepository(db: DesktopDatabase): ModelRepository {
  return {
    async list() {
      return db.select().from(model).where(eq(model.enabled, 1)).orderBy(asc(model.sortOrder)).all().map(toModel);
    },

    async getSysModelBySlug(slug) {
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
      // Desktop is local + single-user + BYOK — there is no monetization tier, so
      // the user gets the top ("ultra") capability. Tools are gated by actual
      // RUNTIME CAPABILITY (a tool returns {} when its sandbox / MCP / service is
      // absent), NOT by a subscription tier. allowedTools is DERIVED from the
      // shared registry so every current + future tool is granted with zero drift
      // (the old hardcoded subset silently starved team / knowledge / memory).
      const defaultModel = db.select().from(model).where(eq(model.enabled, 1)).orderBy(asc(model.sortOrder)).get();
      if (!defaultModel) return null;
      return {
        tier: "ultra" as ModelTier,
        defaultModelSlug: defaultModel.slug,
        defaultModelGatewayId: defaultModel.slug,
        defaultModelContextWindow: defaultModel.contextWindow,
        compactionModelSlug: defaultModel.slug,
        compactionModelGatewayId: defaultModel.slug,
        compactionModelContextWindow: defaultModel.contextWindow,
        maxSteps: 200,
        allowedTools: TOOL_CONFIG_METAS.map((m) => m.key),
        creditRate: 1000,
        overageStrategy: "allow",
        overageLimit: 0,
        monthlyCredits: 0,
      };
    },

    async getDefaultTier() {
      return "ultra" as ModelTier;
    },

    async getUserModelBySlug(_userId, slug, provider) {
      const conditions = [eq(model.slug, slug)];
      if (provider) conditions.push(eq(model.provider, provider));
      const row = db
        .select()
        .from(model)
        .where(and(...conditions))
        .get();
      if (!row) return null;
      return {
        slug: row.slug,
        provider: row.provider,
        contextWindow: row.contextWindow,
        reasoningEffort: row.reasoningEffort as ReasoningEffort,
      };
    },

    // Desktop is BYOK-only and single-user: every row in `model` IS a user model,
    // so userId is ignored and these mirror the platform-model reads.
    async listUserModels() {
      return db.select().from(model).where(eq(model.enabled, 1)).orderBy(asc(model.sortOrder)).all().map(toModel);
    },

    async addUserModel(_userId, input) {
      const id = crypto.randomUUID();
      db.insert(model)
        .values({
          id,
          slug: input.modelId,
          name: input.displayName,
          provider: input.provider,
          providers: JSON.stringify([input.provider]),
          contextWindow: input.contextWindow,
          maxOutput: input.maxOutput,
          inputPrice: input.inputPrice,
          outputPrice: input.outputPrice,
          ...(input.cacheWritePrice !== undefined && { cacheWritePrice: input.cacheWritePrice }),
          ...(input.cacheReadPrice !== undefined && { cacheReadPrice: input.cacheReadPrice }),
          threshold: 0.8,
          minTier: "pro",
          capabilities: JSON.stringify({ tools: true }),
          ...(input.reasoningEffort !== undefined && { reasoningEffort: input.reasoningEffort }),
          enabled: 1,
          sortOrder: Date.now(),
        })
        .run();
      const row = db.select().from(model).where(eq(model.id, id)).get();
      if (!row) throw new Error("Inserted model row not found");
      return toModel(row);
    },

    async updateUserModel(_userId, id, input) {
      db.update(model)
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
        })
        .where(eq(model.id, id))
        .run();
      const row = db.select().from(model).where(eq(model.id, id)).get();
      return row ? toModel(row) : null;
    },

    async removeUserModel(_userId, id) {
      db.delete(model).where(eq(model.id, id)).run();
    },
  };
}
