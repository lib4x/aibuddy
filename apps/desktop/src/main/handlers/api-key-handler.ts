import { ipcMain } from "electron";

import type { ApiKeyInput } from "@zapvol/common";
import type { ApiKeyServiceInstance } from "@zapvol/backend";

const LOCAL_USER = "local-user";

export function registerApiKeyHandlers(apiKeyService: ApiKeyServiceInstance) {
  ipcMain.handle("apiKey:list", async () => {
    return apiKeyService.list(LOCAL_USER);
  });

  ipcMain.handle("apiKey:add", async (_event, input: ApiKeyInput) => {
    return apiKeyService.upsert(LOCAL_USER, input);
  });

  ipcMain.handle(
    "apiKey:update",
    async (_event, provider: string, data: { enabled?: boolean; baseUrl?: string | null }) => {
      return apiKeyService.update(LOCAL_USER, provider, data);
    },
  );

  ipcMain.handle("apiKey:remove", async (_event, provider: string) => {
    return apiKeyService.remove(LOCAL_USER, provider);
  });

  ipcMain.handle("apiKey:validate", async (_event, input: ApiKeyInput) => {
    return apiKeyService.validate(input);
  });
}
