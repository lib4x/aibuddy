import { eq } from "drizzle-orm";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { jwt } from "better-auth/plugins";

import { webOrigins } from "@/lib/web-origins";

import { db } from "./db";
import * as schema from "./db/schemas";
import { user } from "./db/schemas";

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
    jwt({
      jwt: {
        // 长 token + 无 refresh —— 接受"删了 session 行也吊销不掉,要等 30d 到期"的代价
        // 想缩短到 15m 就要再加 refresh + access 双 token 套路
        expirationTime: "30d",
      },
    }),
  ],

  databaseHooks: {
    session: {
      create: {
        after: async (session) => {
          await db
            .update(user)
            .set({ lastLoginAt: new Date() })
            .where(eq(user.id, session.userId));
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
