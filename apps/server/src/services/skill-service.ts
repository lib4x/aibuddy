/**
 * Skill Service
 *
 * Business logic layer on top of skill-registry (agent-core).
 *
 * skill-registry handles: scanning, parsing, caching, file reading (shared by server + desktop)
 * skill-service adds: tier access control, user enable/disable preferences (DB)
 */

import path from "node:path";
import { eq } from "drizzle-orm";

import type { Skill, SkillDetail, SkillSource } from "@zapvol/common";
import { isTierAccessible } from "@zapvol/common";
import { skillRegistry } from "@zapvol/agent-core";

import { AppError } from "@/lib/app-error";
import type { Database } from "@/db";
import { userSkill } from "@/db/schema";
import { toSkill } from "@/mappers/skill-mapper";
import type { CreditService } from "@/services/credit-service";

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

function getSkillBaseDir(source: SkillSource, userId: string): string {
  return source === "user" ? getUserSkillsDir(userId) : SYSTEM_SKILLS_DIR;
}

// ============================================================================
// Service
// ============================================================================

export function createSkillService(db: Database, creditService: CreditService) {
  async function getUserSkillRecords(userId: string) {
    return db.select().from(userSkill).where(eq(userSkill.userId, userId));
  }

  async function checkTierAccess(name: string, userId: string): Promise<void> {
    const meta = skillRegistry.getSkill(name, SYSTEM_SKILLS_DIR);
    if (!meta) return;

    const tier = await creditService.getUserTier(userId);
    if (!isTierAccessible(tier, meta.minTier ?? "pro")) {
      throw AppError.forbidden("Upgrade plan to use this skill");
    }
  }

  return {
    async list(userId: string): Promise<{ system: Skill[]; user: Skill[] }> {
      const [systemMetas, userMetas, dbSkills, tier] = await Promise.all([
        skillRegistry.getSummaries(SYSTEM_SKILLS_DIR),
        skillRegistry.getSummaries(getUserSkillsDir(userId)),
        getUserSkillRecords(userId),
        creditService.getUserTier(userId),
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
      const skillsDir = getSkillBaseDir(source, userId);

      if (!(await skillRegistry.skillExists(skillsDir, name))) {
        throw AppError.notFound("Skill not found");
      }

      const [content, tree, metas, tier, dbSkills] = await Promise.all([
        skillRegistry.readSkillContent(skillsDir, name),
        skillRegistry.readTree(skillsDir, name),
        skillRegistry.getSummaries(skillsDir),
        creditService.getUserTier(userId),
        getUserSkillRecords(userId),
      ]);

      if (!content) throw AppError.notFound("SKILL.md not found");

      const meta = metas.find((s) => s.name === name);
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
        content,
        tree,
        metadata: meta.metadata,
        compatibility: meta.compatibility,
      };
    },

    async readFile(name: string, source: SkillSource, userId: string, filePath: string): Promise<string> {
      if (source !== "user") {
        await checkTierAccess(name, userId);
      }

      const skillsDir = getSkillBaseDir(source, userId);
      const content = await skillRegistry.readSkillFile(skillsDir, name, filePath);
      if (content === null) throw AppError.notFound("File not found");
      return content;
    },

    async toggleEnabled(userId: string, name: string, source: SkillSource, enabled: boolean): Promise<void> {
      const skillsDir = getSkillBaseDir(source, userId);
      if (!(await skillRegistry.skillExists(skillsDir, name))) {
        throw AppError.notFound("Skill not found");
      }

      if (source !== "user") {
        await checkTierAccess(name, userId);
      }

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
