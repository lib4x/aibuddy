import { jwtClient } from "better-auth/client/plugins";
import { createAuthClient as createBetterAuthClient } from "better-auth/react";

import type { User } from "@aibuddy/common";
import { getAuthToken, setAuthToken, type AuthClient } from "@aibuddy/app";

// ── better-auth library client (module-level singleton) ──────────────
//
// fetch hooks must register exactly once, so this lives at module scope —
// `createAuthClient()` below uses it without re-instantiating.

const betterAuthClient = createBetterAuthClient({
  // Prod: point auth at the API domain (baked in at build). Dev/local: fall back to
  // same-origin so the Vite proxy forwards /api/auth to :8001.
  baseURL:
    import.meta.env.AIBUDDY_API_URL ||
    (typeof window !== "undefined" ? window.location.origin : "http://localhost:8001"),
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

// ── Project AuthClient adapter ──────────────────────────────────────

// Roles ride on the get-session response via the server's `customSession` plugin
// (see apps/server/src/auth.ts). signIn/signUp responses don't carry them, so
// `roles` is optional here — after login the session query refetches and fills
// them. Empty/absent roles → non-admin, which is what the admin gate should see.
function mapUser(u: {
  id: string;
  email: string;
  name: string | null;
  image?: string | null;
  permissions?: string[];
  roles?: { id: string; name: string; displayName?: string | null; level: number }[];
}): User {
  return {
    id: u.id,
    email: u.email,
    username: null,
    name: u.name,
    avatar: u.image ?? null,
    isInvited: false,
    isVerified: false,
    roles: (u.roles ?? []).map((r) => ({
      id: r.id,
      name: r.name,
      displayName: r.displayName ?? r.name,
      level: r.level,
    })),
    permissions: u.permissions ?? [],
    primaryAuthMethod: "credentials",
  };
}

export function createAuthClient(): AuthClient {
  return {
    async getTurnstileConfig() {
      const response = await fetch(`${import.meta.env.AIBUDDY_API_URL || ""}/api/auth/turnstile-config`, {
        cache: "no-store",
      });
      if (!response.ok) throw new Error("Failed to load security configuration");
      const result = await response.json();
      if (!result.success || !(result.data?.siteKey === null || typeof result.data?.siteKey === "string")) {
        throw new Error("Invalid security configuration");
      }
      return { siteKey: result.data.siteKey as string | null };
    },
    async login(credentials) {
      const { captchaToken, ...input } = credentials;
      const { data, error } = await betterAuthClient.signIn.email({
        ...input,
        fetchOptions: { headers: captchaToken ? { "x-captcha-response": captchaToken } : {} },
      });
      if (error || !data) throw new Error(error?.message || "Login failed");
      // signIn 响应没有 set-auth-jwt(jwt 插件 after-hook 只匹配 /get-session)。
      // 必须显式跑一次 getSession 让 JWT 落进 localStorage,否则后续 API 没 Bearer 一律 401。
      await betterAuthClient.getSession();
      return mapUser(data.user);
    },

    async register(input) {
      const { data, error } = await betterAuthClient.signUp.email({
        email: input.email,
        password: input.password,
        name: input.name || input.email.split("@")[0],
        fetchOptions: { headers: input.captchaToken ? { "x-captcha-response": input.captchaToken } : {} },
      });
      if (error || !data) throw new Error(error?.message || "Registration failed");
      await betterAuthClient.getSession();
      return mapUser(data.user);
    },

    async logout() {
      await betterAuthClient.signOut();
    },

    async getSession() {
      const { data } = await betterAuthClient.getSession();
      if (!data?.user) return null;
      return mapUser(data.user);
    },

    async forgotPassword(email) {
      // better-auth 的客户端方法名是 `requestPasswordReset`(对应 POST /request-password-reset)。
      // 不是 `forgetPassword` —— 那个名字只在 email-otp plugin 下作为
      // `authClient.forgetPassword.emailOtp` 存在,核心包没有。
      // 项目 AuthClient 契约保持 `forgotPassword`(语义合规英文),这一层做映射。
      const { error } = await betterAuthClient.requestPasswordReset({ email, redirectTo: "/reset-password" });
      if (error) throw new Error(error.message || "Failed to send reset email");
    },

    async resetPassword(token, password) {
      const { error } = await betterAuthClient.resetPassword({ newPassword: password, token });
      if (error) throw new Error(error.message || "Failed to reset password");
    },

    async loginWithOAuth(provider) {
      // callbackURL 必须是 App 域名下的绝对地址:OAuth 回调在 API 域名(api.aibuddy.day)上完成,
      // better-auth 的 302 会相对当前请求域名解析,相对 "/tasks" 会错跳到 api 域名。
      // window.location.origin 即用户当前所在的 App 域名(已在 WEB_ORIGINS/trustedOrigins 内)。
      await betterAuthClient.signIn.social({
        provider,
        callbackURL: `${window.location.origin}/tasks`,
      });
    },
  };
}
