import { ipcMain } from "electron";

export function registerCreditHandlers() {
  ipcMain.handle("credit:getBalance", async () => {
    // Desktop: credits are not applicable (local API keys)
    return {
      balance: 0,
      currency: "USD",
      updatedAt: new Date().toISOString(),
    };
  });

  ipcMain.handle("credit:getHistory", async (_event, _limit?: number) => {
    // Desktop: no credit transactions
    return [];
  });

  ipcMain.handle("credit:getSubscription", async () => {
    // Desktop: local-only, no subscription needed
    return {
      tier: "desktop",
      source: "local",
      startedAt: new Date().toISOString(),
      expiresAt: null,
    };
  });
}
