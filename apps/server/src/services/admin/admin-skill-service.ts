import { randomUUID } from "node:crypto";

import {
  isTierAccessible,
  type AdminSystemSkill,
  type SkillDetail,
  type SkillFile,
  type SkillMetaPatch,
  type SkillScope,
  type SkillSyncResult,
  type SkillSyncStatus,
  type UserTier,
} from "@aibuddy/common";
import { AppError, type FileStorage, type SkillRepository, type SystemSkillRecordInput } from "@aibuddy/core";
import { parseSkillFromRaw, skillRegistry, updateSkillFrontmatter } from "@aibuddy/skill";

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
 *   - `list()` — DB query (publish flag + provenance) overlaid with cached
 *     registry metas for category / cover theming
 *   - `getDetail()` — R2 fetch for body/tree + DB row for enabled flag
 *   - `upload()` — write R2, then upsert DB row with `uploadedBy` provenance
 *   - `remove()` — delete R2, then delete DB row
 *   - `toggleEnabled()` — flip DB flag only; R2 untouched
 *   - `refreshCache()` — reconcile R2 → DB + invalidate the read-side cache
 */
const SYSTEM_SCOPE: SkillScope = { kind: "system" };
const ADMIN_TIER: UserTier = "ultra";
const FRESH = { fresh: true } as const;

const log = createLogger("admin-skill");

