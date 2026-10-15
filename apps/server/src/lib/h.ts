import { makeH } from "@aibuddy/http";

import { verifyJwt } from "./auth-jwt";
import { getUserRoles, getUserPermissions } from "./user-roles";

/**
 * Server-bound `h()` — the transport-neutral wrapper from `@aibuddy/http` with
 * the server's JWT authenticator + DB role lookup injected. Route files import
 * `h` from here unchanged.
 */
export const h = makeH({ authenticate: verifyJwt, getUserRoles, getUserPermissions });
