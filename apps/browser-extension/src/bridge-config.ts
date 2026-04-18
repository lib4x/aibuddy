const CONFIG_STORAGE_KEY = "bridge_config";

/**
 * Dev default: loopback WS server on :8001. Overridable via Vite env at build time
 * (set in apps/browser-extension/.env.development), and at runtime by the pairing
 * message from the Web App. The web app always sends its own serverUrl on pairing,
 * so this default is only used when the user hasn't paired yet.
 */
export const DEFAULT_SERVER_URL =
  (import.meta.env.VITE_DEFAULT_SERVER_URL as string | undefined)?.trim() || "ws://localhost:8001/ws/browser";

/**
 * Where the popup "Connect" button opens as a fallback when the user isn't signed in
 * to the web app. Must match one of the origins listed in
 * `wxt.config.ts → externally_connectable.matches` so the page can post the pairing
 * message back to this extension via `chrome.runtime.sendMessage`.
 */
export const DEFAULT_WEB_PAIR_URL =
  (import.meta.env.VITE_DEFAULT_WEB_PAIR_URL as string | undefined)?.trim() || "http://localhost:8000/extension/pair";

/**
 * Origin used for the silent pairing fetch. With `host_permissions` for this origin
 * the popup can fetch `/api/browser-extension/pairing-token` credentialed and get the
 * response directly — no tab, no user click beyond the one already in the popup.
 */
export const DEFAULT_WEB_API_ORIGIN =
  (import.meta.env.VITE_DEFAULT_WEB_API_ORIGIN as string | undefined)?.trim() || "http://localhost:8000";

export interface BridgeConfig {
  serverUrl: string;
  pairingToken: string;
}

export async function readBridgeConfig(): Promise<BridgeConfig | null> {
  const stored = await browser.storage.local.get(CONFIG_STORAGE_KEY);
  const raw = stored[CONFIG_STORAGE_KEY];
  if (!raw || typeof raw !== "object") return null;
  const { serverUrl, pairingToken } = raw as Partial<BridgeConfig>;
  if (!serverUrl || !pairingToken) return null;
  return { serverUrl, pairingToken };
}

export async function writeBridgeConfig(config: BridgeConfig): Promise<void> {
  await browser.storage.local.set({ [CONFIG_STORAGE_KEY]: config });
}

export async function clearBridgeConfig(): Promise<void> {
  await browser.storage.local.remove(CONFIG_STORAGE_KEY);
}

export function onBridgeConfigChanged(listener: (next: BridgeConfig | null) => void): () => void {
  const handler = (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => {
    if (areaName !== "local" || !(CONFIG_STORAGE_KEY in changes)) return;
    const next = changes[CONFIG_STORAGE_KEY].newValue as Partial<BridgeConfig> | undefined;
    if (!next || !next.serverUrl || !next.pairingToken) {
      listener(null);
      return;
    }
    listener({ serverUrl: next.serverUrl, pairingToken: next.pairingToken });
  };
  chrome.storage.onChanged.addListener(handler);
  return () => chrome.storage.onChanged.removeListener(handler);
}
