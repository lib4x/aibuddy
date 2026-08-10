import { eq, or } from "drizzle-orm";

import { AppError } from "@aibuddy/backend";

import { createLogger } from "@/lib/logger";
import { lookupOpenRouterModel } from "@/lib/openrouter";
import type { Database } from "@/db";
import { model, tierConfig } from "@/db/schemas";
import { toAdminModel, toAdminModelSummary } from "@/mappers/admin-mapper";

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
      return lookupOpenRouterModel(openRouterId);
    },
  };
}
