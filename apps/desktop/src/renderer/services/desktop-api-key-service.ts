import type { ApiKeyInfo, ApiKeyInput } from "@zapvol/common";
import type { ApiKeyService } from "@zapvol/app";

export function createDesktopApiKeyService(): ApiKeyService {
  return {
    list: (): Promise<ApiKeyInfo[]> => window.electron.invoke("apiKey:list"),

    add: (input: ApiKeyInput): Promise<ApiKeyInfo> => window.electron.invoke("apiKey:add", input),

    update: (provider: string, data: { enabled?: boolean; baseUrl?: string | null }): Promise<ApiKeyInfo> =>
      window.electron.invoke("apiKey:update", provider, data),

    remove: (provider: string): Promise<void> => window.electron.invoke("apiKey:remove", provider),

    validate: (input: ApiKeyInput): Promise<{ valid: boolean; error?: string }> =>
      window.electron.invoke("apiKey:validate", input),
  };
}
