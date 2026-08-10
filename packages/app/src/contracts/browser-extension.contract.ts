export interface BrowserExtensionPairing {
  /** Dev token format: `aibuddy-browser_<userId>`; later replaced by signed DB-issued tokens. */
  token: string;
  /** WebSocket URL the extension should connect to (e.g. wss://host/ws/browser). */
  serverUrl: string;
}

export interface BrowserExtensionClient {
  /** Fetch the current user's pairing credentials for the Browser Extension. */
  getPairingToken(): Promise<BrowserExtensionPairing>;
}
