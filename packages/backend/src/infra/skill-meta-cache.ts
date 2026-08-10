/**
 * SkillMetaCache — advisory cache for parsed skill metadata.
 *
 * Two implementations live outside this package's infra interface:
 *   - createInMemorySkillMetaCache() in this directory — default for tests / desktop
 *   - createRedisSkillMetaCache() in apps/server — production, multi-node
 *
 * Granularity is at the scope level, not per skill:
 *   - Listing is the dominant read; per-skill invalidation buys little
 *   - Upload / delete already requires a single scope's worth of consistency
 *   - Coarse invalidation keeps the contract small and side-effects obvious
 *
 * Cache miss is not an error — `getScope` returns `null` and the caller
 * (registry) falls back to storage. Cache failures (Redis down) MUST be
 * non-fatal in implementations; the cache is performance, not correctness.
 *
 * Generic parameter `T` avoids a cycle: this file does not import the
 * registry's `SkillMetadata`. The registry instantiates `SkillMetaCache<SkillMetadata>`
 * when it wires the cache, keeping infra → agent edges one-way.
 */

import type { SkillScope } from "@aibuddy/common";

export interface SkillMetaCache<T> {
  /**
   * Returns cached values for an entire scope, or `null` on miss / cache
   * unavailable. Implementations should swallow infrastructure errors and
   * return `null`.
   */
  getScope(scope: SkillScope): Promise<T[] | null>;

  /**
   * Replace the cache entry for a scope. Implementations choose TTL; the
   * contract guarantees the next `getScope` either returns these values or
   * misses (TTL-expired / evicted) — never returns stale data.
   */
  setScope(scope: SkillScope, values: T[]): Promise<void>;

  /**
   * Drop the cache entry for a scope, forcing the next `getScope` to miss.
   * Called after `writeSkill` / `deleteSkill` to keep cache consistent with
   * storage.
   */
  invalidateScope(scope: SkillScope): Promise<void>;
}

/**
 * In-memory implementation — module-scope Map keyed by serialized scope.
 *
 * Suitable for:
 *   - tests
 *   - desktop main process (single-node, no Redis)
 *   - server local development without a Redis
 *
 * NOT suitable for production server — multi-node deployments would let
 * different instances hold inconsistent caches.
 */
export function createInMemorySkillMetaCache<T>(): SkillMetaCache<T> {
  const store = new Map<string, T[]>();

  function key(scope: SkillScope): string {
    return scope.kind === "system" ? "system" : `user:${scope.userId}`;
  }

  return {
    async getScope(scope) {
      return store.get(key(scope)) ?? null;
    },
    async setScope(scope, values) {
      store.set(key(scope), values);
    },
    async invalidateScope(scope) {
      store.delete(key(scope));
    },
  };
}
