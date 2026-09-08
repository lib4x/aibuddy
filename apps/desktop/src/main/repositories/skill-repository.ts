import { randomUUID } from "crypto";
import { and, eq } from "drizzle-orm";

import type { SkillSource } from "@aibuddy/common";
import type { SkillEnabledRecord, SkillRepository } from "@aibuddy/core";

import type { DesktopDatabase } from "../db";
import { userSkillSetting } from "../db/schemas";

/**
 * SQLite implementation of the DB-only `SkillRepository`.
 *
 * Single-user database — `userId` is recorded for symmetry with the PG schema
 * but functionally ignored at filter time (all rows are this user's).
 */
export function createSkillRepository(db: DesktopDatabase): SkillRepository {
  return {
    async listEnabled(_userId) {
      const rows = db
        .select({ name: userSkillSetting.name, source: userSkillSetting.source, enabled: userSkillSetting.enabled })
        .from(userSkillSetting)
        .all();

      return rows.map(
        (r): SkillEnabledRecord => ({
          name: r.name,
          source: r.source as SkillSource,
          enabled: r.enabled === 1,
        }),
      );
    },

    async toggleEnabled(_userId, name, source, enabled) {
      const now = Date.now();
      const existing = db
        .select()
        .from(userSkillSetting)
        .where(and(eq(userSkillSetting.name, name), eq(userSkillSetting.source, source)))
        .get();

      if (existing) {
        db.update(userSkillSetting)
          .set({ enabled: enabled ? 1 : 0, updatedAt: now })
          .where(eq(userSkillSetting.id, existing.id))
          .run();
      } else {
        db.insert(userSkillSetting)
          .values({ id: randomUUID(), name, source, enabled: enabled ? 1 : 0, createdAt: now, updatedAt: now })
          .run();
      }
    },

    async removeEnabled(_userId, name, source) {
      db.delete(userSkillSetting)
        .where(and(eq(userSkillSetting.name, name), eq(userSkillSetting.source, source)))
        .run();
    },

    // Desktop has no admin surface — system skills are vendored read-only with
    // the app bundle and there's no UI to publish/unpublish. Always-empty set
    // means "nothing globally disabled", i.e., every system skill is visible.
    async listGloballyDisabledSystemSkills() {
      return new Set<string>();
    },

    async setSystemSkillEnabled(_name, _enabled) {
      // Intentionally a no-op on desktop — admin flow doesn't exist here.
    },

    // The system skill mirror is server-only — desktop has no admin surface
    // and bundles system skills as read-only assets. These stubs satisfy the
    // shared interface; the desktop admin code path that would call them
    // doesn't exist.
    async listSystemSkillRecords() {
      return [];
    },

    async upsertSystemSkillRecord(_input) {
      // no-op
    },

    async reconcileSystemSkills(_snapshot) {
      // no-op
    },

    async deleteSystemSkillRecord(_name) {
      // no-op
    },

    async setSystemSkillCover(_name, _cover) {
      // no-op — no admin surface / system mirror on desktop.
    },

    async listSystemSkillCovers() {
      return [];
    },
  };
}
