/**
 * Agent-runtime bootstrap — the process-global singletons any host that RUNS the
 * agent must initialize: the tool registry and the skill subsystem.
 *
 * The API (index.ts) and the BullMQ worker (worker.ts) are separate processes,
 * so EACH must call this. Without it a worker-run task finds an empty tool
 * registry (agents lose all their tools) and an unconfigured skill registry.
 */

import path from "node:path";

import { createFsSkillStorage, initToolRegistry } from "@aibuddy/core";
import {
  createInMemorySkillMetaCache,
  skillRegistry,
  type SkillMetaCache,
  type SkillMetadata,
  type SkillStorage,
} from "@aibuddy/skill";

import { logger } from "@/lib/logger";
import { createR2Client } from "@/lib/r2";
import { getRedisClient } from "@/lib/redis";
import { db } from "@/db";
import { createR2SkillStorage } from "@/infra/r2-skill-storage";
import { createRedisSkillMetaCache } from "@/infra/redis-skill-meta-cache";
import { createSkillRepository } from "@/repositories/skill-repository";

// R2 + Redis when configured (prod); fall back to local FS + in-memory cache for
// dev (so `pnpm dev:server` / the worker run without R2 / Redis env vars).
function buildSkillStorage(): SkillStorage {
  const r2 = createR2Client();
  if (r2.enabled) {
    logger.info("skill.storage", { backend: "r2" });
    return createR2SkillStorage(r2);
  }
  const systemDir = process.env.SKILLS_DIR ?? path.resolve(process.cwd(), "../../skills");
  const userBaseDir = path.join(process.cwd(), "data", "user-skills");
  logger.info("skill.storage", { backend: "fs", systemDir, userBaseDir });
  return createFsSkillStorage({ systemDir, userBaseDir });
}

function buildSkillMetaCache(): SkillMetaCache<SkillMetadata> {
  const redis = getRedisClient();
  if (redis) {
    logger.info("skill.cache", { backend: "redis" });
    return createRedisSkillMetaCache(redis);
  }
  logger.info("skill.cache", { backend: "memory" });
  return createInMemorySkillMetaCache<SkillMetadata>();
}

export interface InitAgentRuntimeOptions {
  /**
   * Reconcile R2 → `system_skill_setting` DB mirror at boot. API only — the mirror
   * feeds the admin skill list; the worker doesn't serve it, so it skips this.
   */
  reconcileSystemSkills?: boolean;
}

/**
 * Register core tools + configure and pre-warm the skill subsystem.
 * Call once per process, before it handles requests / runs jobs.
 */
export function initAgentRuntime(options?: InitAgentRuntimeOptions): void {
  // Core tools → module-level registry. Synchronous, so tools are available the
  // moment this returns.
  initToolRegistry();

  const skillRepo = createSkillRepository(db);
  skillRegistry.configure({
    storage: buildSkillStorage(),
    cache: buildSkillMetaCache(),
    // Short-lived per-call DB query exposing the admin-disabled set so the
    // registry can filter at read time.
    systemFlagsProvider: () => skillRepo.listGloballyDisabledSystemSkills(),
    logger,
  });

  // Pre-warm system skills so the first agent round doesn't pay R2 latency. On the
  // API, also reconcile R2 → the DB mirror (admin list) for anything published
  // out-of-band. Failures are swallowed — admin can retry via the UI "Refresh".
  void (async () => {
    await skillRegistry.init({ kind: "system" });
    if (!options?.reconcileSystemSkills) return;
    try {
      const metas = await skillRegistry.listMetas({ kind: "system" }, { fresh: true });
      await skillRepo.reconcileSystemSkills(
        metas.map((m) => ({
          name: m.name,
          description: m.description,
          descriptionZh: m.descriptionZh ?? null,
          minTier: m.minTier ?? null,
          uploadedBy: null,
        })),
      );
      logger.info("skill.boot_reconciled", { count: metas.length });
    } catch (err) {
      logger.warn(
        "skill.boot_reconcile_failed",
        { error: err instanceof Error ? err.message : String(err) },
        "system skill mirror reconcile failed at boot",
      );
    }
  })();
}
