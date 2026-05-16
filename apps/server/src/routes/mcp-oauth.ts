import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { Hono } from "hono";

import { createMcpService } from "@zapvol/backend";

import { injectCredentials } from "@/lib/inject-credentials";
import { createLogger } from "@/lib/logger";
import { getMcpOAuthConfig } from "@/lib/mcp-oauth-config";
import type { AppEnv, AuthUser } from "@/lib/types";
import { auth } from "@/auth";
import { db } from "@/db";
import { mcpServer } from "@/db/schemas";
import { createServerOAuthTokenRefresher } from "@/infra/server-oauth-refresher";
import { createMcpRepository } from "@/repositories/mcp-repository";

const log = createLogger("mcp-oauth");

const app = new Hono<AppEnv>();
const mcpService = createMcpService(
  createMcpRepository(db),
  createServerOAuthTokenRefresher(),
  injectCredentials,
  createLogger("mcp-oauth"),
);

// ============================================================================
// HMAC state signing — prevents CSRF / state tampering
// ============================================================================

const OAUTH_STATE_SECRET = process.env.BETTER_AUTH_SECRET || "dev-secret-change-in-production";

function signState(payload: Record<string, unknown>): string {
  const json = JSON.stringify(payload);
  const encoded = Buffer.from(json).toString("base64url");
  const hmac = crypto.createHmac("sha256", OAUTH_STATE_SECRET).update(encoded).digest("base64url");
  return `${encoded}.${hmac}`;
}

function verifyState(state: string): Record<string, unknown> | null {
  const dotIndex = state.lastIndexOf(".");
  if (dotIndex === -1) return null;

  const encoded = state.slice(0, dotIndex);
  const signature = state.slice(dotIndex + 1);

  const expectedHmac = crypto.createHmac("sha256", OAUTH_STATE_SECRET).update(encoded).digest("base64url");

  const sigBuf = Buffer.from(signature);
  const expectedBuf = Buffer.from(expectedHmac);

  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const json = Buffer.from(encoded, "base64url").toString("utf-8");
    return JSON.parse(json);
  } catch {
    return null;
  }
}

// ============================================================================
// GET /api/mcp-oauth/authorize
// ============================================================================

app.get("/authorize", async (c) => {
  // 例外:此端点由 window.location.href 跳转触发,浏览器导航无法携带 Authorization
  // header,只能用 cookie。better-auth 登录流程依旧会写 session cookie,这里复用。
  const session = await auth.api.getSession({ headers: c.req.raw.headers });
  if (!session) {
    return c.json({ error: "Authentication required" }, 401);
  }
  const user = session.user as AuthUser;

  const provider = c.req.query("provider");
  const mcpServerId = c.req.query("mcpServerId");

  if (!provider || !mcpServerId) {
    return c.json({ error: "Missing provider or mcpServerId query params" }, 400);
  }

  // Look up the MCP server to verify it exists and is OAuth
  const server = await db.query.mcpServer.findFirst({
    where: eq(mcpServer.id, mcpServerId),
  });

  if (!server) {
    return c.json({ error: "MCP server not found" }, 404);
  }

  if (server.authType !== "oauth") {
    return c.json({ error: "MCP server does not use OAuth" }, 400);
  }

  // Get OAuth config for this provider
  const oauthConfig = getMcpOAuthConfig(provider);
  if (!oauthConfig) {
    log.warn("mcp-oauth.provider_not_configured", { provider });
    return c.json({ error: `OAuth provider "${provider}" is not configured` }, 400);
  }

  const baseUrl = process.env.OAUTH_REDIRECT_BASE_URL || process.env.PUBLIC_URL || "http://localhost:8000";
  const redirectUri = `${baseUrl}/api/mcp-oauth/callback`;

  // Build signed state
  const state = signState({
    userId: user.id,
    mcpServerId,
    provider,
    returnUrl: "/toolkit/mcp",
    ts: Date.now(),
  });

  const params = new URLSearchParams({
    client_id: oauthConfig.clientId,
    redirect_uri: redirectUri,
    scope: oauthConfig.scope,
    state,
    response_type: "code",
    prompt: "consent",
  });

  const authorizationUrl = `${oauthConfig.authorizationUrl}?${params.toString()}`;

  log.info("mcp-oauth.authorize_redirect", {
    userId: user.id,
    provider,
    mcpServerId,
  });

  return c.redirect(authorizationUrl, 302);
});

