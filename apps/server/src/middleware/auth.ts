import { createMiddleware } from "hono/factory";

import { err } from "@zapvol/common";

import { verifyJwt } from "@/lib/auth-jwt";
import { RequestContext } from "@/lib/request-context";

/**
 * Hono middleware 版本的 JWT 鉴权。
 * 给那些拿不到 h() ctx(需要直接操作 c —— 比如 multipart/form-data, SSE 流响应)
 * 的路由用。h() 内部已自带这套逻辑,普通 JSON CRUD 路由继续用 h({ auth: true })。
 */
export const requireAuth = createMiddleware(async (c, next) => {
  const user = await verifyJwt(c.req.raw.headers);
  if (!user) {
    return c.json(err("UNAUTHORIZED", "Authentication required"), 401);
  }
  c.set("user", user);
  RequestContext.set({ userId: user.id });
  await next();
});
