import type { Hono } from "hono";

/**
 * Authenticated user.
 *
 * Matches better-auth's session `user` shape. Platform-neutral: the server
 * produces it from a verified JWT, the desktop from a fixed local identity —
 * both satisfy this interface, so every route/service downstream is one code
 * path. For full profile (roles, avatar, …) query the DB in the service layer.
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
 * Hono environment for the whole app. Gives type-safe `c.get("user")`.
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
 * Injectable authenticator — the single request-path difference between
 * platforms. server: `verifyJwt` (jose) · desktop: fixed local user.
 * Returns the user, or null to reject with 401.
 */
export type Authenticate = (headers: Headers) => Promise<AuthUser | null> | (AuthUser | null);

/**
 * Injectable role lookup for role-gated routes (`h({ auth: ["admin"] })` and
 * the standalone `requireRoles`). Kept out of the package so the DB query
 * lives in the app that owns the DB. Desktop may omit it (never hits a
 * role-gated route); absent → treated as no roles → 403.
 */
export type GetUserRoles = (userId: string) => Promise<string[]>;
