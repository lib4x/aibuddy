/**
 * Pairing-token validator for the Browser Extension WS handshake.
 *
 * The extension sends a `pairingToken` in its `hello` message; the server
 * resolves it to a userId. This module provides a dev-only validator that
 * decodes tokens of the form `aibuddy-browser_<userId>`.
 *
 * Replace with a DB-backed validator (signed tokens issued from the app's
 * "Browser Extension" settings page) before production use.
 */

export interface BrowserPairingValidator {
  validate(pairingToken: string): Promise<{ userId: string } | null>;
}

const DEV_TOKEN_PREFIX = "aibuddy-browser_";

export function createDevBrowserPairingValidator(): BrowserPairingValidator {
  return {
    async validate(token) {
      if (!token.startsWith(DEV_TOKEN_PREFIX)) return null;
      const userId = token.slice(DEV_TOKEN_PREFIX.length).trim();
      if (!userId) return null;
      return { userId };
    },
  };
}

export function formatDevPairingToken(userId: string): string {
  return `${DEV_TOKEN_PREFIX}${userId}`;
}
