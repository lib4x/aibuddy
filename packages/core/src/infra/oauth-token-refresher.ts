/**
 * OAuth Token Refresh adapter — handles token lifecycle.
 *
 * Server: refreshes via provider token endpoints
 * Desktop: no OAuth support (local MCP servers only), uses no-op adapter
 */

export interface OAuthTokens {
  access_token: string;
  refresh_token?: string;
  token_type?: string;
  expires_in?: number;
  obtained_at?: number;
}

export interface OAuthRefreshResult {
  tokens: OAuthTokens;
  updated: boolean;
}

export interface OAuthTokenRefresher {
  /**
   * Refresh token if expired. Returns the (possibly refreshed) tokens.
   * If refresh is not needed, returns the original tokens with updated=false.
   */
  refreshIfNeeded(
    serverName: string,
    credentialId: string,
    tokens: Record<string, string>,
    credentialUpdatedAt?: Date,
  ): Promise<OAuthRefreshResult>;

  /** Check if a credential string represents a valid (non-expired) authorization */
  isAuthorized(authType: string, credentialContent: string, credentialUpdatedAt?: Date): boolean;
}

/** No-op adapter for platforms without OAuth support (desktop) */
export function createNoOpOAuthTokenRefresher(): OAuthTokenRefresher {
  return {
    async refreshIfNeeded(_serverName, _credentialId, tokens) {
      return { tokens: tokens as unknown as OAuthTokens, updated: false };
    },
    isAuthorized(_authType, credentialContent) {
      return !!credentialContent && credentialContent !== "{}";
    },
  };
}
