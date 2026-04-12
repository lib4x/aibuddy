import type { Hono } from "hono";

/**
 * Authenticated user from better-auth session.
 *
 * This matches what better-auth's getSession() returns.
 * For full user profile (username, avatar, roles, etc.), query the DB in the service layer.
 */
export interface AuthUser {
  id: string;
  email: string;
  name: string;
  image?: string | null;
  emailVerified: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Hono environment type for the entire app.
 * Provides type-safe c.get("user") in all handlers.
 */
export type AppEnv = {
  Variables: {
    user: AuthUser;
  };
};

/**
 * Type-safe Hono app instance.
 */
export type App = Hono<AppEnv>;

/**
 * Background task tracker — ensures async work completes after the response is sent.
 *
 * - Node.js (long-running): no-op, event loop keeps promises alive.
 * - Cloudflare Workers: pass `c.executionCtx.waitUntil`.
 */
export type DeferTask = (promise: Promise<unknown>) => void;
