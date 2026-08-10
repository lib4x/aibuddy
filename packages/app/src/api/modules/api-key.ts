import type { ApiKeyInfo, ApiKeyInput } from "@aibuddy/common";

import type { RequestFn } from "../request";

export function createApiKeyModule(request: RequestFn) {
  return {
    list: () => request<ApiKeyInfo[]>("/api/api-keys"),

    add: (input: ApiKeyInput) =>
      request<ApiKeyInfo>("/api/api-keys", {
        method: "POST",
        body: JSON.stringify(input),
      }),

    update: (provider: string, data: { enabled?: boolean; baseUrl?: string | null }) =>
      request<ApiKeyInfo>(`/api/api-keys/${provider}`, {
        method: "PATCH",
        body: JSON.stringify(data),
      }),

    remove: (provider: string) => request<void>(`/api/api-keys/${provider}`, { method: "DELETE" }),

    validate: (input: ApiKeyInput) =>
      request<{ valid: boolean; error?: string }>("/api/api-keys/validate", {
        method: "POST",
        body: JSON.stringify(input),
      }),
  };
}
