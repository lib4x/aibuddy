import type { SkillDetail, SkillSource } from "@zapvol/common";

import { AppError } from "../app-error";
import type { Logger } from "../logger";
import { noopLogger } from "../logger";
import type { SkillListData, SkillRepository } from "../repositories/skill-repository";

export function createSkillService(repo: SkillRepository, log: Logger = noopLogger) {
  return {
    async list(userId: string): Promise<SkillListData> {
      return repo.list(userId);
    },

    async getDetail(name: string, source: SkillSource, userId: string): Promise<SkillDetail> {
      const detail = await repo.getDetail(name, source, userId);
      if (!detail) throw AppError.notFound("Skill not found");
      return detail;
    },

    async readFile(name: string, source: SkillSource, userId: string, filePath: string): Promise<string> {
      const content = await repo.readFile(name, source, userId, filePath);
      if (content === null) throw AppError.notFound("File not found");
      return content;
    },

    async toggleEnabled(userId: string, name: string, source: SkillSource, enabled: boolean): Promise<void> {
      await repo.toggleEnabled(userId, name, source, enabled);
      log.info("skill.toggled", { name, source, enabled, userId });
    },
  };
}

export type SkillServiceInstance = ReturnType<typeof createSkillService>;
