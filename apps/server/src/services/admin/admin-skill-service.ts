import {
  isTierAccessible,
  type AdminSystemSkill,
  type ModelTier,
  type SkillDetail,
  type SkillFile,
  type SkillScope,
} from "@aibuddy/common";
import { AppError, type SkillRepository, type SystemSkillRecordInput } from "@aibuddy/core";
import { skillRegistry } from "@aibuddy/skill";

import { createLogger } from "@/lib/logger";

/**
 * Admin-only management of the **system** skill scope.
 *
 * Two storage planes, both authoritative for different things:
 *   - **R2 / FS** (via `skillRegistry`): SKILL.md body + tree + file content.
 *     Source of truth for "what the skill is".
 *   - **`system_skill_setting` table** (via `repo`): publish flag + cached
 *     metadata mirror + provenance (who uploaded, when). The admin list reads
 *     this directly — fast, no R2 round-trip.
 *
 * Reconciliation: out-of-band R2 mutations (CI publish, manual rclone)
 * eventually drift the mirror. The "refresh cache" button (and server boot)
 * call `reconcileSystemSkills` which scans R2 and upserts the DB rows so
 * the admin list catches up.
 *
 * Operations:
 *   - `list()` — single DB query (with LEFT JOIN user for uploader name)
 *   - `getDetail()` — R2 fetch for body/tree + DB row for enabled flag
 *   - `upload()` — write R2, then upsert DB row with `uploadedBy` provenance
 *   - `remove()` — delete R2, then delete DB row
 *   - `toggleEnabled()` — flip DB flag only; R2 untouched
 *   - `refreshCache()` — reconcile R2 → DB + invalidate the read-side cache
 */
const SYSTEM_SCOPE: SkillScope = { kind: "system" };
const ADMIN_TIER: ModelTier = "ultra";
const FRESH = { fresh: true } as const;

const log = createLogger("admin-skill");

export function createAdminSkillService(repo: SkillRepository) {
  /** Snapshot R2 in a shape `SkillRepository.reconcileSystemSkills` wants. */
  async function buildR2Snapshot(): Promise<SystemSkillRecordInput[]> {
    const metas = await skillRegistry.listMetas(SYSTEM_SCOPE, FRESH);
    return metas.map(
      (m): SystemSkillRecordInput => ({
        name: m.name,
        description: m.description,
        descriptionZh: m.descriptionZh ?? null,
        minTier: m.minTier ?? null,
        // Reconcile fills `uploadedBy` only on rows it inserts (new in R2,
        // missing in DB). The upsert preserves existing `uploadedBy`, so
        // human-uploaded rows keep their provenance.
        uploadedBy: null,
      }),
    );
  }

  async function list(): Promise<AdminSystemSkill[]> {
    const rows = await repo.listSystemSkillRecords();
    return rows.map(
      (r): AdminSystemSkill => ({
        name: r.name,
        description: r.description ?? "",
        descriptionZh: r.descriptionZh ?? undefined,
        source: "system",
        enabled: r.enabled,
        accessible: isTierAccessible(ADMIN_TIER, r.minTier ?? "pro"),
        minTier: r.minTier ?? "pro",
        uploadedBy: r.uploadedBy,
        uploaderName: r.uploaderName,
        uploadedAt: r.uploadedAt.toISOString(),
      }),
    );
  }

  async function readFile(name: string, path: string): Promise<string> {
    const result = await skillRegistry.readFile(SYSTEM_SCOPE, name, path);
    if (!result) throw AppError.notFound("File not found");
    return result.content;
  }

  async function getDetail(name: string): Promise<SkillDetail> {
    // Detail goes to R2 for body + tree (DB only mirrors metadata). The
    // enabled flag comes from the DB row.
    const [metas, content, tree, rows] = await Promise.all([
      skillRegistry.listMetas(SYSTEM_SCOPE, FRESH),
      skillRegistry.readFile(SYSTEM_SCOPE, name, "SKILL.md"),
      skillRegistry.readTree(SYSTEM_SCOPE, name),
      repo.listSystemSkillRecords(),
    ]);
    const meta = metas.find((m) => m.name === name);
    if (!meta || !content) throw AppError.notFound("System skill not found");
    const row = rows.find((r) => r.name === name);

    return {
      name: meta.name,
      description: meta.description,
      descriptionZh: meta.descriptionZh,
      source: "system",
      enabled: row?.enabled ?? true,
      accessible: true,
      minTier: meta.minTier ?? "pro",
      content: content.content,
      tree,
      metadata: meta.metadata,
      compatibility: meta.compatibility,
      version: meta.version,
    };
  }

  async function upload(name: string, files: SkillFile[], uploadedBy: string): Promise<{ name: string }> {
    // Write R2 first — registry validates the SKILL.md frontmatter and
    // throws on shape errors. If R2 fails, DB is untouched. Auto-bumps the
    // `.version` revision so uploaded system skills carry a version too.
    try {
      await skillRegistry.writeSkillWithVersion(SYSTEM_SCOPE, name, files);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Invalid skill payload";
      throw AppError.validation(message);
    }

    // Re-read the just-written meta (registry parsed + cached it on write
    // via the invalidate path; the next listMetas call refetches from R2).
    const metas = await skillRegistry.listMetas(SYSTEM_SCOPE, FRESH);
    const meta = metas.find((m) => m.name === name);
    if (!meta) {
      // Shouldn't happen — writeSkill succeeded but we can't find it. Fall
      // back to a minimal upsert so the row exists; reconcile will fill in
      // metadata on next refresh.
      log.warn("admin.system_skill.upload_meta_missing", { name });
      await repo.upsertSystemSkillRecord({
        name,
        description: null,
        descriptionZh: null,
        minTier: null,
        uploadedBy,
      });
    } else {
      await repo.upsertSystemSkillRecord({
        name: meta.name,
        description: meta.description,
        descriptionZh: meta.descriptionZh ?? null,
        minTier: meta.minTier ?? null,
        uploadedBy,
      });
    }

    log.info("admin.system_skill.uploaded", { name, uploadedBy });
    return { name };
  }

  async function remove(name: string): Promise<void> {
    await skillRegistry.deleteSkill(SYSTEM_SCOPE, name);
    await repo.deleteSystemSkillRecord(name);
    log.info("admin.system_skill.deleted", { name });
  }

  /**
   * Admin publish / unpublish. Doesn't touch storage — the SKILL.md remains
   * in R2/FS so admin can flip it back without re-upload.
   */
  async function toggleEnabled(name: string, enabled: boolean): Promise<void> {
    await repo.setSystemSkillEnabled(name, enabled);
    await skillRegistry.invalidate(SYSTEM_SCOPE);
    log.info("admin.system_skill.toggled", { name, enabled });
  }

  /**
   * Reconcile R2 → DB mirror. The "refresh" button in admin UI calls this
   * after a CI/rclone publish so the admin list catches up + the read-side
   * cache (used by end users) gets invalidated. Also invoked at server boot
   * so a freshly-deployed server with new skills in R2 sees them on first
   * admin page load without a manual click.
   */
  async function refreshCache(): Promise<void> {
    const snapshot = await buildR2Snapshot();
    await repo.reconcileSystemSkills(snapshot);
    await skillRegistry.invalidate(SYSTEM_SCOPE);
    log.info("admin.system_skill.cache_refreshed", { count: snapshot.length });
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
