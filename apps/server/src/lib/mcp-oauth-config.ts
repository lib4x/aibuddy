import { createLogger } from "./logger";

const log = createLogger("mcp-oauth-config");

// ============================================================================
// Types
// ============================================================================

export interface McpOAuthConfig {
  clientId: string;
  clientSecret: string;
  authorizationUrl: string;
  tokenUrl: string;
  scope: string;
}

// ============================================================================
// Provider configs
// ============================================================================

function buildProviderConfigs(): Record<string, McpOAuthConfig | undefined> {
  const configs: Record<string, McpOAuthConfig | undefined> = {};

  // Linear
  if (process.env.LINEAR_CLIENT_ID && process.env.LINEAR_CLIENT_SECRET) {
    configs.linear = {
      clientId: process.env.LINEAR_CLIENT_ID,
      clientSecret: process.env.LINEAR_CLIENT_SECRET,
      authorizationUrl: "https://linear.app/oauth/authorize",
      tokenUrl: "https://api.linear.app/oauth/token",
      scope: "read write",
    };
    log.info("mcp-oauth.provider_registered", { provider: "linear" });
  }

  // Generic pattern: MCP_OAUTH_{PROVIDER}_CLIENT_ID / MCP_OAUTH_{PROVIDER}_CLIENT_SECRET
  // Add more providers here as needed.

  return configs;
}

const providerConfigs = buildProviderConfigs();

/**
 * Get OAuth config for a provider by name (case-insensitive).
 * Returns undefined if the provider is not configured.
 */
export function getMcpOAuthConfig(provider: string): McpOAuthConfig | undefined {
  return providerConfigs[provider.toLowerCase()];
}
