import { makeRequireAuth } from "@aibuddy/http";

import { verifyJwt } from "@/lib/auth-jwt";

/**
 * Hono middleware 版本的 JWT 鉴权,给拿不到 h() ctx 的路由用
 * (multipart/form-data, SSE 流响应)。逻辑在 @aibuddy/http,这里注入 verifyJwt。
 */
export const requireAuth = makeRequireAuth(verifyJwt);
