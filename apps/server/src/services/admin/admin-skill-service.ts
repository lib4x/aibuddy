import {
  isTierAccessible,
  type ModelTier,
  type Skill,
  type SkillDetail,
  type SkillFile,
  type SkillScope,
} from "@zapvol/common";
import { AppError, skillRegistry, type SkillRepository } from "@zapvol/backend";

import { createLogger } from "@/lib/logger";

/**
 * Admin-only management of the **system** skill scope.
 *
 * System skills are vendored knowledge — admins curate them, end users
 * consume them. This service:
 *   - reads via `skillRegistry({ kind: "system" })`, same path the agent
 *     runtime takes (so admin sees exactly what users see)
 *   - **always reads fresh from storage** (`fresh: true`) — admins manage
 *     the library and must see ground truth, not cached data that could be
 *     up to 24h stale from out-of-band R2 mutations. The fresh read also
 *     incidentally refreshes the shared cache for everyone else.
 *   - **always includes globally-disabled skills** — admin needs to see them
 *     in order to flip them back on. The `excludeGloballyDisabled` filter
 *     is for end-user / agent paths, not this one.
 *   - writes via `skillRegistry.writeSkill / deleteSkill` so cache
 *     invalidation is automatic and consistent with the user-upload path
 *   - separately exposes `toggleSystemSkillEnabled` (publish/unpublish) and
 *     `refreshSystemSkillCache` (manual cache bust for out-of-band updates)
 */
const SYSTEM_SCOPE: SkillScope = { kind: "system" };
const ADMIN_TIER: ModelTier = "ultra";
const FRESH = { fresh: true } as const;

const log = createLogger("admin-skill");

export function createAdminSkillService(repo: SkillRepository) {
  async function list(): Promise<Skill[]> {
    const [metas, disabled] = await Promise.all([
      skillRegistry.listMetas(SYSTEM_SCOPE, FRESH),
      repo.listGloballyDisabledSystemSkills(),
    ]);
    return metas.map(
      (m): Skill => ({
        name: m.name,
        description: m.description,
        descriptionZh: m.descriptionZh,
        source: "system",
        // `enabled` here = global publish flag. Default `true` for any skill
        // whose name isn't in the disabled set. End-user "enabled" semantics
        // (per-user toggle) is a different surface — not relevant in admin.
        enabled: !disabled.has(m.name),
        accessible: isTierAccessible(ADMIN_TIER, m.minTier ?? "pro"),
        minTier: m.minTier ?? "pro",
      }),
    );
  }

  async function readFile(name: string, path: string): Promise<string> {
    const result = await skillRegistry.readFile(SYSTEM_SCOPE, name, path);
    if (!result) throw AppError.notFound("File not found");
    return result.content;
  }

  async function getDetail(name: string): Promise<SkillDetail> {
    const [metas, content, tree, disabled] = await Promise.all([
      skillRegistry.listMetas(SYSTEM_SCOPE, FRESH),
      skillRegistry.readFile(SYSTEM_SCOPE, name, "SKILL.md"),
      skillRegistry.readTree(SYSTEM_SCOPE, name),
      repo.listGloballyDisabledSystemSkills(),
    ]);
    const meta = metas.find((m) => m.name === name);
    if (!meta || !content) throw AppError.notFound("System skill not found");

    return {
      name: meta.name,
      description: meta.description,
      descriptionZh: meta.descriptionZh,
      source: "system",
      enabled: !disabled.has(name),
      accessible: true,
      minTier: meta.minTier ?? "pro",
      content: content.content,
      tree,
      metadata: meta.metadata,
      compatibility: meta.compatibility,
    };
  }

  async function upload(name: string, files: SkillFile[]): Promise<{ name: string }> {
    try {
      await skillRegistry.writeSkill(SYSTEM_SCOPE, name, files);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Invalid skill payload";
      throw AppError.validation(message);
    }
    log.info("admin.system_skill.uploaded", { name });
    return { name };
  }

  async function remove(name: string): Promise<void> {
    await skillRegistry.deleteSkill(SYSTEM_SCOPE, name);
    log.info("admin.system_skill.deleted", { name });
  }

  /**
   * Admin publish / unpublish. Doesn't touch storage — the SKILL.md remains
   * in R2/FS so admin can flip it back without re-upload. The cache holds
   * raw metas; the `excludeGloballyDisabled` filter at read time applies the
   * flag, so no cache invalidation is strictly needed. We invalidate anyway
   * to be safe across deployments where the filter might land late.
   */
  async function toggleEnabled(name: string, enabled: boolean): Promise<void> {
    await repo.setSystemSkillEnabled(name, enabled);
    await skillRegistry.invalidate(SYSTEM_SCOPE);
    log.info("admin.system_skill.toggled", { name, enabled });
  }

  /**
   * Manual cache bust — for after out-of-band R2 mutations (CI publish,
   * manual rclone) so end users don't have to wait for TTL. Admin's own list
   * is always fresh; this affects what everyone else sees.
   */
  async function refreshCache(): Promise<void> {
    await skillRegistry.invalidate(SYSTEM_SCOPE);
    log.info("admin.system_skill.cache_refreshed");
  }

  return {
    listSystemSkills: list,
    getSystemSkillDetail: getDetail,
    readSystemSkillFile: readFile,
    uploadSystemSkill: upload,
    deleteSystemSkill: remove,
    toggleSystemSkillEnabled: toggleEnabled,
    refreshSystemSkillCache: refreshCache,
  };
}
