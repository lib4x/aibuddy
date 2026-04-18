import type { BrowserExtensionPairing, BrowserExtensionService } from "@zapvol/app";

export function createBrowserExtensionService(): BrowserExtensionService {
  return {
    getPairingToken: (): Promise<BrowserExtensionPairing> =>
      window.electron.invoke("browser-extension:getPairingToken") as Promise<BrowserExtensionPairing>,
  };
}
