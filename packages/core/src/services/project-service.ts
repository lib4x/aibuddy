import type { Project } from "@aibuddy/common";

import { AppError } from "@aibuddy/errors";
import { getLogger } from "@aibuddy/logger";
import type { ProjectRepository } from "../repositories/project-repository";

const log = getLogger("project-service");

export interface ProjectService {
  list(userId: string): Promise<Project[]>;
  get(userId: string, projectId: string): Promise<Project>;
  create(
    userId: string,
    data: { name: string; description?: string; color?: string; icon?: string },
  ): Promise<Project>;
  update(
    userId: string,
    projectId: string,
    data: {
      name?: string;
      description?: string | null;
      color?: string | null;
      icon?: string | null;
      isArchived?: boolean;
    },
  ): Promise<Project>;
  remove(userId: string, projectId: string): Promise<void>;
}

export function createProjectService(repo: ProjectRepository): ProjectService {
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
