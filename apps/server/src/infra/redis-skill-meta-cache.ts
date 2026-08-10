/**
 * RedisSkillMetaCache — `SkillMetaCache` over the shared ioredis instance.
 *
 * Key layout:
 *   skill:meta:system               JSON-encoded SkillMetadata[]
 *   skill:meta:user:{userId}        JSON-encoded SkillMetadata[]
 *
 * TTL: 24h. Anything that mutates a scope (upload / delete) invalidates the
 * key explicitly, so TTL is just a backstop against orphaned cache entries
 * on partition / migration events.
 *
 * Error handling: Redis hiccups must never break the read path. Every method
 * swallows infrastructure errors and either returns `null` (get) or no-ops
 * (set / invalidate). The registry retries against storage on cache miss, so
 * a flaky cache degrades to "no caching" rather than "broken skills".
 */

import type Redis from "ioredis";

import type { SkillScope } from "@aibuddy/common";
import type { SkillMetaCache, SkillMetadata } from "@aibuddy/backend";

import { createLogger } from "@/lib/logger";

const log = createLogger("redis-skill-cache");

const DEFAULT_TTL_SEC = 60 * 60 * 24; // 24h

function keyFor(scope: SkillScope): string {
  return scope.kind === "system" ? "skill:meta:system" : `skill:meta:user:${scope.userId}`;
}

export interface RedisSkillMetaCacheOptions {
  ttlSeconds?: number;
}

export function createRedisSkillMetaCache(
  redis: Redis,
  options: RedisSkillMetaCacheOptions = {},
): SkillMetaCache<SkillMetadata> {
  const ttl = options.ttlSeconds ?? DEFAULT_TTL_SEC;

  return {
    async getScope(scope) {
      try {
        const raw = await redis.get(keyFor(scope));
        if (!raw) return null;
        const parsed = JSON.parse(raw) as SkillMetadata[];
        if (!Array.isArray(parsed)) return null;
        return parsed;
      } catch (err) {
        log.warn("cache.get_failed", { scope, error: err instanceof Error ? err.message : err });
        return null;
      }
    },

    async setScope(scope, metas) {
      try {
        // JSON.stringify is fine — `SkillMetadata` is pure data, no Dates / Maps.
        await redis.set(keyFor(scope), JSON.stringify(metas), "EX", ttl);
      } catch (err) {
        log.warn("cache.set_failed", { scope, error: err instanceof Error ? err.message : err });
      }
    },

    async invalidateScope(scope) {
      try {
        await redis.del(keyFor(scope));
      } catch (err) {
        log.warn("cache.invalidate_failed", { scope, error: err instanceof Error ? err.message : err });
      }
    },
  };
}
