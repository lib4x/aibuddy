import {
  isTierAccessible,
  type Skill,
  type SkillDetail,
  type SkillFile,
  type SkillListData,
  type SkillScope,
  type SkillSource,
  type UserTier,
} from "@aibuddy/common";
import { AppError } from "@aibuddy/errors";
import { getLogger } from "@aibuddy/logger";
import { skillRegistry, type SkillMetadata } from "@aibuddy/skill";

import type { SkillEnabledRecord, SkillRepository } from "../repositories/skill-repository";

/**
 * Shared skill service — orchestrates the (file-IO) skillRegistry with the
 * (DB) skillRepository to produce the API-facing shapes the client expects.
 *
 * The registry knows everything about content + metadata + cache; the repo
 * knows only the enabled flag. The service is where the join happens.
 *
 * Both server and desktop instantiate the same service; the difference is in
 * which storage implementation has been wired into the registry (R2 vs FS)
 * and which repo (PG vs SQLite). Service has no knowledge of either.
 *
 * API surface is userId-centric (the UI thinks "my skills"), but internally
 * dispatches to the right `SkillScope` for storage reads via `scopeOf`.
 */
const log = getLogger("skill-service");

export interface SkillService {
  /** List all skills visible to a user, grouped by source. */
  list(userId: string, userTier?: UserTier): Promise<SkillListData>;
  /** Detail view: full metadata + SKILL.md body + file tree. Throws NOT_FOUND. */
  getDetail(userId: string, name: string, source: SkillSource, userTier?: UserTier): Promise<SkillDetail>;
  /** Read a single file inside a skill (UI file-tree viewer). Throws NOT_FOUND. */
  readFile(userId: string, name: string, source: SkillSource, relPath: string): Promise<string>;
  /** Toggle the enabled flag in DB only — storage untouched. */
  toggleEnabled(userId: string, name: string, source: SkillSource, enabled: boolean): Promise<void>;
  /** Upload a new (or replacement) user skill; writes an enabled=true row. */
  uploadSkill(userId: string, name: string, files: SkillFile[]): Promise<{ name: string }>;
  /** Permanently remove a user skill from storage AND the DB enabled-row. */
  deleteSkill(userId: string, name: string, source: SkillSource): Promise<void>;
}

