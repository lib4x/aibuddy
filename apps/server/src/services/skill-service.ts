/**
 * Skill Service
 *
 * Business logic: skill list, toggle, detail, file reading.
 *
 * File reading strategy (MVP):
 * - System skills: read from project skills/ directory (Node FS) with memory cache
 * - User skills: read from data/user-skills/{userId}/ directory (Node FS)
 * - Future: migrate to object storage by replacing file read layer
 */

import fsp from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import matter from "gray-matter";

import type { ModelTier, Skill, SkillDetail, SkillSource, SkillTreeNode } from "@zapvol/common";
import { isTierAccessible } from "@zapvol/common";

import { AppError } from "@/lib/app-error";
import type { Database } from "@/db";
import { userSkill, userSubscription } from "@/db/schema";
import { toSkill, type SkillMetaInput } from "@/mappers/skill-mapper";

// ============================================================================
// Path config
// ============================================================================

/** System skills: env override or monorepo root skills/ */
const SYSTEM_SKILLS_DIR = process.env.SKILLS_DIR || path.resolve(process.cwd(), "../../skills");

/** User skills: per-user directory under data/ */
const USER_SKILLS_BASE_DIR = path.join(process.cwd(), "data", "user-skills");

function getUserSkillsDir(userId: string): string {
  return path.join(USER_SKILLS_BASE_DIR, userId);
}

// ============================================================================
// Filesystem utilities
// ============================================================================

const VALID_NAME_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;

function parseSkillMetadata(dirName: string, raw: string): SkillMetaInput | null {
  try {
    const { data } = matter(raw);
    if (!data.name || !data.description) return null;
    if (!VALID_NAME_RE.test(String(data.name)) || String(data.name).length > 64) return null;
    if (data.name !== dirName) return null;

    const minTier: ModelTier | undefined =
      data.min_tier === "ultra" ? "ultra" : data.min_tier === "lite" ? "lite" : undefined;

    return {
      name: data.name,
      description: data.description,
      descriptionZh: data.description_zh || undefined,
      compatibility: data.compatibility || undefined,
      minTier,
    };
  } catch {
    return null;
  }
}

async function scanSkillsDir(dir: string): Promise<SkillMetaInput[]> {
  try {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    const dirs = entries.filter((e) => e.isDirectory());

    const results = await Promise.all(
      dirs.map(async (d) => {
        try {
          const raw = await fsp.readFile(path.join(dir, d.name, "SKILL.md"), "utf8");
          return parseSkillMetadata(d.name, raw);
        } catch {
          return null;
        }
      }),
    );

    return results.filter((m): m is SkillMetaInput => m !== null);
  } catch {
    return [];
  }
}

