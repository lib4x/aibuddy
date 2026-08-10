import type { ApiKeyInfo } from "@aibuddy/common";

import type { userApiKey } from "@/db/schemas";

type ApiKeyRow = typeof userApiKey.$inferSelect;

// ---- Helpers ----

function maskKey(key: string): string {
  if (key.length <= 8) return "****";
  return key.slice(0, 4) + "\u2026" + key.slice(-4);
}

// ---- DB -> API ----

export function toApiKeyInfo(row: ApiKeyRow): ApiKeyInfo {
  return {
    id: row.id,
    provider: row.provider,
    maskedKey: maskKey(row.apiKey),
    baseUrl: row.baseUrl ?? undefined,
    enabled: row.enabled,
    createdAt: row.createdAt.getTime(),
  };
}
