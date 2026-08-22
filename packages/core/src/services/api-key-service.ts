import type { ApiKeyInfo } from "@aibuddy/common";

import { AppError } from "@aibuddy/errors";
import type { KeyEncryption } from "../infra/key-encryption";
import { getLogger } from "@aibuddy/logger";
import type { ApiKeyRepository, ApiKeyRow } from "../repositories/api-key-repository";

export interface ApiKeyValidateInput {
  provider: string;
  apiKey: string;
  baseUrl?: string;
}

export type ApiKeyValidator = (input: ApiKeyValidateInput) => Promise<{ valid: boolean; error?: string }>;

function maskKey(raw: string): string {
  if (raw.length <= 8) return "••••••••";
  return `${raw.slice(0, 4)}••••${raw.slice(-4)}`;
}

function toApiKeyInfo(row: ApiKeyRow, maskedKey: string): ApiKeyInfo {
  return {
    id: row.id,
    provider: row.provider,
    maskedKey,
    baseUrl: row.baseUrl ?? undefined,
    enabled: row.enabled,
    createdAt: row.createdAt,
  };
}

const log = getLogger("api-key-service");

export interface ApiKeyService {
  list(userId: string): Promise<ApiKeyInfo[]>;
  upsert(userId: string, data: { provider: string; apiKey: string; baseUrl?: string }): Promise<ApiKeyInfo>;
  update(
    userId: string,
    provider: string,
    data: { enabled?: boolean; baseUrl?: string | null },
  ): Promise<ApiKeyInfo>;
  remove(userId: string, provider: string): Promise<void>;
  validate(input: ApiKeyValidateInput): Promise<{ valid: boolean; error?: string }>;
  loadProviderKey(userId: string, provider: string): Promise<{ apiKey: string; baseUrl?: string } | null>;
  loadProviderKeys(userId: string): Promise<Record<string, { apiKey: string; baseUrl?: string }>>;
}

export function createApiKeyService(
  repo: ApiKeyRepository,
  encryption: KeyEncryption,
  validator?: ApiKeyValidator,
): ApiKeyService {
  return {
    async list(userId: string): Promise<ApiKeyInfo[]> {
      const rows = await repo.list(userId);
      return rows.map((r) => toApiKeyInfo(r, maskKey(encryption.decrypt(r.key))));
    },

    async upsert(userId: string, data: { provider: string; apiKey: string; baseUrl?: string }): Promise<ApiKeyInfo> {
      const encrypted = encryption.encrypt(data.apiKey);
      const row = await repo.upsert(userId, { provider: data.provider, key: encrypted, baseUrl: data.baseUrl });
      log.info("apiKey.upserted", { provider: data.provider, userId });
      return toApiKeyInfo(row, maskKey(data.apiKey));
    },

    async update(
      userId: string,
      provider: string,
      data: { enabled?: boolean; baseUrl?: string | null },
    ): Promise<ApiKeyInfo> {
      const existing = await repo.findByProvider(userId, provider);
      if (!existing) throw AppError.notFound("API key not found");
      const row = await repo.update(userId, provider, data);
      log.info("apiKey.updated", { provider, userId });
      return toApiKeyInfo(row, maskKey(encryption.decrypt(row.key)));
    },

    async remove(userId: string, provider: string): Promise<void> {
      const existing = await repo.findByProvider(userId, provider);
      if (!existing) throw AppError.notFound("API key not found");
      await repo.remove(userId, provider);
      log.info("apiKey.removed", { provider, userId });
    },

    async validate(input: ApiKeyValidateInput): Promise<{ valid: boolean; error?: string }> {
      if (validator) return validator(input);
      const valid = input.apiKey.length >= 10;
      return { valid, error: valid ? undefined : "API key format is invalid" };
    },

    async loadProviderKey(userId: string, provider: string): Promise<{ apiKey: string; baseUrl?: string } | null> {
      const row = await repo.findByProvider(userId, provider);
      if (!row || !row.enabled) return null;
      try {
        return { apiKey: encryption.decrypt(row.key), baseUrl: row.baseUrl ?? undefined };
      } catch {
        return null;
      }
    },

    async loadProviderKeys(userId: string): Promise<Record<string, { apiKey: string; baseUrl?: string }>> {
      const rows = await repo.listEnabled(userId);
      const result: Record<string, { apiKey: string; baseUrl?: string }> = {};
      for (const row of rows) {
        try {
          result[row.provider] = { apiKey: encryption.decrypt(row.key), baseUrl: row.baseUrl ?? undefined };
        } catch {
          // Skip keys that fail to decrypt
        }
      }
      return result;
    },
  };
}