// ============================================================================
// GET /api/mcp-oauth/callback
// ============================================================================

app.get("/callback", async (c) => {
  const code = c.req.query("code");
  const stateParam = c.req.query("state");
  const error = c.req.query("error");

  // Handle OAuth provider errors (e.g. user denied access)
  if (error) {
    log.warn("mcp-oauth.provider_error", { error, description: c.req.query("error_description") });
    return c.redirect("/toolkit/mcp?oauth_error=denied", 302);
  }

  if (!code || !stateParam) {
    log.warn("mcp-oauth.callback_missing_params");
    return c.redirect("/toolkit/mcp?oauth_error=invalid_request", 302);
  }

  // Verify and decode state
  const state = verifyState(stateParam);
  if (!state) {
    log.warn("mcp-oauth.invalid_state_signature");
    return c.redirect("/toolkit/mcp?oauth_error=invalid_state", 302);
  }

  const { userId, mcpServerId, provider, returnUrl } = state as {
    userId: string;
    mcpServerId: string;
    provider: string;
    returnUrl: string;
  };

  // Check state age (10 minutes max)
  const ts = state.ts as number;
  if (Date.now() - ts > 10 * 60 * 1000) {
    log.warn("mcp-oauth.expired_state", { userId, provider });
    return c.redirect(`${returnUrl || "/toolkit/mcp"}?oauth_error=expired`, 302);
  }

  // Get OAuth config
  const oauthConfig = getMcpOAuthConfig(provider);
  if (!oauthConfig) {
    log.error("mcp-oauth.provider_missing_on_callback", { provider });
    return c.redirect(`${returnUrl || "/toolkit/mcp"}?oauth_error=config_error`, 302);
  }

  const baseUrl = process.env.OAUTH_REDIRECT_BASE_URL || process.env.PUBLIC_URL || "http://localhost:8000";
  const redirectUri = `${baseUrl}/api/mcp-oauth/callback`;

  // Exchange code for tokens
  try {
    const tokenResponse = await fetch(oauthConfig.tokenUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: oauthConfig.clientId,
        client_secret: oauthConfig.clientSecret,
        redirect_uri: redirectUri,
      }),
    });

    if (!tokenResponse.ok) {
      const errorBody = await tokenResponse.text();
      log.error("mcp-oauth.token_exchange_failed", {
        provider,
        status: tokenResponse.status,
        body: errorBody,
      });
      return c.redirect(`${returnUrl || "/toolkit/mcp"}?oauth_error=token_exchange_failed`, 302);
    }

    const tokens = (await tokenResponse.json()) as Record<string, unknown>;

    // Save tokens as credentials (include obtained_at for refresh logic)
    const credentials: Record<string, string> = { obtained_at: String(Date.now()) };
    if (tokens.access_token) credentials.access_token = String(tokens.access_token);
    if (tokens.refresh_token) credentials.refresh_token = String(tokens.refresh_token);
    if (tokens.token_type) credentials.token_type = String(tokens.token_type);
    if (tokens.expires_in) credentials.expires_in = String(tokens.expires_in);
    if (tokens.scope) credentials.scope = String(tokens.scope);

    await mcpService.saveCredential(userId, mcpServerId, credentials);

    log.info("mcp-oauth.tokens_saved", { userId, provider, mcpServerId });

    return c.redirect(`${returnUrl || "/toolkit/mcp"}?oauth_success=true`, 302);
  } catch (err) {
    log.error("mcp-oauth.token_exchange_error", {
      provider,
      error: err instanceof Error ? err.message : String(err),
    });
    return c.redirect(`${returnUrl || "/toolkit/mcp"}?oauth_error=exchange_error`, 302);
  }
});

export default app;
