import { and, eq } from "drizzle-orm";

import type { ApiKeyInfo } from "@zapvol/common";

import { AppError } from "@/lib/app-error";
import type { Database } from "@/db";
import { userApiKey } from "@/db/schema";
import { toApiKeyInfo } from "@/mappers/api-key-mapper";

export function createApiKeyService(db: Database) {
  /** Find a key by user + provider, throw NOT_FOUND if missing */
  async function findByProvider(userId: string, provider: string) {
    const row = await db.query.userApiKey.findFirst({
      where: and(eq(userApiKey.userId, userId), eq(userApiKey.provider, provider)),
    });
    if (!row) throw AppError.notFound("API key not found");
    return row;
  }

  return {
    async list(userId: string): Promise<ApiKeyInfo[]> {
      const rows = await db.query.userApiKey.findMany({
        where: eq(userApiKey.userId, userId),
        orderBy: (k, { asc }) => asc(k.createdAt),
      });

      return rows.map(toApiKeyInfo);
    },

    async upsert(userId: string, data: { provider: string; apiKey: string; baseUrl?: string }): Promise<ApiKeyInfo> {
      const existing = await db.query.userApiKey.findFirst({
        where: and(eq(userApiKey.userId, userId), eq(userApiKey.provider, data.provider)),
      });

      let row: typeof userApiKey.$inferSelect;

      if (existing) {
        const [updated] = await db
          .update(userApiKey)
          .set({
            apiKey: data.apiKey,
            baseUrl: data.baseUrl ?? null,
            enabled: true,
            updatedAt: new Date(),
          })
          .where(eq(userApiKey.id, existing.id))
          .returning();
        row = updated;
      } else {
        const [inserted] = await db
          .insert(userApiKey)
          .values({
            userId,
            provider: data.provider,
            apiKey: data.apiKey,
            baseUrl: data.baseUrl ?? null,
          })
          .returning();
        row = inserted;
      }

      return toApiKeyInfo(row);
    },

    async validate(_data: {
      provider: string;
      apiKey: string;
      baseUrl?: string;
    }): Promise<{ valid: boolean; error?: string }> {
      // TODO: implement actual provider validation (call provider API with the key)
      const valid = _data.apiKey.length >= 10;
      return { valid, error: valid ? undefined : "API key format is invalid" };
    },

    async update(
      userId: string,
      provider: string,
      data: { enabled?: boolean; baseUrl?: string | null },
    ): Promise<ApiKeyInfo> {
      const existing = await findByProvider(userId, provider);

      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (data.enabled !== undefined) updates.enabled = data.enabled;
      if (data.baseUrl !== undefined) updates.baseUrl = data.baseUrl;

      const [updated] = await db.update(userApiKey).set(updates).where(eq(userApiKey.id, existing.id)).returning();

      return toApiKeyInfo(updated);
    },

    async remove(userId: string, provider: string): Promise<void> {
      const existing = await findByProvider(userId, provider);
      await db.delete(userApiKey).where(eq(userApiKey.id, existing.id));
    },
  };
}

export type ApiKeyService = ReturnType<typeof createApiKeyService>;
