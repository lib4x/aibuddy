/**
 * Stateless JWT 验证 —— 业务路由的唯一鉴权入口。
 *
 * 用 jose 的 createRemoteJWKSet 抓 /api/auth/jwks 公钥并按 jose 内置 cache (默认
 * cooldown 30s / maxAge 10min)缓存。首次请求会击穿一次,之后纯本地验签,真正零
 * DB 查询。
 *
 * JWT payload 形如 better-auth jwt 插件默认的 `session.user`(id/email/name/…)
 * 加上 iat/sub/aud/iss/exp。AuthUser 直接从 payload 还原,不再依赖 session 表。
 */

import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";

import type { AuthUser } from "./types";

const issuer = process.env.BASE_URL || "http://localhost:8001";

const jwksUri = new URL(`${issuer.replace(/\/$/, "")}/api/auth/jwks`);
// jose 默认: cooldownDuration 30s,cacheMaxAge 10min,网络失败有 fallback
const JWKS = createRemoteJWKSet(jwksUri);

type UserPayload = JWTPayload & {
  email?: string;
  name?: string;
  image?: string | null;
  emailVerified?: boolean;
  createdAt?: string;
  updatedAt?: string;
};

/**
 * 从请求 headers 里抽 Bearer JWT 并验签,成功返回 AuthUser,否则 null。
 * 不抛错,验失败一律返回 null,由调用方决定 401 还是别的。
 */
export async function verifyJwt(headers: Headers): Promise<AuthUser | null> {
  const authHeader = headers.get("authorization");
  if (!authHeader) return null;
  if (authHeader.slice(0, 7).toLowerCase() !== "bearer ") return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;

  try {
    const { payload } = await jwtVerify<UserPayload>(token, JWKS, {
      issuer,
      audience: issuer,
    });
    if (!payload.sub) return null;
    return {
      id: payload.sub,
      email: payload.email ?? "",
      name: payload.name ?? "",
      image: payload.image ?? null,
      emailVerified: Boolean(payload.emailVerified),
      // JWT payload 里这俩是 ISO string,转回 Date;缺失就给 epoch 占位
      // (上游路由几乎只用 user.id,占位值不会被读到)
      createdAt: payload.createdAt ? new Date(payload.createdAt) : new Date(0),
      updatedAt: payload.updatedAt ? new Date(payload.updatedAt) : new Date(0),
    };
  } catch {
    return null;
  }
}
