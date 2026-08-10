import { eq } from "drizzle-orm";

import { AppError } from "@aibuddy/backend";

import { createLogger } from "@/lib/logger";
import type { Database } from "@/db";
import { tierConfig } from "@/db/schemas";
import { toAdminTierConfig } from "@/mappers/admin-mapper";

const log = createLogger("admin-tier-config");

export function createAdminTierConfigService(db: Database) {
  return {
    async listTierConfigs() {
      const rows = await db.query.tierConfig.findMany({
        orderBy: (t, { asc }) => asc(t.sortOrder),
      });
      return rows.map(toAdminTierConfig);
    },

    async updateTierConfig(tier: string, data: Record<string, unknown>) {
      const existing = await db.query.tierConfig.findFirst({
        where: eq(tierConfig.tier, tier),
      });
      if (!existing) {
        log.error("admin.tierConfig.notFound", { tier });
        throw AppError.notFound("Tier config not found");
      }

      await db
        .update(tierConfig)
        .set({ ...data, updatedAt: new Date() } as Partial<typeof tierConfig.$inferInsert>)
        .where(eq(tierConfig.tier, tier));
      log.info("admin.tierConfig.updated", { tier });

      return null;
    },
  };
}
