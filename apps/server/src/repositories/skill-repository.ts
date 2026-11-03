import { and, desc, eq, isNotNull, notInArray } from "drizzle-orm";

import type { SkillSource, UserTier } from "@aibuddy/common";
import type { SkillEnabledRecord, SkillRepository, SystemSkillRecord, SystemSkillRecordInput } from "@aibuddy/core";

import type { Database } from "@/db";
import { systemSkillSetting, user, userSkillSetting } from "@/db/schemas";

/**
 * PG implementation of `SkillRepository`. File IO lives in `R2SkillStorage`;
 * this layer owns:
 *   - per-user enable map (`user_skill_setting`)
 *   - system skill mirror (`system_skill_setting`) — publish flag, cached
 *     metadata, provenance. The mirror is reconciled from R2 by
 *     `adminService.refreshSystemSkillCache()` and at server boot.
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

    async listSystemSkillRecords(): Promise<SystemSkillRecord[]> {
      // LEFT JOIN — uploadedBy may be null (reconcile-created rows) or point
      // at a deleted user. Either case returns null `uploaderName`; the UI
      // falls back to "system" / "—".
      const rows = await db
        .select({
          name: systemSkillSetting.name,
          enabled: systemSkillSetting.enabled,
          description: systemSkillSetting.description,
          descriptionZh: systemSkillSetting.descriptionZh,
          minTier: systemSkillSetting.minTier,
          uploadedBy: systemSkillSetting.uploadedBy,
          uploaderName: user.name,
          uploadedAt: systemSkillSetting.uploadedAt,
          coverImageUrl: systemSkillSetting.coverImageUrl,
        })
        .from(systemSkillSetting)
        .leftJoin(user, eq(systemSkillSetting.uploadedBy, user.id))
        .orderBy(desc(systemSkillSetting.uploadedAt));

      return rows.map((r) => ({
        name: r.name,
        enabled: r.enabled,
        description: r.description,
        descriptionZh: r.descriptionZh,
        minTier: (r.minTier as UserTier | null) ?? null,
        uploadedBy: r.uploadedBy,
        uploaderName: r.uploaderName,
        uploadedAt: r.uploadedAt,
        coverImageUrl: r.coverImageUrl,
      }));
    },

    async upsertSystemSkillRecord(input: SystemSkillRecordInput) {
      // Preserve `uploadedAt` + `uploadedBy` on re-upload — the row remembers
      // its first uploader. Only metadata + `updatedAt` are refreshed.
      await db
        .insert(systemSkillSetting)
        .values({
          name: input.name,
          enabled: true,
          description: input.description,
          descriptionZh: input.descriptionZh,
          minTier: input.minTier,
          uploadedBy: input.uploadedBy,
        })
        .onConflictDoUpdate({
          target: systemSkillSetting.name,
          set: {
            description: input.description,
            descriptionZh: input.descriptionZh,
            minTier: input.minTier,
            updatedAt: new Date(),
          },
        });
    },

    async reconcileSystemSkills(snapshot: SystemSkillRecordInput[]) {
      const names = snapshot.map((s) => s.name);

      // Upsert in chunks via a single VALUES expression would be ideal; for a
      // small library (< 1000 skills) a per-row upsert is simpler and the
      // round-trip cost is negligible at this volume.
      for (const input of snapshot) {
        await db
          .insert(systemSkillSetting)
          .values({
            name: input.name,
            enabled: true,
            description: input.description,
            descriptionZh: input.descriptionZh,
            minTier: input.minTier,
            uploadedBy: input.uploadedBy,
          })
          .onConflictDoUpdate({
            target: systemSkillSetting.name,
            set: {
              description: input.description,
              descriptionZh: input.descriptionZh,
              minTier: input.minTier,
              // Don't touch enabled / uploadedAt / uploadedBy on reconcile —
              // admin's publish state and original provenance survive.
              updatedAt: new Date(),
            },
          });
      }

      // Delete orphan rows — name no longer present in R2. If snapshot is
      // empty (R2 scan failed or genuinely empty), skip the delete to avoid
      // wiping the table on a transient outage.
      if (names.length > 0) {
        await db.delete(systemSkillSetting).where(notInArray(systemSkillSetting.name, names));
      }
    },

    async deleteSystemSkillRecord(name) {
      await db.delete(systemSkillSetting).where(eq(systemSkillSetting.name, name));
    },

    async setSystemSkillCover(name, cover) {
      // Upsert so a cover can be set even before a reconcile has created the
      // row (defensive — normally the row exists from upload/reconcile).
      await db
        .insert(systemSkillSetting)
        .values({ name, enabled: true, coverImageUrl: cover?.url ?? null, coverImagePath: cover?.path ?? null })
        .onConflictDoUpdate({
          target: systemSkillSetting.name,
          set: { coverImageUrl: cover?.url ?? null, coverImagePath: cover?.path ?? null, updatedAt: new Date() },
        });
    },

    async listSystemSkillCovers() {
      const rows = await db
        .select({ name: systemSkillSetting.name, coverImageUrl: systemSkillSetting.coverImageUrl })
        .from(systemSkillSetting)
        .where(isNotNull(systemSkillSetting.coverImageUrl));
      return rows.flatMap((r) => (r.coverImageUrl ? [{ name: r.name, coverImageUrl: r.coverImageUrl }] : []));
    },
  };
}
