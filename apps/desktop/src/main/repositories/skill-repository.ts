import { randomUUID } from "crypto";
import path from "path";
import { and, eq } from "drizzle-orm";
import { app } from "electron";

import type { ModelTier, SkillSource } from "@zapvol/common";
import { isTierAccessible } from "@zapvol/common";
import type { SkillRepository } from "@zapvol/backend";
import { skillRegistry } from "@zapvol/backend";

import type { DesktopDatabase } from "../db";
import { userSkill } from "../db/schemas";

function getSystemSkillsDir(): string {
  if (process.env.SKILLS_DIR) return process.env.SKILLS_DIR;
  if (!app.isPackaged) return path.resolve(app.getAppPath(), "../../skills");
  return path.join(process.resourcesPath, "skills");
}

function getUserSkillsDir(): string {
  return path.join(app.getPath("userData"), "user-skills");
}

function getSkillBaseDir(source: SkillSource): string {
  return source === "user" ? getUserSkillsDir() : getSystemSkillsDir();
}

export function createSkillRepository(db: DesktopDatabase): SkillRepository {
  const userTier: ModelTier = "pro";

  function getEnabledMap(): Map<string, boolean> {
    const rows = db.select().from(userSkill).all();
    const map = new Map<string, boolean>();
    for (const row of rows) {
      map.set(`${row.source}:${row.name}`, row.enabled === 1);
    }
    return map;
  }

  return {
    async list() {
      const [systemMetas, userMetas] = await Promise.all([
        skillRegistry.getSummaries(getSystemSkillsDir()),
        skillRegistry.getSummaries(getUserSkillsDir()),
      ]);
      const enabledMap = getEnabledMap();

      return {
        system: systemMetas.map((meta) => ({
          name: meta.name,
          description: meta.description,
          descriptionZh: meta.descriptionZh,
          source: "system" as const,
          enabled: enabledMap.get(`system:${meta.name}`) ?? true,
          accessible: isTierAccessible(userTier, meta.minTier ?? "pro"),
          minTier: meta.minTier ?? "pro",
        })),
        user: userMetas.map((meta) => ({
          name: meta.name,
          description: meta.description,
          descriptionZh: meta.descriptionZh,
          source: "user" as const,
          enabled: enabledMap.get(`user:${meta.name}`) ?? true,
          accessible: true,
        })),
      };
    },

    async getDetail(name, source, _userId) {
      const skillsDir = getSkillBaseDir(source);

      if (!(await skillRegistry.skillExists(skillsDir, name))) return null;

      const [content, tree, metas] = await Promise.all([
        skillRegistry.readSkillContent(skillsDir, name),
        skillRegistry.readTree(skillsDir, name),
        skillRegistry.getSummaries(skillsDir),
      ]);

      if (!content) return null;

      const meta = metas.find((s) => s.name === name);
      if (!meta) return null;

      const enabledMap = getEnabledMap();
      const accessible = source === "user" ? true : isTierAccessible(userTier, meta.minTier ?? "pro");

      return {
        name: meta.name,
        description: meta.description,
        descriptionZh: meta.descriptionZh,
        source,
        enabled: enabledMap.get(`${source}:${name}`) ?? true,
        accessible,
        minTier: source !== "user" ? (meta.minTier ?? "pro") : undefined,
        content,
        tree,
        metadata: meta.metadata,
        compatibility: meta.compatibility,
      };
    },

    async readFile(name, source, _userId, filePath) {
      const skillsDir = getSkillBaseDir(source);
      return skillRegistry.readSkillFile(skillsDir, name, filePath);
    },

    async toggleEnabled(_userId, name, source, enabled) {
      const now = Date.now();
      const existing = db
        .select()
        .from(userSkill)
        .where(and(eq(userSkill.name, name), eq(userSkill.source, source)))
        .get();

      if (existing) {
        db.update(userSkill)
          .set({ enabled: enabled ? 1 : 0, updatedAt: now })
          .where(eq(userSkill.id, existing.id))
          .run();
      } else {
        db.insert(userSkill)
          .values({ id: randomUUID(), name, source, enabled: enabled ? 1 : 0, createdAt: now, updatedAt: now })
          .run();
      }
    },
  };
}
