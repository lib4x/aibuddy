import { eq } from "drizzle-orm";

import type { ApiKeyRepository, ApiKeyRow } from "@aibuddy/backend";

import type { DesktopDatabase } from "../db";
import { apiKey as apiKeyTable } from "../db/schemas";

function toRow(row: typeof apiKeyTable.$inferSelect): ApiKeyRow {
  return {
    id: row.id,
    provider: row.provider,
    key: row.encryptedKey, // stored encrypted — service layer handles decrypt via adapter
    baseUrl: row.baseUrl,
    enabled: row.enabled === 1,
    createdAt: row.createdAt,
  };
}

export function createApiKeyRepository(db: DesktopDatabase): ApiKeyRepository {
  return {
    async list() {
      return db.select().from(apiKeyTable).all().map(toRow);
    },

    async findByProvider(_userId, provider) {
      const row = db.select().from(apiKeyTable).where(eq(apiKeyTable.provider, provider)).get();
      if (!row) return null;
      return toRow(row);
    },

    async upsert(_userId, data) {
      const now = Date.now();
      const existing = db.select().from(apiKeyTable).where(eq(apiKeyTable.provider, data.provider)).get();

      if (existing) {
        db.update(apiKeyTable)
          .set({ encryptedKey: data.key, baseUrl: data.baseUrl ?? null, enabled: 1, updatedAt: now })
          .where(eq(apiKeyTable.provider, data.provider))
          .run();
        return toRow(db.select().from(apiKeyTable).where(eq(apiKeyTable.provider, data.provider)).get()!);
      }

      const id = crypto.randomUUID();
      db.insert(apiKeyTable)
        .values({
          id,
          provider: data.provider,
          encryptedKey: data.key,
          baseUrl: data.baseUrl ?? null,
          enabled: 1,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      return toRow(db.select().from(apiKeyTable).where(eq(apiKeyTable.id, id)).get()!);
    },

    async update(_userId, provider, data) {
      const now = Date.now();
      const updates: Record<string, unknown> = { updatedAt: now };
      if (data.enabled !== undefined) updates.enabled = data.enabled ? 1 : 0;
      if (data.baseUrl !== undefined) updates.baseUrl = data.baseUrl;

      db.update(apiKeyTable)
        .set(updates as typeof apiKeyTable.$inferInsert)
        .where(eq(apiKeyTable.provider, provider))
        .run();
      return toRow(db.select().from(apiKeyTable).where(eq(apiKeyTable.provider, provider)).get()!);
    },

    async remove(_userId, provider) {
      db.delete(apiKeyTable).where(eq(apiKeyTable.provider, provider)).run();
    },

    async listEnabled() {
      return db.select().from(apiKeyTable).where(eq(apiKeyTable.enabled, 1)).all().map(toRow);
    },
  };
}