export function createAdminSkillService(repo: SkillRepository, storage: FileStorage) {
  type Metas = Awaited<ReturnType<typeof skillRegistry.listMetas>>;
  type Rows = Awaited<ReturnType<typeof repo.listSystemSkillRecords>>;

  /** Map storage metas into the reconcile snapshot shape. `uploadedBy` stays
   *  null — reconcile only sets it on freshly inserted rows, preserving the
   *  provenance on existing human-uploaded ones. */
  function toSnapshot(metas: Metas): SystemSkillRecordInput[] {
    return metas.map((m) => ({
      name: m.name,
      description: m.description,
      descriptionZh: m.descriptionZh ?? null,
      minTier: m.minTier ?? null,
      uploadedBy: null,
    }));
  }

  async function buildR2Snapshot(): Promise<SystemSkillRecordInput[]> {
    return toSnapshot(await skillRegistry.listMetas(SYSTEM_SCOPE, FRESH));
  }

  /** Compare the DB mirror against storage metas → drift by direction. */
  function computeDiff(rows: Rows, metas: Metas): SkillSyncStatus {
    const rowByName = new Map(rows.map((r) => [r.name, r] as const));
    const metaByName = new Map(metas.map((m) => [m.name, m] as const));
    const orphans = rows.filter((r) => !metaByName.has(r.name)).map((r) => r.name);
    const unmirrored = metas.filter((m) => !rowByName.has(m.name)).map((m) => m.name);
    const mismatched = metas
      .filter((m) => {
        const r = rowByName.get(m.name);
        if (!r) return false;
        return (
          (r.description ?? "") !== m.description ||
          (r.descriptionZh ?? null) !== (m.descriptionZh ?? null) ||
          (r.minTier ?? null) !== (m.minTier ?? null)
        );
      })
      .map((m) => m.name);
    const mismatchedSet = new Set(mismatched);
    const synced = metas.filter((m) => rowByName.has(m.name) && !mismatchedSet.has(m.name)).length;
    return { orphans, unmirrored, mismatched, synced };
  }

  async function list(): Promise<AdminSystemSkill[]> {
    // The DB mirror is authoritative for publish flag + provenance; category /
    // cover live only in the SKILL.md frontmatter, so overlay them from the
    // (cached) registry metas by name. Rows with no matching meta (drift) fall
    // back to an unthemed card.
    const [rows, metas] = await Promise.all([repo.listSystemSkillRecords(), skillRegistry.listMetas(SYSTEM_SCOPE)]);
    const metaByName = new Map(metas.map((m) => [m.name, m] as const));
    return rows.map((r): AdminSystemSkill => {
      const meta = metaByName.get(r.name);
      return {
        name: r.name,
        description: r.description ?? "",
        descriptionZh: r.descriptionZh ?? undefined,
        source: "system",
        enabled: r.enabled,
        accessible: isTierAccessible(ADMIN_TIER, r.minTier ?? "free"),
        minTier: r.minTier ?? "free",
        displayName: meta?.displayName,
        displayNameZh: meta?.displayNameZh,
        summary: meta?.summary,
        summaryZh: meta?.summaryZh,
        publisher: meta?.publisher,
        updatedAt: meta?.updatedAt,
        category: meta?.category,
        version: meta?.version,
        // Admin-uploaded cover wins; else the frontmatter cover; else procedural.
        coverImage: r.coverImageUrl ?? meta?.cover,
        // No matching registry meta ⇒ the skill isn't in storage: a drift orphan.
        storageMissing: !meta,
        uploadedBy: r.uploadedBy,
        uploaderName: r.uploaderName,
        uploadedAt: r.uploadedAt.toISOString(),
      };
    });
  }

  async function readFile(name: string, path: string): Promise<string> {
    const result = await skillRegistry.readFile(SYSTEM_SCOPE, name, path);
    if (!result) throw AppError.notFound("File not found");
    return result.content;
  }

  async function getDetail(name: string): Promise<SkillDetail> {
    // Resolve metadata from the CACHED registry first so a stale mirror row (a
    // `system_skill_setting` row whose skill no longer exists in storage — e.g.
    // an orphan awaiting the next reconcile) fails fast with a clean 404 instead
    // of riding the expensive live content reads below, which can error / time
    // out (surfacing as a 5xx/502). Cached, not FRESH: upload + toggle already
    // invalidate the scope, so the cache reflects changes without paying a full
    // storage re-list on every detail open.
    const [metas, rows] = await Promise.all([skillRegistry.listMetas(SYSTEM_SCOPE), repo.listSystemSkillRecords()]);
    const meta = metas.find((m) => m.name === name);
    if (!meta) throw AppError.notFound("System skill not found");

    // Only now hit storage for the body + tree (DB only mirrors metadata).
    const [content, tree] = await Promise.all([
      skillRegistry.readFile(SYSTEM_SCOPE, name, "SKILL.md"),
      skillRegistry.readTree(SYSTEM_SCOPE, name),
    ]);
    if (!content) throw AppError.notFound("System skill not found");
    const row = rows.find((r) => r.name === name);

    return {
      name: meta.name,
      description: meta.description,
      descriptionZh: meta.descriptionZh,
      displayName: meta.displayName,
      displayNameZh: meta.displayNameZh,
      summary: meta.summary,
      summaryZh: meta.summaryZh,
      publisher: meta.publisher,
      updatedAt: meta.updatedAt,
      source: "system",
      enabled: row?.enabled ?? true,
      accessible: true,
      minTier: meta.minTier ?? "free",
      category: meta.category,
      coverImage: row?.coverImageUrl ?? meta.cover,
      examplePrompts: meta.examplePrompts,
      examplePromptsZh: meta.examplePromptsZh,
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

  /** Read-only drift check: DB mirror vs storage, grouped by resolution. */
  async function getSyncStatus(): Promise<SkillSyncStatus> {
    const [rows, metas] = await Promise.all([
      repo.listSystemSkillRecords(),
      skillRegistry.listMetas(SYSTEM_SCOPE, FRESH),
    ]);
    return computeDiff(rows, metas);
  }

  /**
   * One-click align: reconcile the DB mirror to storage (import unmirrored,
   * update mismatched, prune orphans) and return outcome counts. Prune is
   * skipped when storage scans empty (reconcile's transient-outage guard), so
   * `removed` reports 0 in that case — the orphans stay until storage is back.
   */
  async function alignSync(): Promise<SkillSyncResult> {
    const [rows, metas] = await Promise.all([
      repo.listSystemSkillRecords(),
      skillRegistry.listMetas(SYSTEM_SCOPE, FRESH),
    ]);
    const diff = computeDiff(rows, metas);
    // Import unmirrored + refresh mismatched (reconcile's upsert loop).
    await repo.reconcileSystemSkills(toSnapshot(metas));
    // Explicitly remove the detected orphans. reconcile only prunes when its
    // snapshot is non-empty (a transient-outage guard), so the all-orphans /
    // empty-storage case would otherwise leave them — the exact bug where
    // "align" did nothing. Safe: a failed storage scan throws at listMetas
    // above, so orphans are only ever computed against a successful scan.
    for (const name of diff.orphans) {
      await repo.deleteSystemSkillRecord(name);
    }
    await skillRegistry.invalidate(SYSTEM_SCOPE);
    const result: SkillSyncResult = {
      imported: diff.unmirrored.length,
      removed: diff.orphans.length,
      updated: diff.mismatched.length,
    };
    log.info("admin.system_skill.aligned", {
      imported: result.imported,
      removed: result.removed,
      updated: result.updated,
    });
    return result;
  }

  /** Store an uploaded cover image + point the mirror row at it. */
  async function setCover(
    name: string,
    image: { buffer: Buffer; filename: string; mediaType: string },
  ): Promise<{ coverImageUrl: string }> {
    const stored = await storage.store(image.buffer, `${randomUUID()}${extFor(image.filename, image.mediaType)}`, {
      prefix: "skill-covers",
      mediaType: image.mediaType,
    });
    await repo.setSystemSkillCover(name, { url: stored.url, path: stored.path });
    log.info("admin.system_skill.cover_set", { name });
    return { coverImageUrl: stored.url };
  }

  /** Clear the mirror's cover reference. The stored object is left orphaned —
   *  FileStorage has no delete in v1; the reference is what matters. */
  async function removeCover(name: string): Promise<void> {
    await repo.setSystemSkillCover(name, null);
    log.info("admin.system_skill.cover_removed", { name });
  }

  /** Read every file of a skill into the SkillFile[] shape writeSkill expects. */
  async function readAllSkillFiles(name: string): Promise<SkillFile[]> {
    const tree = await skillRegistry.readTree(SYSTEM_SCOPE, name);
    const paths: string[] = [];
    const walk = (nodes: typeof tree): void => {
      for (const node of nodes) {
        if (node.type === "file") paths.push(node.path);
        else if (node.children) walk(node.children);
      }
    };
    walk(tree);
    const files = await Promise.all(
      paths.map(async (relPath) => {
        // Editing requires the original YAML too; readFile strips frontmatter
        // for display and would discard name/description during the rewrite.
        const content = await skillRegistry.readRawFile(SYSTEM_SCOPE, name, relPath);
        return content !== null ? { relPath, content } : null;
      }),
    );
    return files.filter((f): f is SkillFile => f !== null);
  }

  /**
   * Edit presentational frontmatter (category / example prompts) and rewrite
   * SKILL.md in place. Reads the full skill, patches only SKILL.md's frontmatter,
   * and rewrites atomically (bumping the version so running agents reload). The
   * DB mirror caches only description / tier — untouched here — so no re-sync is
   * needed; we just invalidate the registry cache so reads see the new values.
   */
  async function updateMeta(name: string, patch: SkillMetaPatch): Promise<SkillDetail> {
    const files = await readAllSkillFiles(name);
    const skillMd = files.find((f) => f.relPath === "SKILL.md");
    if (!skillMd) throw AppError.notFound("System skill not found");
    const original = parseSkillFromRaw(name, skillMd.content, "system");
    if ("reason" in original) {
      throw new AppError("SKILL_SOURCE_INVALID", `SKILL.md: ${original.reason}`, 422);
    }
    skillMd.content = updateSkillFrontmatter(skillMd.content, patch);
    const parsed = parseSkillFromRaw(name, skillMd.content, "system");
    if ("reason" in parsed) {
      throw new AppError("SKILL_METADATA_REWRITE_FAILED", "Failed to preserve SKILL.md metadata while saving", 500);
    }
    const examples = [parsed.meta.examplePrompts ?? [], parsed.meta.examplePromptsZh ?? []];
    if (
      !examples.some((items) => items.length >= 3) ||
      examples.some((items) => items.length > 0 && (items.length < 3 || items.length > 5))
    ) {
      throw AppError.validation("Provide 3–5 use cases in at least one language; the other language may be empty.");
    }
    try {
      await skillRegistry.writeSkillWithVersion(SYSTEM_SCOPE, name, files);
    } catch (err) {
      throw AppError.validation(err instanceof Error ? err.message : "Invalid skill metadata");
    }
    await skillRegistry.invalidate(SYSTEM_SCOPE);
    log.info("admin.system_skill.meta_updated", { name });
    return getDetail(name);
  }

  return {
    listSystemSkills: list,
    getSystemSkillDetail: getDetail,
    readSystemSkillFile: readFile,
    uploadSystemSkill: upload,
    deleteSystemSkill: remove,
    toggleSystemSkillEnabled: toggleEnabled,
    refreshSystemSkillCache: refreshCache,
    getSkillSyncStatus: getSyncStatus,
    alignSkillSync: alignSync,
    setSystemSkillCover: setCover,
    removeSystemSkillCover: removeCover,
    updateSystemSkillMeta: updateMeta,
  };
}

const MIME_EXT: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/svg+xml": ".svg",
};

/** Pick a file extension from the upload's name, falling back to its MIME type. */
function extFor(filename: string, mediaType: string): string {
  const dot = filename.lastIndexOf(".");
  if (dot > 0) return filename.slice(dot).toLowerCase();
  return MIME_EXT[mediaType] ?? "";
}
