import { createMiddleware } from "hono/factory";

import { auth } from "@/auth";

export const requireAuth = createMiddleware(async (c, next) => {
  // jwt plugin 下 getSession 实际是解析 Authorization header 中的 JWT，无 session 存储
  const result = await auth.api.getSession({
    headers: c.req.raw.headers,
  });

  if (!result) {
    return c.json({ error: "Unauthorized" }, 401);
  }

  c.set("user", result.user);
  await next();
});
