import { jwtClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

import { getAuthToken, setAuthToken } from "@zapvol/app";

export const authClient = createAuthClient({
  baseURL: typeof window !== "undefined" ? window.location.origin : "http://localhost:8001",
  plugins: [jwtClient()],
  fetchOptions: {
    // /api/auth/get-session 响应里 jwt 插件会写 set-auth-jwt (用 JWKS 私钥签的真 JWT),
    // 业务路由的鉴权凭证就是它。登录 / 注册成功后会触发 useSession 重新拉,
    // 这条 onResponse 就把 JWT 落到 localStorage。
    onResponse(ctx) {
      const token = ctx.response.headers.get("set-auth-jwt");
      if (token) setAuthToken(token);
    },
    // /api/auth/* 走 cookie(better-auth 内部 session middleware),
    // 这里给 authClient 自己的请求带上 Bearer 主要是为了未来 /api/auth/token 等
    // 需要鉴权的端点也能 work;cookie 同时存在不冲突。
    onRequest(ctx) {
      const token = getAuthToken();
      if (token) ctx.headers.set("Authorization", `Bearer ${token}`);
    },
  },
});
