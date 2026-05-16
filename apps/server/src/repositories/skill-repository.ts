import { and, eq } from "drizzle-orm";

import type { SkillSource } from "@zapvol/common";
import type { SkillEnabledRecord, SkillRepository } from "@zapvol/backend";

import type { Database } from "@/db";
import { systemSkillSetting, userSkillSetting } from "@/db/schemas";

/**
 * PG implementation of the DB-only `SkillRepository` — stores the enabled
 * flag per `(userId, name, source)` row and the system-level publish flag in
 * `system_skill_setting`. File IO lives in `R2SkillStorage`.
 */
export function createSkillRepository(db: Database): SkillRepository {
  return {
    async listEnabled(userId) {
      const rows = await db
        .select({ name: userSkillSetting.name, source: userSkillSetting.source, enabled: userSkillSetting.enabled })
        .from(userSkillSetting)
        .where(eq(userSkillSetting.userId, userId));

      return rows.map(
        (r): SkillEnabledRecord => ({
          name: r.name,
          source: r.source as SkillSource,
          enabled: r.enabled,
        }),
      );
    },

    async toggleEnabled(userId, name, source, enabled) {
      await db
        .insert(userSkillSetting)
        .values({ userId, name, source, enabled })
        .onConflictDoUpdate({
          target: [userSkillSetting.userId, userSkillSetting.name, userSkillSetting.source],
          set: { enabled, updatedAt: new Date() },
        });
    },

    async removeEnabled(userId, name, source) {
      await db
        .delete(userSkillSetting)
        .where(
          and(
            eq(userSkillSetting.userId, userId),
            eq(userSkillSetting.name, name),
            eq(userSkillSetting.source, source),
          ),
        );
    },

    async listGloballyDisabledSystemSkills() {
      const rows = await db
        .select({ name: systemSkillSetting.name })
        .from(systemSkillSetting)
        .where(eq(systemSkillSetting.enabled, false));
      return new Set(rows.map((r) => r.name));
    },

    async setSystemSkillEnabled(name, enabled) {
      await db
        .insert(systemSkillSetting)
        .values({ name, enabled })
        .onConflictDoUpdate({
          target: systemSkillSetting.name,
          set: { enabled, updatedAt: new Date() },
        });
    },
  };
}
