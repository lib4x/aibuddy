import path from "node:path";
import { eq } from "drizzle-orm";

import type { ModelTier } from "@zapvol/common";
import { isTierAccessible } from "@zapvol/common";
import type { SkillRepository } from "@zapvol/backend";
import { skillRegistry } from "@zapvol/backend";

import type { Database } from "@/db";
import { userSkill } from "@/db/schemas";
import { toSkill } from "@/mappers/skill-mapper";

const SYSTEM_SKILLS_DIR = process.env.SKILLS_DIR || path.resolve(process.cwd(), "../../skills");
const USER_SKILLS_BASE_DIR = path.join(process.cwd(), "data", "user-skills");

function getUserSkillsDir(userId: string): string {
  return path.join(USER_SKILLS_BASE_DIR, userId);
}

function getSkillBaseDir(source: string, userId: string): string {
  return source === "user" ? getUserSkillsDir(userId) : SYSTEM_SKILLS_DIR;
}

export function createSkillRepository(db: Database): SkillRepository {
  async function getUserSkillRecords(userId: string) {
    return db.select().from(userSkill).where(eq(userSkill.userId, userId));
  }

  return {
    async list(userId) {
      // Dynamically import creditService to get user tier — avoid circular dependency
      // For now, default to "pro". In production, this should be injected.
      const userTier: ModelTier = "pro";

      const [systemMetas, userMetas, dbSkills] = await Promise.all([
        skillRegistry.getSummaries(SYSTEM_SKILLS_DIR),
        skillRegistry.getSummaries(getUserSkillsDir(userId)),
        getUserSkillRecords(userId),
      ]);

      const enabledMap = new Map<string, boolean>();
      for (const record of dbSkills) {
        enabledMap.set(`${record.source}:${record.name}`, record.enabled);
      }

      return {
        system: systemMetas.map((meta) =>
          toSkill(meta, "system", enabledMap.get(`system:${meta.name}`) ?? true, userTier),
        ),
        user: userMetas.map((meta) => toSkill(meta, "user", enabledMap.get(`user:${meta.name}`) ?? true, userTier)),
      };
    },

    async getDetail(name, source, userId) {
      const skillsDir = getSkillBaseDir(source, userId);

      if (!(await skillRegistry.skillExists(skillsDir, name))) return null;

      const [content, tree, metas, dbSkills] = await Promise.all([
        skillRegistry.readSkillContent(skillsDir, name),
        skillRegistry.readTree(skillsDir, name),
        skillRegistry.getSummaries(skillsDir),
        getUserSkillRecords(userId),
      ]);

      if (!content) return null;

      const meta = metas.find((s) => s.name === name);
      if (!meta) return null;

      const userTier: ModelTier = "pro";
      const enabledRecord = dbSkills.find((r) => r.name === name && r.source === source);
      const accessible = source === "user" ? true : isTierAccessible(userTier, meta.minTier ?? "pro");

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

    async readFile(name, source, userId, filePath) {
      const skillsDir = getSkillBaseDir(source, userId);
      const content = await skillRegistry.readSkillFile(skillsDir, name, filePath);
      return content;
    },

    async toggleEnabled(userId, name, source, enabled) {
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
