import { eq } from "drizzle-orm";

import { DEFAULT_PLANNING_MODE, type AppSettings, type PlanningMode } from "@aibuddy/common";
import type { SettingRepository } from "@aibuddy/core";

import type { Database } from "@/db";
import { appSetting } from "@/db/schemas";

const SINGLETON_ID = "singleton";

export function createSettingRepository(db: Database): SettingRepository {
  async function get(): Promise<AppSettings> {
    const row = await db.query.appSetting.findFirst({ where: eq(appSetting.id, SINGLETON_ID) });
    return {
      defaultModelSlug: row?.defaultModelSlug ?? null,
      defaultModelProvider: row?.defaultModelProvider ?? null,
      defaultPlanningMode: (row?.defaultPlanningMode as PlanningMode | undefined) ?? DEFAULT_PLANNING_MODE,
    };
  }

  return {
    get,
    async update(patch: Partial<AppSettings>): Promise<AppSettings> {
      const set: Partial<typeof appSetting.$inferInsert> = { updatedAt: new Date() };
      if (patch.defaultModelSlug !== undefined) set.defaultModelSlug = patch.defaultModelSlug;
      if (patch.defaultModelProvider !== undefined) set.defaultModelProvider = patch.defaultModelProvider;
      if (patch.defaultPlanningMode !== undefined) set.defaultPlanningMode = patch.defaultPlanningMode;
      await db
        .insert(appSetting)
        .values({ id: SINGLETON_ID, ...set })
        .onConflictDoUpdate({ target: appSetting.id, set });
      return get();
    },
  };
}
