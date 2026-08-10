import type { BrowserExtensionClient, BrowserExtensionPairing } from "@aibuddy/app";

export function createBrowserExtensionClient(): BrowserExtensionClient {
  return {
    getPairingToken: (): Promise<BrowserExtensionPairing> =>
      window.electron.invoke("browser-extension:getPairingToken") as Promise<BrowserExtensionPairing>,
  };
}
