import { and, eq } from "drizzle-orm";

import type { ApiKeyRepository, ApiKeyRow } from "@aibuddy/backend";

import type { Database } from "@/db";
import { userApiKey } from "@/db/schemas";

function toRow(row: typeof userApiKey.$inferSelect): ApiKeyRow {
  return {
    id: row.id,
    provider: row.provider,
    key: row.apiKey,
    baseUrl: row.baseUrl,
    enabled: row.enabled,
    createdAt: row.createdAt.getTime(),
  };
}

export function createApiKeyRepository(db: Database): ApiKeyRepository {
  return {
    async list(userId) {
      const rows = await db.query.userApiKey.findMany({
        where: eq(userApiKey.userId, userId),
        orderBy: (k, { asc }) => asc(k.createdAt),
      });
      return rows.map(toRow);
    },

    async findByProvider(userId, provider) {
      const row = await db.query.userApiKey.findFirst({
        where: and(eq(userApiKey.userId, userId), eq(userApiKey.provider, provider)),
      });
      if (!row) return null;
      return toRow(row);
    },

    async upsert(userId, data) {
      const existing = await db.query.userApiKey.findFirst({
        where: and(eq(userApiKey.userId, userId), eq(userApiKey.provider, data.provider)),
      });

      if (existing) {
        const [updated] = await db
          .update(userApiKey)
          .set({ apiKey: data.key, baseUrl: data.baseUrl ?? null, enabled: true, updatedAt: new Date() })
          .where(eq(userApiKey.id, existing.id))
          .returning();
        return toRow(updated);
      }

      const [inserted] = await db
        .insert(userApiKey)
        .values({ userId, provider: data.provider, apiKey: data.key, baseUrl: data.baseUrl ?? null })
        .returning();
      return toRow(inserted);
    },

    async update(userId, provider, data) {
      const existing = await db.query.userApiKey.findFirst({
        where: and(eq(userApiKey.userId, userId), eq(userApiKey.provider, provider)),
      });
      if (!existing) throw new Error("API key not found");

      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (data.enabled !== undefined) updates.enabled = data.enabled;
      if (data.baseUrl !== undefined) updates.baseUrl = data.baseUrl;

      const [updated] = await db.update(userApiKey).set(updates).where(eq(userApiKey.id, existing.id)).returning();
      return toRow(updated);
    },

    async remove(userId, provider) {
      await db.delete(userApiKey).where(and(eq(userApiKey.userId, userId), eq(userApiKey.provider, provider)));
    },

    async listEnabled(userId) {
      const rows = await db.query.userApiKey.findMany({
        where: and(eq(userApiKey.userId, userId), eq(userApiKey.enabled, true)),
      });
      return rows.map(toRow);
    },
  };
}
