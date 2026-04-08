import { ipcMain } from "electron";

import type { CreditServiceInstance } from "@zapvol/backend";

const LOCAL_USER = "local-user";

export function registerCreditHandlers(creditService: CreditServiceInstance) {
  ipcMain.handle("credit:getBalance", async () => {
    return creditService.getBalance(LOCAL_USER);
  });

  ipcMain.handle("credit:getHistory", async (_event, limit?: number) => {
    return creditService.getHistory(LOCAL_USER, limit);
  });

  ipcMain.handle("credit:getSubscription", async () => {
    return creditService.getSubscription(LOCAL_USER);
  });
}
