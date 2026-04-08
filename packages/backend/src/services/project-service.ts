import type { Project } from "@zapvol/common";

import { AppError } from "../app-error";
import type { Logger } from "../logger";
import { noopLogger } from "../logger";
import type { ProjectRepository } from "../repositories/project-repository";

export function createProjectService(repo: ProjectRepository, log: Logger = noopLogger) {
  async function assertOwnership(userId: string, projectId: string): Promise<Project> {
    const row = await repo.get(userId, projectId);
    if (!row) throw AppError.notFound("Project not found");
    return row;
  }

  return {
    async list(userId: string): Promise<Project[]> {
      return repo.list(userId);
    },

    async get(userId: string, projectId: string): Promise<Project> {
      return assertOwnership(userId, projectId);
    },

    async create(
      userId: string,
      data: { name: string; description?: string; color?: string; icon?: string },
    ): Promise<Project> {
      const result = await repo.create(userId, { ...data, name: data.name.trim() });
      log.info("project.created", { projectId: result.id, userId });
      return result;
    },

    async update(
      userId: string,
      projectId: string,
      data: {
        name?: string;
        description?: string | null;
        color?: string | null;
        icon?: string | null;
        isArchived?: boolean;
      },
    ): Promise<Project> {
      await assertOwnership(userId, projectId);
      const updates = data.name !== undefined ? { ...data, name: data.name.trim() } : data;
      const result = await repo.update(projectId, updates);
      log.info("project.updated", { projectId, userId });
      return result;
    },

    async remove(userId: string, projectId: string): Promise<void> {
      await assertOwnership(userId, projectId);
      await repo.remove(projectId);
      log.info("project.removed", { projectId, userId });
    },
  };
}

export type ProjectServiceInstance = ReturnType<typeof createProjectService>;
