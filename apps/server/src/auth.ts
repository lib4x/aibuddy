import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { captcha, customSession, jwt } from "better-auth/plugins";
import { eq } from "drizzle-orm";

import { turnstileConfig } from "@/lib/turnstile";
import { getUserPermissions, getUserRolesDetailed } from "@/lib/user-roles";
import { webOrigins } from "@/lib/web-origins";

import { db } from "./db";
import * as schema from "./db/schemas";
import { rbacRole, rbacUserRole, user } from "./db/schemas";

export const auth = betterAuth({
  baseURL: process.env.BASE_URL || "http://localhost:8001",
  secret: process.env.BETTER_AUTH_SECRET || "dev-secret-change-in-production",
  trustedOrigins: webOrigins,

  database: drizzleAdapter(db, {
    provider: "pg",
    schema,
  }),

  // JWT 是业务路由的唯一鉴权凭证;cookie 只在 /api/auth/* 内部用来换 JWT。
  // /api/auth/get-session 响应里会带 set-auth-jwt 头,把签名好的 JWT 抛给浏览器。
  plugins: [
    ...(turnstileConfig.enabled
      ? [
          captcha({
            provider: "cloudflare-turnstile",
            secretKey: turnstileConfig.secretKey,
            endpoints: ["/sign-up/email", "/sign-in/email"],
          }),
        ]
      : []),
    jwt({
      jwt: {
        // 长 token + 无 refresh —— 接受"删了 session 行也吊销不掉,要等 30d 到期"的代价
        // 想缩短到 15m 就要再加 refresh + access 双 token 套路
        expirationTime: "30d",
      },
    }),
    // /api/auth/get-session 默认只回 better-auth 核心 user 字段(无角色)。前端据此做
    // 角色门控(如"管理后台"菜单),所以这里把用户的角色查出来挂到 session.user.roles 上。
    // 后端管理路由仍各自 getUserRoles 校验(不信任客户端);这只喂 UI。放在最后一个插件。
    customSession(async ({ user: sessionUser, session }) => {
      const [roles, permissions] = await Promise.all([
        getUserRolesDetailed(sessionUser.id),
        getUserPermissions(sessionUser.id),
      ]);
      return { user: { ...sessionUser, roles, permissions }, session };
    }),
  ],

  databaseHooks: {
    user: {
      create: {
        after: async (createdUser) => {
          // Every new signup (email/password AND OAuth) gets the built-in "user"
          // role, so no account is left role-less. "admin" is granted separately
          // (seed / admin UI). Idempotent via the partial unique index on
          // (user_id, role_id) WHERE source = 'manual'.
          try {
            const baseRole = await db.query.rbacRole.findFirst({ where: eq(rbacRole.id, "user") });
            if (!baseRole) {
              console.warn("[auth] built-in 'user' role missing — skipping default role grant");
              return;
            }
            await db
              .insert(rbacUserRole)
              .values({ userId: createdUser.id, roleId: baseRole.id, source: "manual" })
              .onConflictDoNothing();
          } catch (err) {
            console.error("[auth] failed to grant default 'user' role", err);
          }
        },
      },
    },
    session: {
      create: {
        after: async (session) => {
          await db.update(user).set({ lastLoginAt: new Date() }).where(eq(user.id, session.userId));
        },
      },
    },
  },

  emailAndPassword: {
    enabled: true,
    sendResetPassword: async ({ user, url }) => {
      // TODO: send email in production
      console.log(`[auth] Password reset for ${user.email}: ${url}`);
    },
  },

  socialProviders: {
    ...(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
      ? {
          google: {
            clientId: process.env.GOOGLE_CLIENT_ID,
            clientSecret: process.env.GOOGLE_CLIENT_SECRET,
          },
        }
      : {}),
    ...(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET
      ? {
          github: {
            clientId: process.env.GITHUB_CLIENT_ID,
            clientSecret: process.env.GITHUB_CLIENT_SECRET,
          },
        }
      : {}),
  },
});
