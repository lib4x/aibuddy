import { eq } from "drizzle-orm";

import { AppError } from "@/lib/app-error";
import type { Database } from "@/db";
import { model } from "@/db/schema";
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
  };
}

export type ModelService = ReturnType<typeof createModelService>;