async function readTree(dir: string, relativePath: string = ""): Promise<SkillTreeNode[]> {
  try {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    const nodes: SkillTreeNode[] = [];

    for (const entry of entries.sort((a, b) => {
      if (a.name === "SKILL.md") return -1;
      if (b.name === "SKILL.md") return 1;
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name);
    })) {
      const entryPath = relativePath ? `${relativePath}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        const children = await readTree(path.join(dir, entry.name), entryPath);
        nodes.push({ name: entry.name, type: "directory", path: entryPath, children });
      } else {
        nodes.push({ name: entry.name, type: "file", path: entryPath });
      }
    }

    return nodes;
  } catch {
    return [];
  }
}

// ============================================================================
// System skills cache (immutable during runtime)
// ============================================================================

let systemSkillsCache: SkillMetaInput[] | null = null;

async function getSystemSkills(): Promise<SkillMetaInput[]> {
  if (systemSkillsCache) return systemSkillsCache;
  systemSkillsCache = await scanSkillsDir(SYSTEM_SKILLS_DIR);
  return systemSkillsCache;
}

// ============================================================================
// Service
// ============================================================================

export function createSkillService(db: Database) {
  type DbUserSkill = typeof userSkill.$inferSelect;

  async function getUserSkillRecords(userId: string): Promise<DbUserSkill[]> {
    return db.select().from(userSkill).where(eq(userSkill.userId, userId));
  }

  async function getUserTier(userId: string): Promise<ModelTier> {
    const sub = await db.query.userSubscription.findFirst({
      where: eq(userSubscription.userId, userId),
    });
    return (sub?.tier as ModelTier) ?? "pro";
  }

  async function checkTierAccess(name: string, userId: string): Promise<void> {
    const systemSkills = await getSystemSkills();
    const meta = systemSkills.find((s) => s.name === name);
    if (!meta) return;

    const tier = await getUserTier(userId);
    if (!isTierAccessible(tier, meta.minTier ?? "pro")) {
      throw AppError.forbidden("Upgrade plan to use this skill");
    }
  }

  return {
    async list(userId: string): Promise<{ system: Skill[]; user: Skill[] }> {
      const [systemMetas, userMetas, dbSkills, tier] = await Promise.all([
        getSystemSkills(),
        scanSkillsDir(getUserSkillsDir(userId)),
        getUserSkillRecords(userId),
        getUserTier(userId),
      ]);

      const enabledMap = new Map<string, boolean>();
      for (const record of dbSkills) {
        enabledMap.set(`${record.source}:${record.name}`, record.enabled);
      }

      return {
        system: systemMetas.map((meta) => toSkill(meta, "system", enabledMap.get(`system:${meta.name}`) ?? true, tier)),
        user: userMetas.map((meta) => toSkill(meta, "user", enabledMap.get(`user:${meta.name}`) ?? true, tier)),
      };
    },

    async getDetail(name: string, source: SkillSource, userId: string): Promise<SkillDetail> {
      const baseDir = source === "user" ? getUserSkillsDir(userId) : SYSTEM_SKILLS_DIR;
      const skillDir = path.join(baseDir, name);

      try {
        const stat = await fsp.stat(skillDir);
        if (!stat.isDirectory()) throw AppError.notFound("Skill not found");
      } catch (err) {
        if (err instanceof AppError) throw err;
        throw AppError.notFound("Skill not found");
      }

      const skillMdPath = path.join(skillDir, "SKILL.md");
      const [raw, tree, tier, dbSkills] = await Promise.all([
        fsp.readFile(skillMdPath, "utf8").catch(() => null),
        readTree(skillDir),
        getUserTier(userId),
        getUserSkillRecords(userId),
      ]);

      if (!raw) throw AppError.notFound("SKILL.md not found");

      const { data, content } = matter(raw);
      const meta = parseSkillMetadata(name, raw);
      if (!meta) throw AppError.validation("Invalid SKILL.md format");

      const enabledRecord = dbSkills.find((r) => r.name === name && r.source === source);
      const accessible = source === "user" ? true : isTierAccessible(tier, meta.minTier ?? "pro");

      return {
        name: meta.name,
        description: meta.description,
        descriptionZh: meta.descriptionZh,
        source,
        enabled: enabledRecord?.enabled ?? true,
        accessible,
        minTier: source !== "user" ? (meta.minTier ?? "pro") : undefined,
        content: content.trim(),
        tree,
        metadata:
          data.metadata && typeof data.metadata === "object" ? (data.metadata as Record<string, string>) : undefined,
        compatibility: meta.compatibility,
      };
    },

    async readFile(name: string, source: SkillSource, userId: string, filePath: string): Promise<string> {
      if (source !== "user") {
        await checkTierAccess(name, userId);
      }

      const baseDir = source === "user" ? getUserSkillsDir(userId) : SYSTEM_SKILLS_DIR;
      const fullPath = path.join(baseDir, name, filePath);

      // Path traversal prevention
      const normalized = path.normalize(fullPath);
      const skillDir = path.join(baseDir, name);
      if (!normalized.startsWith(skillDir)) {
        throw AppError.validation("Invalid file path");
      }

      try {
        return await fsp.readFile(normalized, "utf8");
      } catch {
        throw AppError.notFound("File not found");
      }
    },

    async toggleEnabled(userId: string, name: string, source: SkillSource, enabled: boolean): Promise<void> {
      // Validate skill exists
      const baseDir = source === "user" ? getUserSkillsDir(userId) : SYSTEM_SKILLS_DIR;
      try {
        const stat = await fsp.stat(path.join(baseDir, name));
        if (!stat.isDirectory()) throw AppError.notFound("Skill not found");
      } catch (err) {
        if (err instanceof AppError) throw err;
        throw AppError.notFound("Skill not found");
      }

      // Tier access check
      if (source !== "user") {
        await checkTierAccess(name, userId);
      }

      // Upsert via onConflictDoUpdate
      await db
        .insert(userSkill)
        .values({ userId, name, source, enabled })
        .onConflictDoUpdate({
          target: [userSkill.userId, userSkill.name, userSkill.source],
          set: { enabled, updatedAt: new Date() },
        });
    },
  };
}

export type SkillService = ReturnType<typeof createSkillService>;
