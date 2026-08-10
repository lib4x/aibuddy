import { AppError } from "@aibuddy/backend";
import type { OAuthTokenRefresher } from "@aibuddy/backend";

import { createLogger } from "@/lib/logger";
import { getMcpOAuthConfig } from "@/lib/mcp-oauth-config";

const log = createLogger("oauth-adapter");

export function createServerOAuthTokenRefresher(): OAuthTokenRefresher {
  return {
    async refreshIfNeeded(serverName, _credentialId, tokens, credentialUpdatedAt) {
      if (!tokens.refresh_token) return { tokens: tokens as any, updated: false };

      const expiresIn = Number(tokens.expires_in);
      if (!expiresIn) return { tokens: tokens as any, updated: false };

      const obtainedAt = Number(tokens.obtained_at) || credentialUpdatedAt?.getTime() || 0;
      if (!obtainedAt) return { tokens: tokens as any, updated: false };

      const expiresAt = obtainedAt + expiresIn * 1000;
      if (Date.now() < expiresAt - 60_000) return { tokens: tokens as any, updated: false };

      const oauthConfig = getMcpOAuthConfig(serverName);
      if (!oauthConfig) return { tokens: tokens as any, updated: false };

      log.info("oauth.refreshing_token", { serverName });

      const response = await fetch(oauthConfig.tokenUrl, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: tokens.refresh_token,
          client_id: oauthConfig.clientId,
          client_secret: oauthConfig.clientSecret,
        }),
      });

      if (!response.ok) {
        const body = await response.text();
        log.error("oauth.refresh_failed", { serverName, status: response.status, body });
        throw AppError.validation(`OAuth token refresh failed (${response.status}). Please re-authorize.`);
      }

      const newTokens = (await response.json()) as Record<string, unknown>;
      const refreshed = {
        access_token: String(newTokens.access_token),
        obtained_at: Date.now(),
        expires_in: newTokens.expires_in ? Number(newTokens.expires_in) : undefined,
        refresh_token: newTokens.refresh_token ? String(newTokens.refresh_token) : tokens.refresh_token,
        token_type: newTokens.token_type ? String(newTokens.token_type) : tokens.token_type,
      };

      log.info("oauth.token_refreshed", { serverName });
      return { tokens: refreshed, updated: true };
    },

    isAuthorized(authType, credentialContent, credentialUpdatedAt) {
      if (!credentialContent || credentialContent === "{}" || credentialContent === "") return false;
      if (authType !== "oauth") return true;

      try {
        const tokens = JSON.parse(credentialContent) as Record<string, unknown>;
        if (!tokens.access_token) return false;
        const expiresIn = Number(tokens.expires_in);
        if (!expiresIn) return true;
        const obtainedAt = Number(tokens.obtained_at) || credentialUpdatedAt?.getTime() || 0;
        if (!obtainedAt) return true;
        return Date.now() < obtainedAt + expiresIn * 1000;
      } catch {
        return false;
      }
    },
  };
}