export function createSkillService(repo: SkillRepository): SkillService {
  function scopeOf(userId: string, source: SkillSource): SkillScope {
    return source === "system" ? { kind: "system" } : { kind: "user", userId };
  }

  /**
   * Map (registry metadata + enabled flag + viewer tier) → client `Skill`.
   * Tier gating: user-owned skills are always accessible to their owner;
   * system / marketplace skills respect their declared `minTier`.
   */
  function toSkill(meta: SkillMetadata, enabled: boolean, userTier: UserTier, coverOverride?: string): Skill {
    const source = meta.source;
    const accessible = source === "user" ? true : isTierAccessible(userTier, meta.minTier ?? "free");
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
      source,
      enabled,
      accessible,
      ...(source !== "user" && { minTier: meta.minTier ?? "free" }),
      category: meta.category,
      // Admin-uploaded cover (DB) wins over the frontmatter `cover`.
      coverImage: coverOverride ?? meta.cover,
      // usageCount intentionally omitted — no per-skill invocation counter yet;
      // the gallery card degrades gracefully when absent.
    };
  }

  function enabledMap(records: SkillEnabledRecord[]): Map<string, boolean> {
    const map = new Map<string, boolean>();
    for (const r of records) map.set(`${r.source}:${r.name}`, r.enabled);
    return map;
  }

  return {
    /**
     * List all skills visible to a user, grouped by source.
     * `userTier` only affects the dormant `minTier` display/escape-hatch — skills are
     * universally accessible (capability is not tier-scoped); default `"free"`.
     */
    async list(userId: string, userTier: UserTier = "free"): Promise<SkillListData> {
      const [systemMetas, userMetas, records, covers] = await Promise.all([
        // End-user view filters out globally unpublished system skills.
        skillRegistry.listMetas({ kind: "system" }, { excludeGloballyDisabled: true }),
        skillRegistry.listMetas({ kind: "user", userId }),
        repo.listEnabled(userId),
        // Admin-uploaded covers for system skills (empty on desktop).
        repo.listSystemSkillCovers(),
      ]);
      const enabled = enabledMap(records);
      const coverByName = new Map(covers.map((c) => [c.name, c.coverImageUrl] as const));
      return {
        system: systemMetas.map((m) =>
          toSkill(m, enabled.get(`system:${m.name}`) ?? true, userTier, coverByName.get(m.name)),
        ),
        user: userMetas.map((m) => toSkill(m, enabled.get(`user:${m.name}`) ?? true, userTier)),
      };
    },

    /**
     * Detail view: full metadata + SKILL.md body + file tree for one skill.
     * Returns 404 when the skill doesn't exist in the requested source.
     */
    async getDetail(
      userId: string,
      name: string,
      source: SkillSource,
      userTier: UserTier = "free",
    ): Promise<SkillDetail> {
      const scope = scopeOf(userId, source);

      const [metas, records, content, tree, covers] = await Promise.all([
        // User-facing detail also respects the global publishing flag — a skill
        // hidden by admin shouldn't be reachable via direct URL either.
        skillRegistry.listMetas(scope, source === "system" ? { excludeGloballyDisabled: true } : undefined),
        repo.listEnabled(userId),
        skillRegistry.readFile(scope, name, "SKILL.md"),
        skillRegistry.readTree(scope, name),
        repo.listSystemSkillCovers(),
      ]);

      const meta = metas.find((m) => m.name === name);
      if (!meta || !content) throw AppError.notFound("Skill not found");

      const enabledFlag = enabledMap(records).get(`${source}:${name}`) ?? true;
      const accessible = source === "user" ? true : isTierAccessible(userTier, meta.minTier ?? "free");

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
        source,
        enabled: enabledFlag,
        accessible,
        minTier: source !== "user" ? (meta.minTier ?? "free") : undefined,
        category: meta.category,
        coverImage:
          (source === "system" ? covers.find((c) => c.name === name)?.coverImageUrl : undefined) ?? meta.cover,
        version: meta.version,
        examplePrompts: meta.examplePrompts,
        examplePromptsZh: meta.examplePromptsZh,
        content: content.content,
        tree,
        metadata: meta.metadata,
        compatibility: meta.compatibility,
      };
    },

    /**
     * Read a single file inside a skill (for the UI's file-tree viewer).
     * Throws NOT_FOUND when the path doesn't exist or path-validation rejects.
     */
    async readFile(userId: string, name: string, source: SkillSource, relPath: string): Promise<string> {
      const result = await skillRegistry.readFile(scopeOf(userId, source), name, relPath);
      if (!result) throw AppError.notFound("File not found");
      return result.content;
    },

    /**
     * Toggle the enabled flag in DB only — storage is untouched (the skill
     * still exists on disk / in R2). Used by both PATCH and the legacy
     * DELETE-as-disable path.
     */
    async toggleEnabled(userId: string, name: string, source: SkillSource, enabled: boolean): Promise<void> {
      const metas = await skillRegistry.listMetas(
        scopeOf(userId, source),
        source === "system" ? { excludeGloballyDisabled: true } : undefined,
      );
      if (!metas.some((m) => m.name === name)) throw AppError.notFound("Skill not found");
      await repo.toggleEnabled(userId, name, source, enabled);
      log.info("skill.toggled", { name, source, enabled, userId });
    },

    /**
     * Upload a new (or replacement) user skill from a list of files.
     * The registry handles frontmatter validation + atomic-ish write +
     * cache invalidation; the service additionally writes an enabled=true
     * row so the skill shows up turned-on by default in the user's library.
     *
     * Only `source = "user"` is supported — system skills are vendored, not
     * uploaded.
     */
    async uploadSkill(userId: string, name: string, files: SkillFile[]): Promise<{ name: string }> {
      const scope: SkillScope = { kind: "user", userId };
      let version: string;
      try {
        version = await skillRegistry.writeSkillWithVersion(scope, name, files);
      } catch (err) {
        const message = err instanceof Error ? err.message : "Invalid skill payload";
        throw AppError.validation(message);
      }

      await repo.toggleEnabled(userId, name, "user", true);
      log.info("skill.uploaded", { name, userId, version });
      return { name };
    },

    /**
     * Permanently remove a user skill — deletes from storage AND from the DB
     * enabled-row, so the skill leaves no trace. System skills cannot be
     * removed via this path (the caller should use `toggleEnabled(false)`).
     */
    async deleteSkill(userId: string, name: string, source: SkillSource): Promise<void> {
      if (source !== "user") {
        throw AppError.forbidden("System skills cannot be deleted; disable them instead");
      }
      await skillRegistry.deleteSkill({ kind: "user", userId }, name);
      await repo.removeEnabled(userId, name, source);
      log.info("skill.deleted", { name, userId });
    },
  };
}
