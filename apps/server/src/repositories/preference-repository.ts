import { and, desc, eq } from "drizzle-orm";

import type { PreferenceRepository } from "@aibuddy/backend";

import type { Database } from "@/db";
import { preference } from "@/db/schemas";

export function createPreferenceRepository(db: Database): PreferenceRepository {
  return {
    async findLatest(source) {
      const row = await db.query.preference.findFirst({
        where: and(eq(preference.sourceType, source.type), eq(preference.sourceId, source.id)),
        orderBy: desc(preference.createdAt),
      });
      return row?.preferences ?? null;
    },

    async insert(input) {
      await db.insert(preference).values({
        userId: input.userId,
        sourceType: input.source.type,
        sourceId: input.source.id,
        preferences: input.preferences,
      });
    },
  };
}
