import type { BrowserExtensionPairing } from "../../contracts/browser-extension.contract";
import type { RequestFn } from "../request";

export function createBrowserExtensionModule(request: RequestFn) {
  return {
    getPairingToken: () => request<BrowserExtensionPairing>("/api/browser-extension/pairing-token"),
  };
}
