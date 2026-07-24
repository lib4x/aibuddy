import { makeH } from "@zapvol/http";

import { verifyJwt } from "./auth-jwt";
import { getUserRoles } from "./user-roles";

/**
 * Server-bound `h()` — the transport-neutral wrapper from `@zapvol/http` with
 * the server's JWT authenticator + DB role lookup injected. Route files import
 * `h` from here unchanged.
 */
export const h = makeH({ authenticate: verifyJwt, getUserRoles });
