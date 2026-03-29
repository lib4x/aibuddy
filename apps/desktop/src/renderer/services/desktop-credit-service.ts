import type { CreditBalance, CreditTransaction, Subscription } from "@zapvol/common";
import type { CreditService } from "@zapvol/app";

export function createDesktopCreditService(): CreditService {
  return {
    getBalance: (): Promise<CreditBalance> => window.electron.invoke("credit:getBalance"),
    getHistory: (limit?: number): Promise<CreditTransaction[]> => window.electron.invoke("credit:getHistory", limit),
    getSubscription: (): Promise<Subscription> => window.electron.invoke("credit:getSubscription"),
  };
}
