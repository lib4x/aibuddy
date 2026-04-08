/**
 * API Key Repository — DB CRUD only.
 * Stores keys as-is (encryption/decryption handled by service + EncryptionAdapter).
 */

export interface ApiKeyRow {
  id: string;
  provider: string;
  key: string;
  baseUrl: string | null;
  enabled: boolean;
  createdAt: number;
}

export interface ApiKeyRepository {
  list(userId: string): Promise<ApiKeyRow[]>;
  upsert(userId: string, data: { provider: string; key: string; baseUrl?: string }): Promise<ApiKeyRow>;
  update(userId: string, provider: string, data: { enabled?: boolean; baseUrl?: string | null }): Promise<ApiKeyRow>;
  remove(userId: string, provider: string): Promise<void>;
  findByProvider(userId: string, provider: string): Promise<ApiKeyRow | null>;
  listEnabled(userId: string): Promise<ApiKeyRow[]>;
}
